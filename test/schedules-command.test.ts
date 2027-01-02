import { describe, expect, test } from 'bun:test';
import { bindArgs, checkPathArgs } from '../src/core/args';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/context';
import '../src/commands/deploy';
import '../src/commands/schedules';
import '../src/commands/servers';
import '../src/commands/vms';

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

async function run(path: string, positionals: string[]) {
  const command = commands.find((c) => c.path.join(' ') === path)!;
  const args = bindArgs(command, positionals);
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
    await command.run(ctx);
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

  test('backups, renames and renewals use it too', async () => {
    const calls = [
      await run('servers backups restore', ['bak']),
      await run('servers backups delete', ['bak']),
      await run('servers rename', ['api-2']),
    ].map(([call]) => call.slice(0, 2).join(' '));
    expect(calls).toEqual([
      `POST servers/${LINKED}/backups/bak/restore`,
      `DELETE servers/${LINKED}/backups/bak`,
      `PUT servers/${LINKED}/name`,
    ]);
    const [renew] = await run('servers auto-renew', ['off']);
    expect(renew[1]).toStartWith(`servers/${LINKED}/`);
  });

  test('single-target and variadic commands keep their arguments', () => {
    const bind = (path: string, args: string[]) =>
      bindArgs(commands.find((c) => c.path.join(' ') === path)!, args);
    expect(bind('servers delete', ['api'])).toEqual(['api']);
    expect(bind('servers backups list', ['api'])).toEqual(['api']);
    expect(bind('servers rename', ['a', 'b'])).toEqual(['a', 'b']);
  });

  test('console commands may contain slashes, IDs may not', () => {
    const find = (path: string) =>
      commands.find((c) => c.path.join(' ') === path)!;
    expect(() =>
      checkPathArgs(find('servers command'), ['mc', '/say a/b']),
    ).not.toThrow();
    expect(() =>
      checkPathArgs(find('servers command'), ['../x', 'list']),
    ).toThrow();
    expect(() =>
      checkPathArgs(find('servers backups delete'), ['mc', '../x']),
    ).toThrow();
  });

  test('folders and files may hold dots and slashes', () => {
    const find = (path: string) =>
      commands.find((c) => c.path.join(' ') === path)!;
    for (const folder of ['.', './api', '../api', '/srv/api'])
      expect(() => checkPathArgs(find('deploy'), [folder])).not.toThrow();
    expect(() => checkPathArgs(find('env pull'), ['./x.env'])).not.toThrow();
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
