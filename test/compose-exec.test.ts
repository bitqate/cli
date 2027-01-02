import { describe, expect, test } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { planCompose } from '../src/core/compose';
import {
  serviceBody,
  databaseImage,
  runCompose,
  writeComposeLink,
  readComposeLink,
} from '../src/commands/compose';
import { CliError } from '../src/core/errors';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpx-'));
fs.writeFileSync(
  path.join(dir, 'compose.yaml'),
  `
name: testproj
services:
  db: { image: postgres:16, environment: { POSTGRES_PASSWORD: x } }
  api:
    build: { context: ./app, dockerfile: Dockerfile.web }
    ports: ["8080:3000"]
    volumes: ["./data:/data", "./x:/x2"]
    environment: { DATABASE_URL: postgres://db:5432/app }
    depends_on: [db]
  cache: { image: redis:latest }
`,
);
fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
fs.writeFileSync(path.join(dir, 'app', 'Dockerfile.web'), 'FROM scratch\n');

const plan = planCompose(
  (await import('yaml')).parse(
    fs.readFileSync(path.join(dir, 'compose.yaml'), 'utf8'),
  ),
  { dir },
);
const svc = (n: string) => plan.services.find((s) => s.name === n)!;

test('options for an entrypoint are reported instead of run as a command', () => {
  const { services } = planCompose(
    {
      services: {
        proxy: { image: 'traefik:3', command: ['--api.insecure=true'] },
        web: { build: '.', command: ['npm', 'start'] },
      },
    },
    { dir },
  );
  expect(services.map((s) => s.command)).toEqual([undefined, 'npm start']);
  expect(services[0].warnings.join()).toContain('"command" only has options');
});

describe('serviceBody', () => {
  test('database keeps explicit tag, cpu in units', () => {
    const { body } = serviceBody(svc('db'), { region: 'd1' });
    expect(body.image).toBe('postgres:16');
    expect(body.cpu).toBe(50);
    expect(body.mode).toBe('image');
    expect(body.database).toBeUndefined();
  });
  test('untagged/:latest uses managed image', () => {
    expect(databaseImage(svc('cache'))).toBe('redis:8');
  });
  test('build: git mode, appPort/dataPath, extraMounts, ports separate', () => {
    const { body, extraPorts } = serviceBody(svc('api'), { region: 'd1' });
    expect(body.mode).toBe('git');
    expect(body.appPort).toBe(3000);
    expect(body.dataPath).toBe('/data');
    expect(body.extraMounts).toEqual([{ containerPath: '/x2' }]);
    expect(Array.isArray(extraPorts)).toBe(true);
  });
});

function fakeCtx(
  calls: string[],
  opts: {
    failNet?: boolean;
    failSecond?: boolean;
    failUpload?: boolean;
  } = {},
) {
  let serverN = 0;
  const api = {
    async get(p: string[]) {
      calls.push(`GET ${p.join('/')}`);
      if (p[0] === 'prices') return { prices: [] };
      if (p[0] === 'daemons')
        return { daemons: [{ id: 'd1', name: 'r1', location: 'x' }] };
      if (p[0] === 'workspaces')
        return { workspaces: [{ id: 't1', name: 'team-1' }] };
      if (p[0] === 'servers') {
        return { server: { address: { host: 'h', port: 26401 } } };
      }
      return {};
    },
    async post(p: string[], b: any) {
      calls.push(
        `POST ${p.join('/')}${b === undefined ? '' : ` ${JSON.stringify(b)}`}`,
      );
      if (p[0] === 'projects')
        return {
          success: true,
          project: {
            id: 'p1',
            environments: [{ id: 'e1', kind: 'production' }],
          },
        };
      if (p[0] === 'servers' && p.length === 1) {
        serverN++;
        if (opts.failSecond && serverN === 2) return { success: false };
        return { success: true, id: `s${serverN}` };
      }
      return { success: true };
    },
    async put(p: string[], b: any) {
      calls.push(`PUT ${p.join('/')} ${JSON.stringify(b)}`);
      if (opts.failNet && p[2] === 'private-network')
        throw new Error('net err');
      return { success: true };
    },
    async upload(p: string[]) {
      calls.push(`UPLOAD ${p.join('/')}`);
      if (opts.failUpload) throw new Error('upload broke');
      return { success: true };
    },
  };
  return {
    api: () => api,
    args: [],
    flags: { region: 'd1', yes: true },
    io: {
      json: false,
      quiet: true,
      yes: true,
      interactive: false,
      verbose: false,
      theme: { paint: (_: string, t: string) => t, glyph: (g: string) => g },
    },
  } as any;
}

describe('runCompose happy path', () => {
  test('order: project → dbs → poll → create → ports → net → resources → start/upload, link written', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    const calls: string[] = [];
    const ctx = fakeCtx(calls);
    const r = await runCompose(ctx, dir, 'compose.yaml');
    expect(r.data.project.id).toBe('p1');
    const order = calls.map((c) => c.split(' ')[0] + ' ' + c.split(' ')[1]);
    expect(order.indexOf('POST projects')).toBeLessThan(
      order.indexOf('POST servers'),
    );
    const creates = calls.filter((c) => c.startsWith('POST servers {'));
    expect(creates.length).toBe(3);
    for (const c of creates) expect(c).toContain('"autoStart":false');
    const lastJoin = Math.max(
      ...calls.flatMap((c, i) => (c.includes('/private-network ') ? [i] : [])),
    );
    const firstStart = calls.findIndex(
      (c) => c.endsWith('/start') || c.startsWith('UPLOAD'),
    );
    expect(firstStart).toBeGreaterThan(lastJoin);
    expect(calls.filter((c) => /^POST servers\/s\d\/start$/.test(c))).toEqual([
      'POST servers/s1/start',
      'POST servers/s2/start',
    ]);
    expect(calls.filter((c) => c.startsWith('UPLOAD'))).toEqual([
      'UPLOAD servers/s3/deploy/upload',
    ]);
    const appCreate = creates.find((c) => c.includes('"name":"api"'))!;
    expect(appCreate).toContain('db:26401');
    expect(appCreate).toContain('"appPort":3000');
    expect(calls.some((c) => c.includes('private-network'))).toBe(true);
    expect(calls.some((c) => c.includes('resources'))).toBe(true);
    const link = readComposeLink(dir);
    expect(link?.project.id).toBe('p1');
    expect(Object.keys(link!.services)).toEqual(['db', 'cache', 'api']);
  });
  test('--workspace owns the project and every deployment', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    const calls: string[] = [];
    const ctx = fakeCtx(calls);
    ctx.flags.workspace = 'team-1';
    await runCompose(ctx, dir, 'compose.yaml');
    expect(calls.find((c) => c.startsWith('POST projects'))).toContain(
      '"workspace_id":"t1"',
    );
    const creates = calls.filter((c) => c.startsWith('POST servers {'));
    expect(creates.length).toBe(3);
    for (const c of creates) expect(c).toContain('"teamId":"t1"');
  });
  test('an unknown --workspace creates nothing', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    const calls: string[] = [];
    const ctx = fakeCtx(calls);
    ctx.flags.workspace = 'nope';
    await expect(runCompose(ctx, dir, 'compose.yaml')).rejects.toThrow(
      /Unknown workspace/,
    );
    expect(calls.some((c) => c.startsWith('POST'))).toBe(false);
  });
  test('private-network failure → warning + non-zero exit after summary', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    const ctx = fakeCtx([], { failNet: true });
    await expect(runCompose(ctx, dir, 'compose.yaml')).rejects.toThrow(
      /Some steps failed/,
    );
  });
  test('midway create failure prints created-so-far list', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    const ctx = fakeCtx([], { failSecond: true });
    await expect(runCompose(ctx, dir, 'compose.yaml')).rejects.toThrow(
      /Could not create/,
    );
  });
});

describe('runCompose after the create step', () => {
  test('a failed upload keeps the link, so a second run creates nothing', async () => {
    fs.rmSync(path.join(dir, '.bitqate.json'), { force: true });
    await expect(
      runCompose(fakeCtx([], { failUpload: true }), dir, 'compose.yaml'),
    ).rejects.toThrow(/Some steps failed/);
    expect(Object.keys(readComposeLink(dir)!.services)).toHaveLength(3);
    const calls: string[] = [];
    await runCompose(fakeCtx(calls), dir, 'compose.yaml');
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([
      'UPLOAD servers/s3/deploy/upload',
    ]);
  });

  test('all extra ports go out in one request', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp-'));
    fs.writeFileSync(
      path.join(d, 'compose.yaml'),
      'services:\n  web:\n    image: nginx:1\n    ports: ["8080", "9000:9000", "9001", "9002:9002/udp", "443:443"]\n    expose: ["8080"]\n',
    );
    const calls: string[] = [];
    await runCompose(fakeCtx(calls), d, 'compose.yaml');
    expect(calls.filter((c) => c.includes('/ports '))).toEqual([
      `PUT servers/s1/ports ${JSON.stringify({
        ports: [
          { internalPort: 9000, protocol: 'tcp' },
          { internalPort: 9001, protocol: 'tcp' },
          { internalPort: 9002, protocol: 'udp' },
        ],
      })}`,
    ]);
  });
});
