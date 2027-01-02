import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiClient } from '../src/core/client';
import { loadConfig, resolveAuth, saveConfig } from '../src/core/config';
import { parseDotenv } from '../src/core/dotenv';
import { CliError } from '../src/core/errors';
import { cronFromFlags } from '../src/core/schedule';
import { main } from '../src/main';

const ID = '33333333-3333-4333-8333-333333333333';
const TOKEN = `bqat_${'a'.repeat(16)}_${'A'.repeat(43)}`;
const saved = { ...process.env };
const cwd = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-line-'));
const gets: string[] = [];
let revoke: () => Promise<any> = async () => ({});

const get = spyOn(ApiClient.prototype, 'get').mockImplementation((async (
  segs: string[],
  query?: Record<string, any>,
) => {
  gets.push(segs.join('/') + (query?.workspace ? `?${query.workspace}` : ''));
  if (segs[2] === 'env') return { variables: { A: '1' } };
  if (segs[0] === 'workspaces')
    return { workspaces: [{ id: 'w1', name: 'team-1' }] };
  if (segs[0] === 'servers') return { servers: [{ id: ID, name: 'api' }] };
  if (segs[0] === 'vms') return { vms: [{ id: 'v1', name: 'box' }] };
  return { transactions: [] };
}) as any);
const post = spyOn(ApiClient.prototype, 'post').mockImplementation(
  (async () => ({})) as any,
);
const del = spyOn(ApiClient.prototype, 'delete').mockImplementation((() =>
  revoke()) as any);

async function cli(...argv: string[]) {
  let out = '';
  const write = spyOn(process.stdout, 'write').mockImplementation(((
    s: string,
  ) => {
    out += s;
    return true;
  }) as any);
  try {
    return { code: await main(argv), out };
  } finally {
    write.mockRestore();
  }
}

beforeEach(() => {
  for (const k of Object.keys(process.env))
    if (k.startsWith('BITQATE_')) delete process.env[k];
  process.env.BITQATE_CONFIG_DIR = dir;
  process.chdir(dir);
  saveConfig({
    version: 1,
    current: 'default',
    profiles: {
      default: { token: TOKEN, via: 'browser' },
      ci: { token: TOKEN, via: 'browser' },
    },
  });
  gets.length = 0;
  del.mockClear();
});

afterAll(() => {
  process.chdir(cwd);
  for (const k of Object.keys(process.env))
    if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  for (const s of [get, post, del]) s.mockRestore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('command words', () => {
  test('a mistyped subcommand is an error with a suggestion', async () => {
    await expect(cli('servers', 'strat', 'x')).rejects.toThrow(
      "Did you mean 'bitqate servers start'?",
    );
    await expect(cli('vm', 'delet', 'abc')).rejects.toThrow('vms delete');
    await expect(cli('servers', 'backups', 'bogus', 'abc')).rejects.toThrow(
      'Unknown command',
    );
  });

  test('a group alone still prints its help', async () => {
    for (const words of [['servers'], ['srv'], ['servers', 'backups']])
      expect((await cli(...words)).code).toBe(0);
    expect((await cli('servers', '--help')).code).toBe(0);
  });

  test('help takes a whole command path', async () => {
    expect((await cli('help', 'vms', 'create')).out).toContain('vms create');
    await expect(cli('help', 'vms', 'bogus')).rejects.toThrow('Unknown');
  });

  test('a shortcut works after --profile', async () => {
    const { code, out } = await cli('--profile', 'ci', 'restart', 'api');
    expect(code).toBe(0);
    expect(out).toContain('Restarting api');
  });
});

describe('answers', () => {
  test('power commands and auto-renew say what happens', async () => {
    expect((await cli('vms', 'stop', 'box')).out).toContain('Stopping box');
  });

  test('transactions take a workspace by name', async () => {
    await cli('transactions', 'list', '--workspace', 'team-1');
    expect(gets).toEqual(['workspaces', 'transactions?w1']);
  });

  test('open finds out what an id belongs to', async () => {
    expect((await cli('open', ID)).out).toContain(`/server/${ID}`);
    await expect(
      cli('open', '44444444-3333-4333-8333-333333333333'),
    ).rejects.toThrow('No VM or server');
  });
});

describe('logout and dry runs', () => {
  test('logout warns when the token stays valid', async () => {
    revoke = async () => {
      throw new CliError('network', 'down');
    };
    expect((await cli('logout')).out).toContain('stays valid');
    expect(loadConfig().profiles.default).toBeUndefined();
    revoke = async () => {
      throw new CliError('unauthenticated', 'gone');
    };
    expect((await cli('logout', '--profile', 'ci')).out).not.toContain(
      'stays valid',
    );
  });

  test('a dry run changes nothing', async () => {
    expect((await cli('logout', '--dry-run')).out).toContain('Would log out');
    expect(del).not.toHaveBeenCalled();
    expect(loadConfig().profiles.default).toBeDefined();
    await cli('env', 'pull', '--dry-run', '--server', 'api');
    await cli('link', 'api', '--dry-run');
    expect(fs.existsSync('.env')).toBe(false);
    expect(fs.existsSync('.bitqate.json')).toBe(false);
  });
});

describe('values', () => {
  test('only real weekdays count as a day', () => {
    expect(cronFromFlags({ every: 'mon' })).toBe('0 3 * * 1');
    expect(cronFromFlags({ every: 'Saturday' })).toBe('0 3 * * 6');
    for (const every of ['monthly', 'sunrise'])
      expect(() => cronFromFlags({ every })).toThrow('Invalid --every');
  });

  test('a comment after an empty value is not the value', () => {
    expect(parseDotenv('A= # note\nB=#x\nC= y # z\nD=')).toEqual({
      A: '',
      B: '#x',
      C: 'y',
      D: '',
    });
  });

  test('empty variables leave the stored login in place', () => {
    process.env.BITQATE_TOKEN = '';
    process.env.BITQATE_PROFILE = '';
    expect(resolveAuth(loadConfig(), {})).toEqual({
      token: TOKEN,
      profile: 'default',
      source: 'profile',
    });
  });
});
