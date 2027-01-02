import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commands } from '../src/registry';
import { sshInto } from '../src/commands/tools';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/vms';

const theme = makeTheme(0, true);
const VM_ID = 'f1de2391-1c98-4497-afc1-ca20e310ad19';

const createCmd = commands.find((c) => c.path.join(' ') === 'vms create')!;
const getCmd = commands.find((c) => c.path.join(' ') === 'vms get')!;

function createCtx(getVm: () => any, extraFlags: Record<string, any> = {}) {
  const gets: string[][] = [];
  const ctx = {
    api: () => ({
      get: async (segs: string[]) => {
        gets.push(segs);
        if (segs[0] === 'vm-nodes')
          return {
            nodes: [{ id: 'n1', name: 'Montreal', nickname: 'montreal' }],
          };
        if (segs[0] === 'operating-systems')
          return {
            operating_systems: [
              { id: 'os1', name: 'Debian 12', node_ids: ['n1'] },
            ],
          };
        if (segs[0] === 'vms' && segs[1]) return { vm: getVm() };
        return {};
      },
      post: async (segs: string[], body: any) => ({
        vm: {
          id: VM_ID,
          name: body?.name ?? 'pending',
          status: 'creating',
          ip_address: '203.0.113.10',
        },
      }),
    }),
    args: [] as string[],
    flags: {
      node: 'montreal',
      os: 'debian 12',
      'memory-mb': '2048',
      cpus: '1',
      'disk-gb': '20',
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

describe('vms create', () => {
  test('returns right away while the VM is being created', async () => {
    const { ctx, gets } = createCtx(() => ({ id: VM_ID, status: 'creating' }));
    const result = await createCmd.run(ctx);
    expect(result.data.status).toBe('creating');
    expect(gets.some((s) => s[0] === 'vms' && s[1] === VM_ID)).toBe(false);
    const out = lines(result, ctx.io);
    expect(out).toContain('VM f1de2391 is now being created · 203.0.113.10');
    expect(out).toContain("You can't SSH in or manage it until it's done.");
    expect(out).toContain('Check progress with bitqate vms get f1de2391');
    expect(out).not.toContain('pending');
  });

  test('uses the chosen name in follow-up hints', async () => {
    const { ctx } = createCtx(() => ({ id: VM_ID, status: 'creating' }), {
      name: 'web-1',
    });
    const result = await createCmd.run(ctx);
    const out = lines(result, ctx.io);
    expect(out).toContain('web-1 is now being created');
    expect(out).toContain('bitqate vms get web-1');
  });

  test('--wait polls and uses the final name', async () => {
    const { ctx } = createCtx(
      () => ({
        id: VM_ID,
        name: 'vm-123',
        status: 'active',
        ipv4: '203.0.113.10',
      }),
      { wait: true },
    );
    const result = await createCmd.run(ctx);
    expect(result.data.name).toBe('vm-123');
    const out = lines(result, ctx.io);
    expect(out).toContain('bitqate vms ssh vm-123');
    expect(out).not.toContain('pending');
  });
});

function sshCtx(vm: any, json: boolean) {
  return {
    api: () => ({ get: async () => ({ vm }) }),
    args: [] as string[],
    flags: {},
    io: { json, interactive: false, theme },
  } as any;
}

describe('vms ssh', () => {
  test('refuses while the VM is being created, in both modes', async () => {
    const vm = { id: VM_ID, name: 'pending', status: 'creating' };
    for (const json of [false, true]) {
      const err = await sshInto(sshCtx(vm, json), VM_ID).catch((e) => e);
      expect(err).toMatchObject({ code: 'conflict' });
      expect(err.message).toContain('is still being created');
      expect(err.message).toContain("You can SSH in once it's ready");
    }
  });

  test('refuses while the VM is being reinstalled', async () => {
    const vm = { id: VM_ID, name: 'web-1', status: 'reinstalling' };
    const err = await sshInto(sshCtx(vm, false), VM_ID).catch((e) => e);
    expect(err).toMatchObject({ code: 'conflict' });
    expect(err.message).toContain('is being reinstalled');
  });

  test('passes the exit code on and prints nothing of its own', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-ssh-'));
    fs.writeFileSync(path.join(bin, 'ssh'), '#!/bin/sh\nexit 7\n', {
      mode: 0o755,
    });
    const before = process.env.PATH;
    process.env.PATH = `${bin}:${before}`;
    try {
      const vm = {
        id: VM_ID,
        name: 'web-1',
        status: 'running',
        ipv4: '203.0.113.10',
      };
      const result = await sshInto(sshCtx(vm, false), VM_ID);
      expect(result.exitCode).toBe(7);
      expect(result.render()).toEqual({ lines: [] });
    } finally {
      process.env.PATH = before;
      fs.rmSync(bin, { recursive: true, force: true });
    }
  });

  test('returns the SSH target in JSON mode when running', async () => {
    const vm = {
      id: VM_ID,
      name: 'web-1',
      status: 'running',
      ipv4: '203.0.113.10',
    };
    const result = await sshInto(sshCtx(vm, true), VM_ID);
    expect(result).toEqual({
      data: {
        host: '203.0.113.10',
        user: 'root',
        port: 22,
        host_key_fingerprint: null,
      },
    });
  });
});

describe('vms get', () => {
  function getCtx(vm: any) {
    return {
      api: () => ({ get: async () => ({ vm }) }),
      args: [VM_ID],
      flags: {},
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
  }

  test('hides the ssh hint while the VM is being created', async () => {
    const ctx = getCtx({ id: VM_ID, name: 'pending', status: 'creating' });
    const result = await getCmd.run(ctx);
    const hints = (result.render!(result.data, ctx.io) as any).detail.hints as [
      string,
      string,
    ][];
    expect(hints.some(([cmd]) => cmd.includes('vms ssh'))).toBe(false);
    expect(hints.some(([cmd]) => cmd.includes('open'))).toBe(true);
  });

  test('shows the ssh hint once the VM is running', async () => {
    const ctx = getCtx({ id: VM_ID, name: 'web-1', status: 'running' });
    const result = await getCmd.run(ctx);
    const hints = (result.render!(result.data, ctx.io) as any).detail.hints as [
      string,
      string,
    ][];
    expect(hints.some(([cmd]) => cmd.includes('vms ssh'))).toBe(true);
  });
});

describe('vms snapshots and clone', () => {
  const cmd = (path: string) =>
    commands.find((c) => c.path.join(' ') === path)!;
  function ctxFor(args: string[], flags: Record<string, any>, yes = true) {
    const calls: Array<[string, string, any]> = [];
    const { ctx } = createCtx(() => ({ id: VM_ID, name: 'web' }));
    ctx.args = args;
    ctx.flags = flags;
    ctx.io.yes = yes;
    ctx.api = () => ({
      get: async (segs: string[]) => {
        calls.push(['GET', segs.join('/'), undefined]);
        if (segs.length === 1) return { vms: [{ id: VM_ID, name: 'web' }] };
        if (segs[2] === 'snapshots')
          return { snapshots: [{ id: 'bq1', name: 'a', created_at: 1 }] };
        return { vm: { id: VM_ID, name: 'web' } };
      },
      post: async (segs: string[], body: any) => {
        calls.push(['POST', segs.join('/'), body]);
        return segs[2] === 'clone'
          ? { vm: { id: 'new', name: body.name, ip_address: '203.0.113.9' } }
          : { snapshot: { id: 'bq1', name: body?.name } };
      },
      delete: async (segs: string[]) => {
        calls.push(['DELETE', segs.join('/'), undefined]);
        return {};
      },
    });
    return { ctx, calls };
  }

  test('takes and rolls back a snapshot', async () => {
    const taken = ctxFor([VM_ID], { name: 'before' });
    await cmd('vms snapshots create').run(taken.ctx);
    expect(taken.calls.at(-1)).toEqual([
      'POST',
      `vms/${VM_ID}/snapshots`,
      { name: 'before' },
    ]);
    const back = ctxFor([VM_ID, 'bq1'], {});
    await cmd('vms snapshots rollback').run(back.ctx);
    expect(back.calls.at(-1)?.[1]).toBe(`vms/${VM_ID}/snapshots/bq1/rollback`);
  });

  test('rolling back and deleting need --yes in scripts', async () => {
    for (const path of ['vms snapshots rollback', 'vms snapshots delete']) {
      const { ctx, calls } = ctxFor([VM_ID, 'bq1'], {}, false);
      await expect(cmd(path).run(ctx)).rejects.toThrow('destructive');
      expect(calls.filter(([method]) => method !== 'GET')).toEqual([]);
    }
  });

  test('clones with a valid name only', async () => {
    const { ctx, calls } = ctxFor([VM_ID], {
      name: 'web-2',
      'ipv6-only': true,
    });
    const result = await cmd('vms clone').run(ctx);
    expect(calls.at(-1)).toEqual([
      'POST',
      `vms/${VM_ID}/clone`,
      { name: 'web-2', ipv4: false },
    ]);
    expect(lines(result, ctx.io)).toContain('203.0.113.9');
    const bad = ctxFor([VM_ID], { name: 'web 2' });
    await expect(cmd('vms clone').run(bad.ctx)).rejects.toThrow('hyphens');
  });
});

describe('work on a VPS that takes a while', () => {
  const cmd = (path: string) =>
    commands.find((c) => c.path.join(' ') === path)!;
  const run = async (path: string, answer: any, vms: any[], lists: any[]) => {
    const waits: number[] = [];
    const result = await cmd(path).run({
      api: () => ({
        get: async (segs: string[]) => {
          if (segs[0] === 'operating-systems')
            return { operating_systems: [{ id: 'os', name: 'Debian 12' }] };
          if (segs[2] === 'backups') return lists.shift();
          return { vm: vms.length > 1 ? vms.shift() : vms[0] };
        },
        post: async (_: string[], __: unknown, timeout: number) => {
          waits.push(timeout);
          return answer;
        },
      }),
      args: [VM_ID, 'token'],
      flags: { os: 'os' },
      io: { json: true, yes: true, interactive: false, theme },
    } as any);
    expect(waits[0]).toBeGreaterThan(120_000);
    return result.data as any;
  };
  const web = (status: string, last_failure: any = null) => ({
    id: VM_ID,
    name: 'web',
    status,
    last_failure,
  });
  const started = { success: true, running: true, message: 'started' };

  test('is followed until it is done', async () => {
    const backup = await run(
      'vms backups create',
      started,
      [web('running')],
      [{ running: false }],
    );
    expect(backup.message).toBe('Backup created');
    const restore = await run(
      'vms backups restore',
      started,
      [web('running')],
      [],
    );
    expect(restore.message).toBe('Backup restored');
    await run('vms reinstall', started, [web('stopped')], []);
  });

  test('ends with the failure the API reports', async () => {
    const failed = web('running', { action: 'backup', message: 'Too full' });
    expect(
      run('vms backups create', started, [failed], [{ running: false }]),
    ).rejects.toThrow('Too full');
    expect(run('vms reinstall', started, [web('error')], [])).rejects.toThrow(
      'error',
    );
  });

  test('a failed start ends the wait', async () => {
    const ctx = {
      api: () => ({
        get: async () => ({
          vm: web('stopped', { action: 'starting', message: 'No memory' }),
        }),
        post: async () => ({}),
      }),
      args: [VM_ID],
      flags: { wait: true },
      io: { json: true, interactive: false, theme },
    } as any;
    expect(cmd('vms start').run(ctx)).rejects.toThrow('No memory');
  });
});

test('backups list shows the id to restore with and a readable size', async () => {
  const list = commands.find((c) => c.path.join(' ') === 'vms backups list')!;
  const ctx = {
    api: () => ({
      get: async () => ({
        backups: [{ id: 'dG9rZW4', name: 'a.vma.zst', ctime: 1, size: 2048 }],
      }),
    }),
    args: [VM_ID],
    flags: {},
    io: { json: false, interactive: false, theme },
  } as any;
  const result = await list.run(ctx);
  const [row] = (result.render!(result.data, ctx.io) as any).table.rows;
  expect(row.slice(0, 3)).toEqual(['dG9rZW4', 'a.vma.zst', '2.0 KB']);
});

test('get shows the system, the IPv6 block and auto-renew as they are', async () => {
  const fieldsOf = async (vm: any) => {
    const ctx = {
      api: () => ({ get: async () => ({ vm }) }),
      args: [VM_ID],
      flags: {},
      io: { json: false, interactive: false, theme },
    } as any;
    const result = await getCmd.run(ctx);
    return new Map<string, string>(
      (result.render!(result.data, ctx.io) as any).detail.fields,
    );
  };
  const vm = {
    id: VM_ID,
    status: 'running',
    os: { id: 'os', name: 'Debian 12' },
    ipv6_addresses: [{ address: '2001:db8::', cidr: '48' }],
    expires_at: 1,
  };
  const shown = await fieldsOf({ ...vm, auto_renew: true });
  expect(shown.get('OS')).toBe('Debian 12');
  expect(shown.get('IPv6')).toBe('2001:db8::/48');
  expect(shown.get('Renews')).toContain('auto-renew on');
  expect((await fieldsOf(vm)).get('Renews')).not.toContain('auto-renew');
});

test('ssh reaches an IPv6-only VPS', async () => {
  const vm = { id: VM_ID, status: 'running', ipv4: null, ipv6: '2001:db8::1' };
  const result = await sshInto(sshCtx(vm, true), VM_ID);
  expect((result.data as any).host).toBe('2001:db8::1');
});

test('vms os finds a node by its name', async () => {
  const osCmd = commands.find((c) => c.path.join(' ') === 'vms os')!;
  const named = createCtx(() => null);
  const { data } = (await osCmd.run((named as any).ctx ?? named)) as any;
  expect(data).toHaveLength(1);
});
