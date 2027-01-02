import { describe, expect, spyOn, test } from 'bun:test';
import { ApiClient } from '../src/core/client';
import { CliError } from '../src/core/errors';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import {
  findDeployment,
  ndjson,
  parseSince,
  pickRedeployTarget,
  pickRollbackTarget,
} from '../src/commands/runtime';

const TOKEN = `bqat_${'a'.repeat(16)}_${'A'.repeat(43)}`;

let behavior: (req: Request) => Response = () => new Response('');

const fakeFetch = (async (input: any, init: any) =>
  behavior(new Request(input, init))) as unknown as typeof fetch;

function client() {
  // apiUrl only exists on some versions of ClientOptions.
  return new ApiClient({
    token: TOKEN,
    fetchImpl: fakeFetch,
    ...({ apiUrl: 'https://api.bitqate.com' } as any),
  });
}

function bodyOf(text: string): ReadableStream<Uint8Array> {
  return new Response(text).body as ReadableStream<Uint8Array>;
}

describe('parseSince', () => {
  const now = Date.parse('2026-10-25T12:00:00Z');
  test('accepts durations', () => {
    expect(parseSince('90s', now)).toBe(now / 1000 - 90);
    expect(parseSince('2h', now)).toBe(now / 1000 - 7200);
    expect(parseSince('1d', now)).toBe(now / 1000 - 86400);
  });
  test('accepts dates', () => {
    expect(parseSince('2026-10-25T11:00:00Z', now)).toBe(now / 1000 - 3600);
  });
  test('rejects anything else as a usage error', () => {
    expect(() => parseSince('yesterday-ish', now)).toThrow(CliError);
  });
});

describe('ndjson', () => {
  test('yields objects across chunk boundaries and skips junk', async () => {
    const out: unknown[] = [];
    for await (const obj of ndjson(
      bodyOf('{"line":"a"}\n\nnot json\n{"line":"b"}\n{"line":"c"}'),
    ))
      out.push(obj);
    expect(out).toEqual([{ line: 'a' }, { line: 'b' }, { line: 'c' }]);
  });
});

describe('pickRollbackTarget', () => {
  const sha = (c: string) => c.repeat(40);
  test('picks the successful deploy before the live one', () => {
    const target = pickRollbackTarget([
      {
        id: '4',
        status: 'failed',
        commit_sha: sha('d'),
        created_at: '2026-10-25T04:00:00Z',
      },
      {
        id: '3',
        status: 'success',
        commit_sha: sha('c'),
        created_at: '2026-10-25T03:00:00Z',
      },
      {
        id: '2',
        status: 'success',
        commit_sha: 'HEAD',
        created_at: '2026-10-25T02:00:00Z',
      },
      {
        id: '1',
        status: 'success',
        commit_sha: sha('a'),
        created_at: '2026-10-25T01:00:00Z',
      },
    ]);
    expect(target?.id).toBe('1');
  });
  test('an earlier upload is a target, the node decides if it still has it', () => {
    const target = pickRollbackTarget([
      {
        id: '2',
        status: 'success',
        commit_sha: sha('b'),
        created_at: '2026-10-25T02:00:00Z',
      },
      {
        id: '1',
        status: 'success',
        triggered_by: 'upload',
        commit_sha: '',
        created_at: '2026-10-25T01:00:00Z',
      },
    ]);
    expect(target?.id).toBe('1');
  });
  test('returns null with nothing to go back to', () => {
    expect(
      pickRollbackTarget([
        {
          id: '1',
          status: 'success',
          commit_sha: sha('a'),
          created_at: '2026-10-25T01:00:00Z',
        },
      ]),
    ).toBeNull();
  });
});

describe('pickRedeployTarget', () => {
  test('picks the newest deployment whatever its status', () => {
    const target = pickRedeployTarget([
      {
        id: '2',
        status: 'success',
        created_at: '2026-10-25T03:00:00Z',
      },
      {
        id: '1',
        status: 'failed',
        triggered_by: 'manual',
        commit_sha: 'HEAD',
        created_at: '2026-10-25T04:00:00Z',
      },
    ]);
    expect(target?.id).toBe('1');
  });
  test('returns null for an empty history', () => {
    expect(pickRedeployTarget([])).toBeNull();
  });
});

describe('findDeployment', () => {
  const list = [
    { id: 'aaaaaaaa-1111-2222' },
    { id: 'aaaaaaaa-bbbb-3333' },
    { id: 'cccccccc-1111-2222' },
  ];
  test('matches a full ID and a unique prefix', () => {
    expect(findDeployment(list, 'cccccccc-1111-2222', 'api')?.id).toBe(
      'cccccccc-1111-2222',
    );
    expect(findDeployment(list, 'cccccccc', 'api')?.id).toBe(
      'cccccccc-1111-2222',
    );
  });
  test('ambiguous prefix throws usage, unknown throws not_found', () => {
    try {
      findDeployment(list, 'aaaaaaaa', 'api');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).code).toBe('usage');
    }
    try {
      findDeployment(list, 'dddddddd', 'api');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).code).toBe('not_found');
      expect((err as CliError).message).toContain(
        'No deployment "dddddddd" among the last 20 for api',
      );
    }
  });
});

describe('ApiClient.stream', () => {
  test('sends the token and query and returns the open body', async () => {
    let seen = '';
    let auth = null as string | null;
    behavior = (req) => {
      seen = new URL(req.url).pathname + new URL(req.url).search;
      auth = req.headers.get('authorization');
      return new Response('{"t":null,"line":"hi"}\n', {
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    };
    const resp = await client().stream(['servers', 'abc', 'logs'], {
      tail: 10,
      since: undefined,
    });
    expect(seen).toBe('/v1/servers/abc/logs?tail=10');
    expect(auth).toBe(`Bearer ${TOKEN}`);
    expect(await resp.text()).toBe('{"t":null,"line":"hi"}\n');
  });

  test('maps error statuses like request()', async () => {
    behavior = () =>
      Response.json(
        { success: false, message: 'The server has no container yet' },
        { status: 404 },
      );
    const err = await client()
      .stream(['servers', 'abc', 'logs'])
      .catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err.exitCode).toBe(5);
    expect(err.message).toBe('The server has no container yet');
  });
});

const SERVER = 'aa11bb22-0000-0000-0000-000000000000';

async function follow(path: string, flags: object, api: object) {
  const printed = { out: '', err: '' };
  const keep =
    (to: 'out' | 'err') =>
    (text: any): boolean => {
      printed[to] += text;
      return true;
    };
  const spies = [
    spyOn(process.stdout, 'write').mockImplementation(keep('out') as any),
    spyOn(process.stderr, 'write').mockImplementation(keep('err') as any),
    spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
      queueMicrotask(fn);
      return 0;
    }) as any),
  ];
  let error: any;
  try {
    await commands
      .find((c) => c.path.join(' ') === path)!
      .run({
        api: () => api,
        args: [SERVER, 'job'],
        flags,
        io: { yes: true, json: false, theme: makeTheme(0, true) },
      } as any);
  } catch (err) {
    error = err;
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return { ...printed, error };
}

const server = { server: { id: SERVER, name: 'api' } };

test('following logs waits out a stop, a missing container and an outage', async () => {
  const exit = '{"event":"exit"}\n';
  const tails: unknown[] = [];
  const answers = [
    () => {
      throw new CliError('not_found', 'The server has no container yet');
    },
    () => new Response(exit),
    () => new Response(exit),
    () => {
      throw new CliError('server', 'Could not reach the server node');
    },
    () => {
      throw new CliError('network', 'Could not reach the API');
    },
    () =>
      new Response(`{"t":"2026-10-25T11:00:00.1Z","line":"hello"}\n${exit}`),
    () => {
      throw new CliError('unauthenticated', 'Signed out');
    },
  ];
  const { out, err, error } = await follow(
    'servers logs',
    { follow: true },
    {
      get: async () => server,
      stream: async (_: unknown, query: any) => {
        tails.push(query.tail);
        return answers.shift()!();
      },
    },
  );
  expect(error.code).toBe('unauthenticated');
  expect(out).toBe('hello\n');
  expect(err.match(/stopped; waiting/g)).toHaveLength(2);
  expect(err.match(/connection lost/g)).toHaveLength(1);
  expect(tails).toEqual([200, 200, 200, 200, 200, 200, 5000]);
});

test('lines without a time are not printed again after a stop', async () => {
  const tails: unknown[] = [];
  const answers = [
    () => new Response('{"t":null,"line":"hello"}\n{"event":"exit"}\n'),
    () => {
      throw new CliError('unauthenticated', 'Signed out');
    },
  ];
  await follow(
    'servers logs',
    { follow: true },
    {
      get: async () => server,
      stream: async (_: unknown, query: any) => {
        tails.push(query.tail);
        return answers.shift()!();
      },
    },
  );
  expect(tails).toEqual([200, 0]);
});

test('an import keeps printing after the node drops old lines', async () => {
  const jobs = [
    { status: 'running', lines: ['a', 'b'], droppedLines: 0 },
    { status: 'running', lines: ['b', 'c'], droppedLines: 1 },
    { status: 'failed', lines: ['e', 'f'], droppedLines: 4 },
  ];
  const { err, error } = await follow(
    'servers db import',
    { 'from-url': 'postgres://u:p@h/db' },
    {
      get: async (segs: string[]) =>
        segs.includes('import') ? jobs.shift() : server,
      post: async () => ({ jobId: 'job' }),
    },
  );
  expect(err).toBe('a\nb\nc\n… 1 lines skipped\ne\nf\n');
  expect(error.message).toContain('failed');
});
