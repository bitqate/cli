import { describe, expect, test } from 'bun:test';
import { CliError } from '../src/core/errors';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/servers';

const ID = 'aa11bb22-0000-0000-0000-000000000000';

async function power(op: string, flags: object, fail?: CliError) {
  const command = commands.find((c) => c.path.join(' ') === `servers ${op}`)!;
  const sent: { timeout?: number } = {};
  const server = { id: ID, name: 'web', status: 'online' };
  const result = await command.run({
    api: () => ({
      get: async (segs: string[]) =>
        segs.length > 1 ? { server } : { servers: [server] },
      post: async (_: string[], __: unknown, timeout?: number) => {
        sent.timeout = timeout;
        if (fail) throw fail;
        return {};
      },
    }),
    args: [ID],
    flags,
    io: { json: true, interactive: false, theme: makeTheme(0, true) },
    config: {},
    auth: {},
  } as any);
  return { ...sent, data: (result as any).data };
}

const slow = new CliError(
  'network',
  'Could not reach the API: The operation timed out.',
);

describe('servers start, stop and restart', () => {
  test('wait as long as the node may need', async () => {
    expect((await power('start', {})).timeout).toBe(610_000);
    expect((await power('stop', {})).timeout).toBe(120_000);
    expect(
      (await power('start', { wait: true, 'wait-timeout': '60' })).timeout,
    ).toBe(60_000);
  });

  test('a missing answer means it still runs', async () => {
    expect((await power('start', {}, slow)).data).toEqual({
      id: ID,
      pending: true,
    });
    const proxy = new CliError(
      'server',
      'API returned an unreadable response (HTTP 524)',
      { status: 524 },
    );
    for (const err of [slow, proxy])
      expect((await power('start', { wait: true }, err)).data.status).toBe(
        'online',
      );
  });

  test('a real refusal is still an error', async () => {
    const refused = new CliError('network', 'Could not reach the API: refused');
    expect(power('start', { wait: true }, refused)).rejects.toThrow('refused');
  });
});
