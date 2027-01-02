import fs from 'node:fs';
import path from 'node:path';
import { CliError, usageError } from '../core/errors';
import {
  findLink,
  LINK_FILE,
  linkedServers,
  writeServerLink,
} from '../core/link';
import { sendPower, stillRunning } from '../core/power';
import { resolveResource } from '../core/resolve';
import { envFromFilesAndFlags } from '../core/validate';
import { findCommand, register, type RunContext } from '../registry';
import { shortId } from '../ui/format';
import { statusText } from '../ui/theme';

function check(ctx: RunContext, msg: string): string {
  return `${ctx.io.theme.paint('success', ctx.io.theme.glyph('check'))} ${msg}`;
}

function muted(ctx: RunContext, msg: string): string {
  return ctx.io.theme.paint('muted', msg);
}

function serverFlag(ctx: RunContext) {
  return resolveResource(ctx, 'servers', ctx.flags.server, ctx.io.theme);
}

const SERVER_FLAG = {
  server: {
    type: 'string' as const,
    short: 's',
    placeholder: 'name',
    description: 'Server name or ID (default: the linked server)',
  },
};

register({
  path: ['link'],
  summary: 'Link this directory to a server',
  description: `Writes ${LINK_FILE} here. Commands run in this directory, or below it, then act on that server when you don't name one.`,
  args: [{ name: 'server', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:read',
  examples: ['bitqate link', 'bitqate link api'],
  async run(ctx) {
    const existing = findLink();
    if (existing && Object.keys(existing.services).length && !existing.server)
      throw new CliError('usage', `${existing.file} links a whole project.`, {
        hint: 'Run bitqate unlink first to link a single server',
      });
    const target = await resolveResource(
      ctx,
      'servers',
      ctx.args[0],
      ctx.io.theme,
      { ignoreContext: true },
    );
    if (ctx.flags['dry-run'])
      return {
        data: { id: target.id, name: target.name, file: null },
        render: (d) => ({ lines: [`Would link to ${d.name}`] }),
      };
    const file = writeServerLink(process.cwd(), target);
    return {
      data: { id: target.id, name: target.name, file },
      render: (d) => ({
        lines: [
          check(ctx, `Linked to ${d.name}`),
          muted(ctx, `Try bitqate status, bitqate logs -f or bitqate deploy`),
        ],
      }),
    };
  },
});

register({
  path: ['unlink'],
  summary: 'Remove the directory link',
  args: [],
  flags: {},
  scope: null,
  examples: ['bitqate unlink'],
  async run(ctx) {
    const link = findLink();
    if (!link)
      return {
        data: { unlinked: false },
        render: () => ({ lines: ['This directory is not linked.'] }),
      };
    const names = linkedServers(link).map((s) => s.name);
    if (ctx.flags['dry-run'])
      return {
        data: { unlinked: false, file: link.file },
        render: () => ({ lines: [`Would unlink ${names.join(', ')}`] }),
      };
    fs.rmSync(link.file);
    return {
      data: { unlinked: true, file: link.file },
      render: () => ({
        lines: [check(ctx, `Unlinked ${names.join(', ')}`)],
      }),
    };
  },
});

function contextServerRef(): string | undefined | null {
  if (process.env.BITQATE_SERVER) return process.env.BITQATE_SERVER;
  const linked = linkedServers(findLink());
  if (linked.length === 1) return linked[0].id;
  return linked.length ? undefined : null;
}

async function overview(ctx: RunContext) {
  const [vms, servers] = await Promise.all([
    ctx
      .api()
      .get(['vms'])
      .then((r) => (r?.vms ?? []) as any[])
      .catch((e) => {
        if (e instanceof CliError && e.code === 'forbidden') return null;
        throw e;
      }),
    ctx
      .api()
      .get(['servers'])
      .then((r) => (r?.servers ?? []) as any[])
      .catch((e) => {
        if (e instanceof CliError && e.code === 'forbidden') return null;
        throw e;
      }),
  ]);
  if (!vms && !servers)
    throw new CliError('forbidden', 'This token cannot list VMs or servers.', {
      hint: 'Add the vms:read or servers:read scope',
    });
  const data = { vms: vms ?? [], servers: servers ?? [] };
  return {
    data,
    render: (d: typeof data, ui: RunContext['io']) => {
      const rows = [
        ...d.servers.map((s) => ({ kind: 'server', ...s })),
        ...d.vms.map((v) => ({ kind: 'vm', ...v })),
      ];
      if (!rows.length)
        return {
          lines: [
            'Nothing here yet.',
            muted(ctx, 'Run bitqate deploy or bitqate vms create'),
          ],
        };
      const tty = !!process.stdout.isTTY;
      return {
        table: {
          columns: [
            { title: 'Name', truncate: true },
            { title: 'Type', priority: 6 },
            { title: 'Status', priority: 8 },
            { title: 'Address', priority: 4 },
            { title: 'ID', priority: 1 },
          ],
          rows: rows.map((r: any) => [
            r.name ?? '',
            r.kind === 'vm' ? 'VM' : 'Server',
            statusText(ui.theme, r.status ?? ''),
            r.kind === 'vm'
              ? (r.ipv4 ?? r.ipv6 ?? '')
              : r.address
                ? `${r.address.host}:${r.address.port}`
                : '',
            tty ? shortId(r.id ?? '') : (r.id ?? ''),
          ]),
          footer: `${d.servers.length} server${d.servers.length === 1 ? '' : 's'} · ${d.vms.length} VM${d.vms.length === 1 ? '' : 's'}`,
        },
      };
    },
  };
}

register({
  path: ['ls'],
  summary: 'List your servers and VMs',
  args: [],
  flags: {},
  scope: 'any',
  examples: ['bitqate ls', 'bitqate ls --json'],
  async run(ctx) {
    return overview(ctx);
  },
});

register({
  path: ['status'],
  summary: 'Show the linked server, or everything you run',
  args: [{ name: 'server', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'any',
  examples: ['bitqate status', 'bitqate status api'],
  async run(ctx) {
    const ref = ctx.args[0] ?? contextServerRef();
    if (ref === null) return overview(ctx);
    const get = findCommand(['servers', 'get']);
    if (!get) throw usageError('servers get is unavailable');
    return get.run({ ...ctx, args: ref === undefined ? [] : [ref] });
  },
});

function envTable(ctx: RunContext, name: string, vars: Record<string, string>) {
  const keys = Object.keys(vars).sort();
  if (!keys.length)
    return {
      lines: [
        `${name} has no environment variables.`,
        muted(ctx, 'Add one with bitqate env set KEY=value'),
      ],
    };
  return {
    table: {
      columns: [{ title: 'Name' }, { title: 'Value', truncate: true }],
      rows: keys.map((k) => [k, vars[k]]),
      footer: `${keys.length} variable${keys.length === 1 ? '' : 's'} on ${name}`,
    },
  };
}

async function patchEnv(
  ctx: RunContext,
  body: { set?: Record<string, string>; unset?: string[] },
  verb: string,
) {
  const { id, name } = await serverFlag(ctx);
  const resp = await ctx.api().patch(['servers', id, 'env'], body);
  const restarted = !!ctx.flags.restart;
  const pending = restarted
    ? (await sendPower(ctx, id, 'restart')).pending
    : false;
  const count = (body.set ? Object.keys(body.set) : (body.unset ?? [])).length;
  return {
    data: {
      id,
      name,
      variables: resp?.variables ?? {},
      restarted,
      ...(pending ? { pending } : {}),
    },
    render: () => ({
      lines: [
        check(
          ctx,
          `${verb} ${count} variable${count === 1 ? '' : 's'} on ${name}${restarted && !pending ? ' and restarted it' : ''}`,
        ),
        ...(pending ? [stillRunning('restart', name, id)] : []),
        ...(restarted
          ? []
          : [muted(ctx, `Takes effect on restart: bitqate restart ${name}`)]),
      ],
    }),
  };
}

const RESTART_FLAG = {
  restart: {
    type: 'boolean' as const,
    description: 'Restart the server so the change takes effect',
  },
};

register({
  path: ['env', 'list'],
  summary: 'List environment variables',
  args: [],
  flags: { ...SERVER_FLAG },
  scope: 'servers:write',
  aliases: ['ls'],
  examples: ['bitqate env', 'bitqate env list -s api --json'],
  async run(ctx) {
    const { id, name } = await serverFlag(ctx);
    const resp = await ctx.api().get(['servers', id, 'env']);
    const variables: Record<string, string> = resp?.variables ?? {};
    return {
      data: variables,
      render: () => envTable(ctx, name, variables),
    };
  },
});

register({
  path: ['env', 'set'],
  summary: 'Set environment variables, keeping the rest',
  args: [
    {
      name: 'KEY=value',
      required: false,
      variadic: true,
      description: 'One or more variables',
    },
  ],
  flags: {
    ...SERVER_FLAG,
    file: {
      type: 'string',
      short: 'f',
      multiple: true,
      placeholder: 'path',
      description: 'Read variables from a dotenv file',
    },
    ...RESTART_FLAG,
  },
  scope: 'servers:write',
  examples: [
    'bitqate env set NODE_ENV=production LOG_LEVEL=info',
    'bitqate env set -f .env.production --restart',
    'bitqate env set -s api API_KEY=secret',
  ],
  async run(ctx) {
    const set = envFromFilesAndFlags(ctx.flags.file, ctx.args);
    if (!Object.keys(set).length)
      throw usageError('Pass KEY=value pairs or --file');
    return patchEnv(ctx, { set }, 'Set');
  },
});

register({
  path: ['env', 'unset'],
  summary: 'Remove environment variables',
  args: [
    {
      name: 'KEY',
      required: true,
      variadic: true,
      description: 'Names to remove',
    },
  ],
  flags: { ...SERVER_FLAG, ...RESTART_FLAG },
  scope: 'servers:write',
  examples: [
    'bitqate env unset DEBUG',
    'bitqate env unset -s api A B --restart',
  ],
  async run(ctx) {
    for (const k of ctx.args)
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
        throw usageError(`Invalid variable name '${k}'`);
    return patchEnv(ctx, { unset: [...new Set(ctx.args)] }, 'Removed');
  },
});

function dotenvLine(k: string, v: string): string {
  return /^[A-Za-z0-9_./:@-]*$/.test(v)
    ? `${k}=${v}`
    : `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

register({
  path: ['env', 'pull'],
  summary: 'Write environment variables to a dotenv file',
  args: [
    {
      name: 'file',
      required: false,
      freeText: true,
      description: 'Output file (default .env)',
    },
  ],
  flags: { ...SERVER_FLAG },
  scope: 'servers:write',
  examples: ['bitqate env pull', 'bitqate env pull .env.local -s api'],
  async run(ctx) {
    const { id, name } = await serverFlag(ctx);
    const out = path.resolve(ctx.args[0] ?? '.env');
    if (fs.existsSync(out) && !ctx.io.yes)
      throw new CliError('usage', `${path.basename(out)} already exists.`, {
        hint: 'Pass --yes to overwrite it',
      });
    const resp = await ctx.api().get(['servers', id, 'env']);
    const vars: Record<string, string> = resp?.variables ?? {};
    const keys = Object.keys(vars).sort();
    const count = `${keys.length} variable${keys.length === 1 ? '' : 's'} from ${name} to ${path.relative(process.cwd(), out) || out}`;
    if (ctx.flags['dry-run'])
      return {
        data: { file: out, count: keys.length, written: false },
        render: () => ({ lines: [`Would write ${count}`] }),
      };
    fs.writeFileSync(
      out,
      keys.map((k) => dotenvLine(k, vars[k])).join('\n') +
        (keys.length ? '\n' : ''),
      { mode: 0o600 },
    );
    return {
      data: { file: out, count: keys.length },
      render: () => ({ lines: [check(ctx, `Wrote ${count}`)] }),
    };
  },
});
