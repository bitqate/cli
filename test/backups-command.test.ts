import { expect, test } from 'bun:test';
import { CliError } from '../src/core/errors';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/servers';

const ID = 'aa11bb22-0000-0000-0000-000000000000';

const next = (answer: any) => {
  if (answer instanceof Error) throw answer;
  return answer;
};

async function run(path: string, answer: any, ...lists: any[]) {
  const command = commands.find((c) => c.path.join(' ') === path)!;
  const waits: any[] = [];
  const ctx = {
    api: () => ({
      get: async (segs: string[]) =>
        segs[2] === 'backups'
          ? next(lists.shift())
          : { server: { id: ID, name: 'x' }, servers: [] },
      post: async (_segs: string[], _body: unknown, timeoutMs: number) => {
        waits.push(timeoutMs);
        return answer;
      },
    }),
    args: [ID, 'bak'],
    flags: {},
    io: {
      yes: true,
      interactive: false,
      quiet: true,
      json: true,
      theme: makeTheme(0, true),
    },
  } as any;
  const { data } = (await command.run(ctx)) as any;
  expect(waits[0]).toBeGreaterThan(60_000);
  return data;
}

test('a backup is followed until it is done', async () => {
  const row = { id: 'b', status: 'pending' };
  const done = { id: 'b', status: 'completed' };
  const create = 'servers backups create';
  expect(await run(create, { backup: done })).toEqual(done);
  expect(await run(create, { backup: row }, { backups: [done] })).toEqual(done);
  expect(
    run(
      create,
      { backup: row },
      { backups: [{ ...row, status: 'failed', error: 'Too large' }] },
    ),
  ).rejects.toThrow('Too large');
});

test('a restore is followed until it is done', async () => {
  const restore = 'servers backups restore';
  const state = (status: string, message?: string) => ({
    restore: { backup_id: 'bak', status, message },
  });
  expect((await run(restore, { success: true })).restored).toBe(true);
  expect(
    (await run(restore, { pending: true }, state('completed'))).restored,
  ).toBe(true);
  expect(
    (
      await run(
        restore,
        { pending: true },
        new CliError('network', 'Lost'),
        state('completed'),
      )
    ).restored,
  ).toBe(true);
  expect(
    run(restore, { pending: true }, state('failed', 'Full')),
  ).rejects.toThrow('Full');
});
