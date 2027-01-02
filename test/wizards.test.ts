import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeTheme } from '../src/ui/theme';
import { serverWizard } from '../src/wizards/server';
import { vmWizard } from '../src/wizards/vm';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-wizard-'));
const keyFile = path.join(dir, 'id.pub');
fs.writeFileSync(
  keyFile,
  `ssh-ed25519 ${Buffer.from('a'.repeat(51)).toString('base64')} me\n`,
);
const envFile = path.join(dir, 'my.env');
fs.writeFileSync(envFile, 'SECRET_A=1\nB=file\n');

const replies: Record<string, any> = {
  'vm-nodes': {
    nodes: [
      { id: 'n1', name: 'ca-1', nickname: 'Montreal' },
      { id: 'n2', name: 'us-1', nickname: 'Dallas' },
    ],
  },
  'operating-systems': {
    operating_systems: [
      { id: 'os1', name: 'Debian 12', node_ids: ['n1'] },
      { id: 'os2', name: 'Debian 12', node_ids: ['n2'] },
    ],
  },
  daemons: { daemons: [{ id: 'd1', name: 'montreal', location: 'x' }] },
  prices: { prices: [] },
  account: { account: { balance: 1 } },
  workspaces: {
    workspaces: [
      { id: 't1', name: 'Team One', balance: 500 },
      { id: 't2', name: 'Team Two', balance: null },
    ],
  },
};

const ctx = (flags: Record<string, unknown>) =>
  ({
    api: () => ({ get: async (p: string[]) => replies[p[0]] }),
    args: [],
    flags: {
      name: 'box',
      workspace: 'team one',
      'memory-mb': '2048',
      cpus: '1',
      'disk-gb': '20',
      ...flags,
    },
    io: {
      json: false,
      yes: true,
      interactive: false,
      theme: makeTheme(0, true),
    },
  }) as any;

const vmFlags = {
  node: 'montreal',
  os: 'debian 12',
  'ipv6-only': true,
  'ssh-key-file': keyFile,
};

test('the VPS wizard accepts names for node, system and workspace', async () => {
  const { body } = await vmWizard(ctx(vmFlags));
  expect(body).toMatchObject({
    pve_node_id: 'n1',
    operating_system_id: 'os1',
    team_id: 't1',
  });
});

test('the VPS wizard refuses an unknown node and a workspace it cannot bill', async () => {
  await expect(vmWizard(ctx({ ...vmFlags, node: 'x' }))).rejects.toThrow(
    /Unknown node 'x'/,
  );
  await expect(
    vmWizard(ctx({ ...vmFlags, workspace: 't2' })),
  ).rejects.toMatchObject({ code: 'forbidden' });
});

test('the deployment wizard reads --env-file, with --env on top', async () => {
  const { body } = await serverWizard(
    ctx({
      region: 'montreal',
      image: 'nginx',
      'env-file': [envFile],
      env: ['B=flag'],
    }),
  );
  expect(body.variables).toEqual({ SECRET_A: '1', B: 'flag' });
  expect(body.teamId).toBe('t1');
});
