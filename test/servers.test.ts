import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError } from '../src/core/errors';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/servers';

const theme = makeTheme(0, true);
const SRV_ID = 'aa11bb22-0000-0000-0000-000000000000';

const createCmd = commands.find((c) => c.path.join(' ') === 'servers create')!;

function createCtx(extraFlags: Record<string, any> = {}) {
  const gets: string[][] = [];
  const ctx = {
    api: () => ({
      get: async (segs: string[]) => {
        gets.push(segs);
        if (segs[0] === 'daemons')
          return {
            daemons: [{ id: 'd1', name: 'ca-mo-01', location: 'Montreal' }],
          };
        if (segs[0] === 'servers' && segs[2] === 'install-state')
          return { installState: 'installed' };
        return {};
      },
      post: async (segs: string[], body: any) => ({ id: SRV_ID }),
    }),
    args: [] as string[],
    flags: {
      name: 'mc',
      region: 'ca-mo-01',
      'memory-mb': '2048',
      cpus: '1',
      'disk-gb': '10',
      ...extraFlags,
    },
    io: {
      json: false,
      quiet: false,
      yes: true,
      interactive: false,
      theme,
      verbose: false,
    },
    config: {} as any,
    auth: {} as any,
  } as any;
  return { ctx, gets };
}

function lines(result: any, io: any): string {
  return result.render(result.data, io).lines.join('\n');
}

function installStateCalls(gets: string[][]): number {
  return gets.filter((s) => s[0] === 'servers' && s[2] === 'install-state')
    .length;
}

describe('servers create', () => {
  test('returns right away while the game server is installing', async () => {
    const { ctx, gets } = createCtx({ game: 'paper' });
    const result = await createCmd.run(ctx);
    expect(result.data).toEqual({ id: SRV_ID, name: 'mc', mode: 'egg' });
    expect(installStateCalls(gets)).toBe(0);
    const out = lines(result, ctx.io);
    expect(out).toContain('mc is now being installed');
    expect(out).toContain(
      'Check progress with bitqate servers install-state mc',
    );
  });

  test('--wait polls install-state for a game server', async () => {
    const { ctx, gets } = createCtx({ game: 'paper', wait: true });
    const result = await createCmd.run(ctx);
    expect(installStateCalls(gets)).toBeGreaterThan(0);
    const out = lines(result, ctx.io);
    expect(out).toContain('mc is installed (');
  });

  test('a game by address can name its image', async () => {
    const { ctx } = createCtx({
      'egg-url': 'https://example.com/egg.json',
      image: 'ghcr.io/example/game:1',
    });
    const sent: any[] = [];
    const api = ctx.api();
    ctx.api = () => ({
      ...api,
      post: async (_: string[], body: any) => {
        sent.push(body);
        return { id: SRV_ID };
      },
    });
    await createCmd.run(ctx);
    expect(sent[0]).toMatchObject({
      mode: 'egg',
      eggUrl: 'https://example.com/egg.json',
      image: 'ghcr.io/example/game:1',
    });
  });

  test('--wait is ignored for non-egg modes', async () => {
    const { ctx, gets } = createCtx({
      image: 'nginx:latest',
      wait: true,
    });
    const result = await createCmd.run(ctx);
    const out = lines(result, ctx.io);
    expect(out).toContain('Created mc');
    expect(installStateCalls(gets)).toBe(0);
  });

  test('quotes names with spaces in the progress hint', async () => {
    const { ctx } = createCtx({ game: 'paper', name: 'my server' });
    const result = await createCmd.run(ctx);
    const out = lines(result, ctx.io);
    expect(out).toContain('bitqate servers install-state "my server"');
  });
});

describe('servers create --dockerfile', () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'bq-create-')),
    'Dockerfile',
  );
  fs.writeFileSync(file, 'FROM alpine\n');

  function buildCtx(
    created: () => any,
    looks: Array<{ image: string } | CliError> = [],
  ) {
    const { ctx } = createCtx({ dockerfile: file });
    const timeouts: Array<number | undefined> = [];
    const base = ctx.api();
    ctx.api = () => ({
      get: async (segs: string[]) => {
        if (segs[0] !== 'servers') return base.get(segs);
        const look = looks.shift();
        if (look instanceof CliError) throw look;
        return { server: look };
      },
      post: async (_segs: string[], _body: any, timeoutMs?: number) => {
        timeouts.push(timeoutMs);
        return created();
      },
    });
    return { ctx, looks, timeouts };
  }
  const building = () => ({ id: SRV_ID, status: 'building' });

  test('follows a build the API is still running', async () => {
    const { ctx, looks, timeouts } = buildCtx(building, [
      { image: `pending:bitqate/custom:${SRV_ID}` },
      { image: `bitqate/custom:${SRV_ID}` },
    ]);
    const result = await createCmd.run(ctx);
    expect(looks).toHaveLength(0);
    expect(timeouts).toEqual([120_000]);
    expect(lines(result, ctx.io)).toContain('Created mc');
  }, 10_000);

  test('a removed deployment is a failed build', async () => {
    const { ctx } = buildCtx(building, [new CliError('not_found', 'gone')]);
    await expect(createCmd.run(ctx)).rejects.toThrow('The build of mc failed');
  });

  test('a token without read access is not called a failure', async () => {
    const { ctx } = buildCtx(building, [new CliError('forbidden', 'no')]);
    const result = await createCmd.run(ctx);
    expect(lines(result, ctx.io)).toContain('mc is being built');
  });

  test('a lost connection during the build keeps waiting', async () => {
    const { ctx, looks } = buildCtx(building, [
      new CliError('network', 'timed out'),
      { image: `bitqate/custom:${SRV_ID}` },
    ]);
    const result = await createCmd.run(ctx);
    expect(looks).toHaveLength(0);
    expect(lines(result, ctx.io)).toContain('Created mc');
  }, 10_000);

  test('giving up on a long build says the deployment exists', async () => {
    const pending = { image: `pending:bitqate/custom:${SRV_ID}` };
    const { ctx } = buildCtx(building, [pending, pending, pending]);
    ctx.flags['wait-timeout'] = '1';
    const err = (await createCmd.run(ctx).catch((e: any) => e)) as CliError;
    expect(err.code).toBe('timeout');
    expect(err.hint).toContain('The deployment exists');
  }, 10_000);

  test('a lost answer says the deployment may exist', async () => {
    const { ctx } = buildCtx(() => {
      throw new CliError('network', 'timed out');
    });
    const err = (await createCmd.run(ctx).catch((e: any) => e)) as CliError;
    expect(err.code).toBe('network');
    expect(err.hint).toContain('bitqate servers list');
  });
});
