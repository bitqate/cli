import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLink, linkedServers, writeServerLink } from '../src/core/link';
import { resolveResource } from '../src/core/resolve';
import { makeTheme } from '../src/ui/theme';

const theme = makeTheme(0, true);
const A = { id: 'aa11bb22-0000-0000-0000-000000000001', name: 'api' };
const B = { id: 'aa11bb22-0000-0000-0000-000000000002', name: 'db' };

function ctx() {
  return {
    api: () => ({
      get: async () => ({ servers: [A, B] }),
    }),
    io: { interactive: false, json: false },
    args: [],
    flags: {},
    auth: {} as any,
    config: {} as any,
  } as any;
}

let tmp: string;
const cwd = process.cwd();
const envServer = process.env.BITQATE_SERVER;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-link-'));
  delete process.env.BITQATE_SERVER;
});

afterEach(() => {
  process.chdir(cwd);
  if (envServer === undefined) delete process.env.BITQATE_SERVER;
  else process.env.BITQATE_SERVER = envServer;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('findLink', () => {
  test('finds a link in a parent directory', () => {
    writeServerLink(tmp, A);
    const nested = path.join(tmp, 'src', 'deep');
    fs.mkdirSync(nested, { recursive: true });
    const link = findLink(nested);
    expect(link?.server).toEqual(A);
    expect(linkedServers(link)).toEqual([A]);
  });

  test('reads compose links as services', () => {
    fs.writeFileSync(
      path.join(tmp, '.bitqate.json'),
      JSON.stringify({
        project: { id: A.id, name: 'p' },
        services: { api: A, db: B },
      }),
    );
    expect(linkedServers(findLink(tmp))).toEqual([A, B]);
  });

  test('ignores malformed files', () => {
    fs.writeFileSync(path.join(tmp, '.bitqate.json'), '{"server":{"id":"x"}}');
    expect(findLink(tmp)).toBeNull();
  });
});

describe('resolveResource with context', () => {
  test('uses the linked server when no name is given', async () => {
    writeServerLink(tmp, B);
    process.chdir(tmp);
    expect(await resolveResource(ctx(), 'servers', undefined, theme)).toEqual(
      B,
    );
  });

  test('BITQATE_SERVER wins over the link', async () => {
    writeServerLink(tmp, B);
    process.chdir(tmp);
    process.env.BITQATE_SERVER = 'api';
    expect((await resolveResource(ctx(), 'servers', undefined, theme)).id).toBe(
      A.id,
    );
  });

  test('compose service names resolve through the link', async () => {
    fs.writeFileSync(
      path.join(tmp, '.bitqate.json'),
      JSON.stringify({ services: { web: A, db: B } }),
    );
    process.chdir(tmp);
    expect(await resolveResource(ctx(), 'servers', 'web', theme)).toEqual(A);
    const err = await resolveResource(ctx(), 'servers', undefined, theme).catch(
      (e) => e,
    );
    expect(err.code).toBe('usage');
    expect(err.hint).toContain('web, db');
  });

  test('without context it asks for a name', async () => {
    process.chdir(tmp);
    const err = await resolveResource(ctx(), 'servers', undefined, theme).catch(
      (e) => e,
    );
    expect(err.hint).toContain('bitqate link');
  });
});
