import { describe, expect, test } from 'bun:test';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/schedules';

const LINKED = 'aa11bb22-0000-0000-0000-000000000000';
const OTHER = 'cc33dd44-0000-0000-0000-000000000000';
const nightly = {
  id: 'sched-1',
  name: 'Nightly',
  cron: '0 3 * * *',
  timezone: 'UTC',
  enabled: true,
  only_when_online: false,
  keep_last: 3,
  steps: [{ action: 'backup', delay_seconds: 0, continue_on_failure: true }],
};

async function run(path: string, args: string[]) {
  const sent: any[] = [];
  const record = (method: string) => async (segs: string[], body?: any) => {
    sent.push([method, segs.join('/'), body]);
    return {};
  };
  const ctx = {
    api: () => ({
      get: async (segs: string[]) =>
        segs[2] === 'schedules'
          ? { schedules: [nightly] }
          : { servers: [], server: { id: segs[1], name: 'x' } },
      post: record('POST'),
      put: record('PUT'),
      patch: record('PATCH'),
      delete: record('DELETE'),
    }),
    args,
    flags: {},
    io: {
      yes: true,
      interactive: false,
      quiet: false,
      json: false,
      theme: makeTheme(0, true),
    },
  } as any;
  const before = process.env.BITQATE_SERVER;
  process.env.BITQATE_SERVER = LINKED;
  try {
    await commands.find((c) => c.path.join(' ') === path)!.run(ctx);
  } finally {
    if (before === undefined) delete process.env.BITQATE_SERVER;
    else process.env.BITQATE_SERVER = before;
  }
  return sent;
}

describe('commands with a server and a target', () => {
  test('one argument acts on the linked server', async () => {
    expect(await run('servers command', ['say hi'])).toEqual([
      ['POST', `servers/${LINKED}/command`, { command: 'say hi' }],
    ]);
    expect(await run('servers backups keep', ['bak'])).toEqual([
      ['PATCH', `servers/${LINKED}/backups/bak`, { locked: true }],
    ]);
    const [call] = await run('servers schedules run', ['Nightly']);
    expect(call[1]).toBe(`servers/${LINKED}/schedules/sched-1/run`);
  });

  test('two arguments name the server first', async () => {
    const [call] = await run('servers command', [OTHER, 'say hi']);
    expect(call[1]).toBe(`servers/${OTHER}/command`);
  });

  test('disable changes only enabled', async () => {
    const [call] = await run('servers schedules disable', ['Nightly']);
    const { id: _id, ...rest } = nightly;
    expect(call[2]).toEqual({ ...rest, enabled: false });
  });
});
