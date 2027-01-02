import { CliError, usageError } from '../core/errors';
import { followDeployment } from './deploy-follow';
import { confirmDestroy, waitPoll } from '../core/confirm';
import { resolveResource } from '../core/resolve';
import { sanitize } from '../core/output';
import { positiveInt } from '../core/validate';
import { relTime, shortId } from '../ui/format';
import { statusText } from '../ui/theme';
import { register, type RunContext } from '../registry';
import type { Renderable } from '../core/output';

// Runtime commands for container servers: logs, health checks, the private
// network, public access and git deployment rollbacks.

function checkmark(ui: { theme: any }, msg: string): string {
  return `${ui.theme.paint('success', ui.theme.glyph('check'))} ${msg}`;
}

async function resolveSrv(ctx: RunContext) {
  return resolveResource(ctx, 'servers', ctx.args[0], ctx.io.theme);
}

function optionalInt(ctx: RunContext, flag: string): number | undefined {
  const v = ctx.flags[flag];
  return v === undefined ? undefined : positiveInt(String(v), flag);
}

// "10m", "2h", "1d", "90s" or anything Date can parse -> unix seconds.
export function parseSince(value: string, now = Date.now()): number {
  const m = /^(\d+)([smhd])$/.exec(value.trim());
  if (m) {
    const unit = { s: 1, m: 60, h: 3600, d: 86400 }[
      m[2] as 's' | 'm' | 'h' | 'd'
    ];
    return Math.floor(now / 1000) - Number(m[1]) * unit;
  }
  const t = Date.parse(value);
  if (Number.isNaN(t))
    throw usageError(
      `Invalid --since "${value}": use a duration like 10m, 2h, 1d or a date`,
    );
  return Math.floor(t / 1000);
}

export interface LogEntry {
  t: string | null;
  line: string;
}

// Reads an NDJSON body line by line.
export async function* ndjson(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const parts = pending.split('\n');
      pending = parts.pop() ?? '';
      for (const part of parts) {
        if (!part.trim()) continue;
        try {
          yield JSON.parse(part) as Record<string, any>;
        } catch {}
      }
    }
    pending += decoder.decode();
    if (pending.trim()) {
      try {
        yield JSON.parse(pending) as Record<string, any>;
      } catch {}
    }
  } finally {
    reader.releaseLock();
  }
}

function formatEntry(entry: LogEntry, timestamps: boolean, theme: any): string {
  const line = sanitize(entry.line);
  if (!timestamps || !entry.t) return line;
  const ts = entry.t.replace(/\.\d+Z$/, 'Z');
  return `${theme.paint('muted', ts)} ${line}`;
}

register({
  path: ['servers', 'logs'],
  summary: 'Print or follow a server’s output',
  description:
    'Prints what the container writes to stdout/stderr (the dashboard console). ' +
    'With --follow it keeps streaming, reconnecting across restarts, until Ctrl-C. ' +
    'With --json each line is a {"t","line"} object (NDJSON while following).',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {
    follow: {
      type: 'boolean',
      short: 'f',
      description: 'Keep streaming new output',
    },
    tail: {
      type: 'string',
      placeholder: 'n',
      description: 'Lines of history to start with (default 200, max 5000)',
    },
    since: {
      type: 'string',
      placeholder: 'when',
      description: 'Only output after this time (10m, 2h, 1d or a date)',
    },
    timestamps: {
      type: 'boolean',
      short: 't',
      description: 'Prefix each line with its time',
    },
  },
  scope: 'servers:read',
  examples: [
    'bitqate servers logs api',
    'bitqate servers logs api -f --tail 50',
    'bitqate servers logs api --since 1h --timestamps',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    const tailFlag = ctx.flags.tail;
    const tail =
      tailFlag === undefined
        ? 200
        : /^\d+$/.test(String(tailFlag))
          ? Number(tailFlag)
          : (() => {
              throw usageError('--tail must be a whole number');
            })();
    const since = ctx.flags.since
      ? parseSince(String(ctx.flags.since))
      : undefined;
    const timestamps = !!ctx.flags.timestamps;

    if (!ctx.flags.follow) {
      const resp = await ctx
        .api()
        .stream(['servers', id, 'logs'], { tail, since });
      const entries: LogEntry[] = [];
      for await (const obj of ndjson(resp.body as ReadableStream<Uint8Array>)) {
        if (typeof obj.line === 'string')
          entries.push({ t: obj.t ?? null, line: obj.line });
        else if (obj.event === 'error')
          throw new CliError(
            'server',
            String(obj.message ?? 'Could not read logs'),
          );
      }
      return {
        data: entries,
        render: (rows: LogEntry[], ui) => ({
          lines: rows.length
            ? rows.map((e) => formatEntry(e, timestamps, ui.theme))
            : [ui.theme.paint('muted', `No output from ${name} yet.`)],
        }),
      };
    }

    // Follow until Ctrl-C. The daemon ends the stream when the container
    // stops; reconnect from the last line seen so restarts and redeploys
    // don't end the session.
    const theme = ctx.io.theme;
    const note = (msg: string) => {
      if (!ctx.io.json) process.stderr.write(`${theme.paint('muted', msg)}\n`);
    };
    let lastT: string | null = null;
    let sinceSec = since;
    let connected = false;
    let printed = false;
    let stopNoted = false;
    let failures = 0;
    for (;;) {
      let pause = 2000;
      try {
        const resp = await ctx.api().stream(['servers', id, 'logs'], {
          follow: 1,
          tail: lastT ? 5000 : printed ? 0 : tail,
          since: sinceSec,
        });
        connected = true;
        for await (const obj of ndjson(
          resp.body as ReadableStream<Uint8Array>,
        )) {
          failures = 0;
          if (typeof obj.line === 'string') {
            const entry: LogEntry = { t: obj.t ?? null, line: obj.line };
            // Reconnects resume at whole seconds; skip what was printed.
            if (lastT && entry.t && entry.t <= lastT) continue;
            if (entry.t) lastT = entry.t;
            printed = true;
            stopNoted = false;
            process.stdout.write(
              ctx.io.json
                ? `${JSON.stringify(entry)}\n`
                : `${formatEntry(entry, timestamps, theme)}\n`,
            );
          } else if (obj.event === 'exit') {
            if (!stopNoted)
              note(
                `${name} stopped; waiting for it to start again (Ctrl-C to quit)`,
              );
            stopNoted = true;
          } else if (obj.event === 'error') {
            note(`— log stream error: ${sanitize(String(obj.message ?? ''))}`);
          }
        }
      } catch (err) {
        const code = err instanceof CliError ? err.code : 'network';
        if (code !== 'not_found') {
          const outage =
            code === 'network' || code === 'server' || code === 'rate_limited';
          if (!outage || !connected) throw err;
          if (++failures === 1)
            note('connection lost; trying again (Ctrl-C to quit)');
          const wait = err instanceof CliError ? err.retryAfter : undefined;
          pause = wait
            ? Math.min(wait * 1000, 60_000)
            : Math.min(2000 * failures, 30_000);
        }
      }
      if (lastT) sinceSec = Math.floor(Date.parse(lastT) / 1000);
      await new Promise((r) => setTimeout(r, pause));
    }
  },
});

// ---------- health checks ----------

function healthLines(d: any, ui: any): Renderable {
  if (!d.healthCheck) {
    return {
      lines: [
        'No health check configured.',
        ui.theme.paint(
          'muted',
          'Add one with: bitqate servers health set <server> --path /healthz',
        ),
      ],
    };
  }
  const hc = d.healthCheck;
  return {
    detail: {
      title: `Health  ${statusText(ui.theme, d.status ?? 'unknown')}`,
      fields: [
        ['Check', hc.type === 'tcp' ? 'TCP connect' : `HTTP GET ${hc.path}`],
        ['Every', `${hc.intervalSec}s (timeout ${hc.timeoutSec}s)`],
        ['Unhealthy after', `${hc.failureThreshold} failures`],
        ['Grace period', `${hc.gracePeriodSec}s after start`],
        ['Auto-restart', hc.autoRestart ? 'on (max 3/hour)' : 'off'],
        ['Last checked', d.lastCheckedAt ? relTime(d.lastCheckedAt) : '—'],
        ['Last error', d.lastError ?? '—'],
        ['Restarts (1h)', String(d.restartsLastHour ?? 0)],
      ],
    },
  };
}

register({
  path: ['servers', 'health', 'get'],
  summary: 'Show the health check and its last result',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:read',
  aliases: ['show', 'info'],
  examples: ['bitqate servers health get api'],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx.api().get(['servers', id, 'health-check']);
    return { data, render: healthLines };
  },
});

register({
  path: ['servers', 'health', 'set'],
  summary: 'Configure the health check',
  description:
    'Git deploys only switch traffic once the check passes (and restore the ' +
    'previous version if it never does). A running server that keeps failing ' +
    'is restarted, at most 3 times an hour.',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {
    type: {
      type: 'string',
      placeholder: 'http|tcp',
      description: 'Check type (default http)',
    },
    path: {
      type: 'string',
      placeholder: 'path',
      description: 'HTTP path that must return 2xx/3xx (default /)',
    },
    interval: {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds between checks (10-3600, default 30)',
    },
    timeout: {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds per check (1-60, default 5)',
    },
    failures: {
      type: 'string',
      placeholder: 'n',
      description: 'Failures in a row before unhealthy (default 3)',
    },
    grace: {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds after start before failures count (default 60)',
    },
    'no-restart': {
      type: 'boolean',
      description: 'Report only; never restart',
    },
  },
  scope: 'servers:write',
  examples: [
    'bitqate servers health set api --path /healthz',
    'bitqate servers health set db --type tcp --interval 60',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    const type = ctx.flags.type ?? 'http';
    if (type !== 'http' && type !== 'tcp')
      throw usageError('--type must be http or tcp');
    if (type === 'tcp' && ctx.flags.path)
      throw usageError('--path only applies to http checks');
    const healthCheck = {
      type,
      ...(type === 'http' ? { path: ctx.flags.path ?? '/' } : {}),
      intervalSec: optionalInt(ctx, 'interval'),
      timeoutSec: optionalInt(ctx, 'timeout'),
      failureThreshold: optionalInt(ctx, 'failures'),
      gracePeriodSec: ctx.flags.grace === '0' ? 0 : optionalInt(ctx, 'grace'),
      autoRestart: !ctx.flags['no-restart'],
    };
    const resp = await ctx
      .api()
      .put(['servers', id, 'health-check'], { healthCheck });
    const hc = resp?.healthCheck ?? healthCheck;
    return {
      data: { id, healthCheck: hc },
      render: (_d, ui) => ({
        lines: [
          checkmark(
            ui,
            `Health check for ${name}: ${hc.type === 'tcp' ? 'TCP connect' : `GET ${hc.path}`} every ${hc.intervalSec ?? 30}s`,
          ),
        ],
      }),
    };
  },
});

register({
  path: ['servers', 'health', 'clear'],
  summary: 'Remove the health check',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:write',
  aliases: ['rm'],
  examples: ['bitqate servers health clear api'],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    await ctx.api().put(['servers', id, 'health-check'], { healthCheck: null });
    return {
      data: { id, healthCheck: null },
      render: (_d, ui) => ({
        lines: [checkmark(ui, `Removed the health check from ${name}`)],
      }),
    };
  },
});

function appLines(d: any, ui: any): Renderable {
  const customPort = d.appPort !== null && d.appPort !== undefined;
  const customPath = d.dataPath !== null && d.dataPath !== undefined;
  const detail: [string, string][] = [
    [
      'App port',
      d.effectivePort === null
        ? 'set by the image'
        : `${d.effectivePort ?? 8000}${customPort ? '' : ' (default)'}`,
    ],
    [
      'Data path',
      `${d.effectiveDataPath ?? '/app/data'}${customPath ? '' : ' (default)'}`,
    ],
  ];
  return { detail: { title: 'App settings', fields: detail } };
}

register({
  path: ['servers', 'app', 'get'],
  summary: 'Show the app port and data path (git deploys)',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:read',
  aliases: ['show', 'info'],
  examples: ['bitqate servers app get api'],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx.api().get(['servers', id, 'app-settings']);
    return { data, render: appLines };
  },
});

register({
  path: ['servers', 'app', 'set'],
  summary: 'Set the app port and data path (git deploys)',
  description:
    'The port your app listens on inside the container (PORT is set to it) ' +
    'and the path its persistent volume is mounted at. Changes apply on the ' +
    'next deploy or restart.',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {
    port: {
      type: 'string',
      placeholder: 'n',
      description: 'Container port the app listens on (1-65535)',
    },
    'data-path': {
      type: 'string',
      placeholder: 'path',
      description: 'Container path the persistent volume mounts at',
    },
    'reset-port': {
      type: 'boolean',
      description: 'Restore the default port (8000)',
    },
    'reset-data-path': {
      type: 'boolean',
      description: 'Restore the default data path (/app/data)',
    },
  },
  scope: 'servers:write',
  examples: [
    'bitqate servers app set api --port 3000',
    'bitqate servers app set api --data-path /data',
    'bitqate servers app set api --reset-port',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    const body: Record<string, number | string | null> = {};
    if (ctx.flags['reset-port']) body.appPort = null;
    else if (ctx.flags.port !== undefined)
      body.appPort = positiveInt(String(ctx.flags.port), '--port');
    if (ctx.flags['reset-data-path']) body.dataPath = null;
    else if (ctx.flags['data-path'] !== undefined)
      body.dataPath = String(ctx.flags['data-path']);
    if (Object.keys(body).length === 0)
      throw usageError(
        'Nothing to change: pass --port, --data-path, --reset-port or --reset-data-path',
      );
    const data = await ctx.api().put(['servers', id, 'app-settings'], body);
    return {
      data: { id, ...data },
      render: (_d, ui) => ({
        lines: [
          checkmark(ui, `App settings for ${name} saved`),
          ui.theme.paint(
            'muted',
            `App port ${data?.effectivePort === null ? 'set by the image' : (data?.effectivePort ?? 8000)} · data path ${data?.effectiveDataPath ?? '/app/data'} - applies on the next deploy or restart`,
          ),
        ],
      }),
    };
  },
});

function importLines(d: any, ui: any): Renderable {
  const lines: string[] = [];
  if (d.lines?.length) lines.push(...d.lines.slice(-40));
  lines.push(`status: ${d.status}`);
  if (d.summary?.items?.length) {
    lines.push('', 'Source vs target row counts:');
    for (const i of d.summary.items) {
      const mark =
        i.source === null || i.target === null
          ? '?'
          : i.source === i.target
            ? '✓'
            : '✗';
      lines.push(
        `  ${mark} ${sanitize(i.name)}  source=${i.source ?? 'n/a'} target=${i.target ?? 'n/a'}`,
      );
    }
  }
  return { lines };
}

function importStatus(d: any): void {
  if (d.status === 'failed') {
    throw new CliError('server', 'The import failed (see log above)');
  }
}

register({
  path: ['servers', 'db', 'import'],
  summary: 'Import a database from a connection string',
  description:
    'Copies data into the database server from a provider connection ' +
    'string (postgres://, mysql://, mongodb://, redis://). Streams the ' +
    'progress; --no-follow returns immediately with the job id.',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {
    'from-url': {
      type: 'string',
      placeholder: 'url',
      description: 'Connection string of the source database',
    },
    'from-url-stdin': {
      type: 'boolean',
      description: 'Read the connection string from stdin',
    },
    database: {
      type: 'string',
      placeholder: 'name',
      description:
        "Target database name (default: the server's default, for MySQL the source's name)",
    },
    replace: {
      type: 'boolean',
      description: 'Drop existing data in the target first',
    },
    'no-follow': { type: 'boolean', description: 'Do not stream progress' },
  },
  scope: 'servers:write',
  destructive: true,
  confirmInside: true,
  examples: [
    'bitqate servers db import pg --from-url postgres://u:p@host:5432/db',
    'bitqate servers db import mongo --from-url-stdin --replace -y',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    let url = ctx.flags['from-url'];
    if (ctx.flags['from-url-stdin']) {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      url = Buffer.concat(chunks).toString('utf-8').trim();
    }
    if (!url) throw usageError('Pass --from-url <url> or --from-url-stdin');

    await confirmDestroy(
      ctx,
      name,
      ctx.flags.replace
        ? `the data in ${name}`
        : `any data in ${name} that the import overwrites`,
    );

    const resp = await ctx.api().post(['servers', id, 'database', 'import'], {
      source: { type: 'url', url },
      targetDatabase: ctx.flags.database,
      replace: !!ctx.flags.replace,
    });
    const jobId = resp?.jobId;
    if (!jobId) throw new CliError('server', 'The import could not start');

    if (ctx.flags['no-follow'] || ctx.io.json) {
      return {
        data: { id, jobId },
        render: (d, ui) => ({
          lines: [checkmark(ui, `Import ${d.jobId} started on ${name}`)],
        }),
      };
    }

    let offset = 0;
    for (;;) {
      const data = await ctx
        .api()
        .get(['servers', id, 'database', 'import', jobId]);
      const lines: string[] = data?.lines ?? [];
      const dropped = Number(data?.droppedLines) || 0;
      if (dropped > offset)
        process.stderr.write(`… ${dropped - offset} lines skipped\n`);
      for (const l of lines.slice(Math.max(0, offset - dropped)))
        process.stderr.write(`${l}\n`);
      offset = dropped + lines.length;
      if (data?.status !== 'running') {
        importStatus(data);
        return { data, render: importLines };
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  },
});

register({
  path: ['servers', 'db', 'import-status'],
  summary: 'Show a database import job',
  args: [
    { name: 'id', required: false, description: 'Server name or ID' },
    { name: 'jobId', required: true, description: 'Import job ID' },
  ],
  flags: {},
  scope: 'servers:read',
  examples: ['bitqate servers db import-status pg 8f2e1c'],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx
      .api()
      .get(['servers', id, 'database', 'import', ctx.args[1]]);
    if (data?.status === 'failed')
      for (const l of (data.lines ?? []).slice(-40))
        process.stderr.write(`${sanitize(String(l))}\n`);
    importStatus(data);
    return { data, render: importLines };
  },
});

// ---------- private network ----------

const VPS_STATES: Record<string, string> = {
  connecting: 'Connecting. Check again in a minute.',
  stopped: 'Connects when the VPS starts.',
};

function peerLines(peers: any[]): string[] {
  return peers.map(
    (p) =>
      `  ${p.hostname}${p.ip ? `  ${p.ip}` : ''}  (${sanitize(p.name ?? p.id)}${p.type === 'vps' ? ', VPS' : ''})`,
  );
}

function networkRender(d: any, ui: any, resource = 'servers'): Renderable {
  const command = resource === 'vms' ? 'private-network' : 'network';
  if (!d.enabled) {
    return {
      lines: [
        'Not on the private network.',
        ui.theme.paint(
          'muted',
          `Join with: bitqate ${resource} ${command} enable <${resource === 'vms' ? 'vm' : 'server'}> --hostname ${d.suggestedHostname ?? 'name'}`,
        ),
      ],
    };
  }
  const lines = [
    `${ui.theme.paint('strong', d.hostname)}${d.ip ? `  ${d.ip}` : ''}`,
  ];
  if (d.restartRequired)
    lines.push(
      ui.theme.paint('warning', 'Restart the server to join the network.'),
    );
  if (d.state === 'failed')
    lines.push(
      ui.theme.paint('warning', sanitize(d.error ?? 'Not connected.')),
    );
  else if (VPS_STATES[d.state])
    lines.push(ui.theme.paint('muted', VPS_STATES[d.state]));
  if (d.peers?.length) {
    lines.push('', 'Reachable from here:', ...peerLines(d.peers));
  } else if (!d.connecting?.length) {
    lines.push(
      '',
      ui.theme.paint('muted', 'Nothing else in this workspace has joined yet.'),
    );
  }
  if (d.connecting?.length)
    lines.push('', 'Connecting:', ...peerLines(d.connecting));
  if (d.otherNodes?.length)
    lines.push(
      ui.theme.paint(
        'muted',
        `Not reachable from here: ${d.otherNodes.map((o: any) => sanitize(o.name ?? o.id)).join(', ')}`,
      ),
    );
  return { lines };
}

register({
  path: ['servers', 'network', 'get'],
  summary: 'Show private network membership and peers',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:read',
  aliases: ['show', 'info'],
  examples: ['bitqate servers network get api'],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx.api().get(['servers', id, 'private-network']);
    return { data, render: (d, ui) => networkRender(d, ui) };
  },
});

register({
  path: ['servers', 'network', 'enable'],
  summary: 'Join the workspace private network',
  description:
    'Servers and VMs of one workspace reach each other at ' +
    '<hostname>.internal without being open to the internet. ' +
    'Takes effect on the server’s next restart.',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {
    hostname: {
      type: 'string',
      placeholder: 'name',
      description: 'Name before .internal (default: from the server name)',
    },
  },
  scope: 'servers:write',
  examples: [
    'bitqate servers network enable db --hostname db',
    'bitqate servers network enable api',
  ],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx.api().put(['servers', id, 'private-network'], {
      enabled: true,
      ...(ctx.flags.hostname ? { hostname: ctx.flags.hostname } : {}),
    });
    return { data, render: (d, ui) => networkRender(d, ui) };
  },
});

register({
  path: ['servers', 'network', 'disable'],
  summary: 'Leave the private network',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:write',
  examples: ['bitqate servers network disable api'],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    await ctx.api().put(['servers', id, 'private-network'], { enabled: false });
    return {
      data: { id, enabled: false },
      render: (_d, ui) => ({
        lines: [
          checkmark(ui, `${name} left the private network`),
          ui.theme.paint(
            'muted',
            'Its address is released after its next restart.',
          ),
        ],
      }),
    };
  },
});

const resolveVps = (ctx: RunContext) =>
  resolveResource(ctx, 'vms', ctx.args[0], ctx.io.theme);

const vpsNetworkRender = (d: any, ui: any) => networkRender(d, ui, 'vms');

register({
  path: ['vms', 'private-network', 'get'],
  summary: 'Show private network membership and peers',
  args: [{ name: 'id', required: false, description: 'VM name or ID' }],
  flags: {},
  scope: 'vms:read',
  aliases: ['show', 'info'],
  examples: ['bitqate vms private-network get dizzy-puma'],
  async run(ctx) {
    const { id } = await resolveVps(ctx);
    const data = await ctx.api().get(['vms', id, 'private-network']);
    return { data, render: vpsNetworkRender };
  },
});

register({
  path: ['vms', 'private-network', 'enable'],
  summary: 'Join the workspace private network',
  description:
    'Servers and VMs of one workspace reach each other at ' +
    '<hostname>.internal without being open to the internet. ' +
    'Installs WireGuard on the VM if it is missing.',
  args: [{ name: 'id', required: false, description: 'VM name or ID' }],
  flags: {
    hostname: {
      type: 'string',
      placeholder: 'name',
      description: 'Name before .internal (default: from the VM name)',
    },
  },
  scope: 'vms:write',
  examples: ['bitqate vms private-network enable dizzy-puma --hostname worker'],
  async run(ctx) {
    const { id } = await resolveVps(ctx);
    const data = await ctx.api().put(['vms', id, 'private-network'], {
      enabled: true,
      ...(ctx.flags.hostname ? { hostname: ctx.flags.hostname } : {}),
    });
    return { data, render: vpsNetworkRender };
  },
});

register({
  path: ['vms', 'private-network', 'disable'],
  summary: 'Leave the private network',
  args: [{ name: 'id', required: false, description: 'VM name or ID' }],
  flags: {},
  scope: 'vms:write',
  examples: ['bitqate vms private-network disable dizzy-puma'],
  async run(ctx) {
    const { id, name } = await resolveVps(ctx);
    await ctx.api().put(['vms', id, 'private-network'], { enabled: false });
    return {
      data: { id, enabled: false },
      render: (_d, ui) => ({
        lines: [checkmark(ui, `${name} left the private network`)],
      }),
    };
  },
});

// ---------- public access ----------

function publicAccessRender(d: any, ui: any): Renderable {
  const lines = [
    d.internalOnly
      ? `${ui.theme.paint('strong', 'Internal only')}: no public ports or HTTPS addresses`
      : `${ui.theme.paint('strong', 'Public')}: reachable from the internet`,
  ];
  if (d.internalOnly)
    lines.push(
      ui.theme.paint(
        'muted',
        'Reachable only from its private network at <hostname>.internal.',
      ),
    );
  if (d.restartRequired)
    lines.push(
      ui.theme.paint('warning', 'Restart the server to apply the change.'),
    );
  if (d.nodeUnavailable)
    lines.push(
      ui.theme.paint(
        'warning',
        "The server's node couldn't be reached; showing the stored setting.",
      ),
    );
  if (!d.internalOnly && !d.privateNetwork)
    lines.push(
      ui.theme.paint(
        'muted',
        'Join the private network first to make it internal only: bitqate servers network enable <server>',
      ),
    );
  return { lines };
}

register({
  path: ['servers', 'public-access', 'get'],
  summary: 'Show whether the server is internal only',
  args: [{ name: 'id', required: false, description: 'Server name or ID' }],
  flags: {},
  scope: 'servers:read',
  aliases: ['show', 'info'],
  examples: ['bitqate servers public-access get db'],
  async run(ctx) {
    const { id } = await resolveSrv(ctx);
    const data = await ctx.api().get(['servers', id, 'public-access']);
    return { data, render: publicAccessRender };
  },
});

for (const [op, internalOnly] of [
  ['enable', false],
  ['disable', true],
] as const) {
  register({
    path: ['servers', 'public-access', op],
    summary: internalOnly
      ? 'Turn off public ports and HTTPS addresses (internal only)'
      : 'Turn public ports and HTTPS addresses back on',
    description: internalOnly
      ? 'The server stays reachable only from its private network at ' +
        '<hostname>.internal. Needs the private network ' +
        '(bitqate servers network enable).'
      : undefined,
    args: [{ name: 'id', required: false, description: 'Server name or ID' }],
    flags: {},
    scope: 'servers:write',
    examples: [`bitqate servers public-access ${op} db`],
    async run(ctx) {
      const { id } = await resolveSrv(ctx);
      const data = await ctx
        .api()
        .put(['servers', id, 'public-access'], { internalOnly });
      return { data, render: publicAccessRender };
    },
  });
}

// ---------- rollback ----------

// Without an explicit deployment: the newest successful one older than the
// newest successful one, i.e. the version before the one that's live.
const isCommitSha = (sha: unknown) => /^[0-9a-f]{40}$/i.test(String(sha ?? ''));

export function isImageOnlyDeployment(d: any): boolean {
  return (
    d.triggered_by === 'upload' ||
    (d.triggered_by === 'rollback' && !isCommitSha(d.commit_sha))
  );
}

export function pickRollbackTarget(deployments: any[]): any | null {
  const ok = deployments
    .filter((d) => d.status === 'success')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return (
    ok
      .slice(1)
      .find((d) => isImageOnlyDeployment(d) || isCommitSha(d.commit_sha)) ??
    null
  );
}

export function findDeployment(
  deployments: any[],
  ref: string,
  name: string,
): any {
  const matches = deployments.filter(
    (d: any) => d.id === ref || d.id.startsWith(ref),
  );
  if (matches.length !== 1)
    throw new CliError(
      matches.length ? 'usage' : 'not_found',
      matches.length
        ? `Deployment ID "${ref}" is ambiguous`
        : `No deployment "${ref}" among the last 20 for ${name}`,
    );
  return matches[0];
}

register({
  path: ['servers', 'deployments', 'rollback'],
  summary: 'Go back to an earlier deployment',
  description:
    'Puts an earlier successful deployment back with the server’s current env ' +
    'vars. The node keeps the last 3 builds and reuses them; older git ' +
    'deployments are rebuilt from their exact commit, older uploads have to ' +
    'be deployed again. Without a deployment ID it picks the version before ' +
    'the live one. The next push still deploys as usual.',
  args: [
    { name: 'id', required: false, description: 'Server name or ID' },
    {
      name: 'deployId',
      required: false,
      description: 'Deployment ID (default: previous version)',
    },
  ],
  flags: {
    follow: {
      type: 'boolean',
      description: 'Stream deployment logs to the end',
    },
    'wait-timeout': {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds before giving up',
    },
  },
  scope: 'servers:write',
  examples: [
    'bitqate servers deployments rollback api --follow',
    'bitqate servers deployments rollback api 3f2a9c1e',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    const list =
      (await ctx.api().get(['servers', id, 'deployments']))?.deployments ?? [];
    let target: any;
    if (ctx.args[1]) {
      target = findDeployment(list, ctx.args[1], name);
    } else {
      target = pickRollbackTarget(list);
      if (!target)
        throw new CliError(
          'not_found',
          `${name} has no earlier successful deployment to roll back to`,
        );
    }

    const resp = await ctx
      .api()
      .post(['servers', id, 'deployments', target.id, 'rollback'], {});
    const deploymentId = resp?.deploymentId;
    const sha = isCommitSha(target.commit_sha)
      ? String(target.commit_sha).slice(0, 8)
      : `the upload from ${String(target.created_at ?? '')
          .slice(0, 16)
          .replace('T', ' ')}`;
    if (!ctx.flags.follow || !deploymentId) {
      return {
        data: {
          id,
          deploymentId,
          rollbackOf: target.id,
          commitSha: target.commit_sha,
          status: resp?.status,
        },
        render: (_d, ui) => ({
          lines: [
            checkmark(
              ui,
              `Rolling ${name} back to ${sha} (deployment ${shortId(deploymentId ?? '')})`,
            ),
            ui.theme.paint(
              'muted',
              `Follow with: bitqate servers deployments logs ${name} ${deploymentId}`,
            ),
          ],
        }),
      };
    }

    const timeoutMs = ctx.flags['wait-timeout']
      ? positiveInt(String(ctx.flags['wait-timeout']), 'wait-timeout') * 1000
      : 600_000;
    const dep = await followDeployment(
      ctx,
      { id, name },
      deploymentId,
      timeoutMs,
      'Rollback failed',
    );
    return {
      data: {
        id,
        deploymentId,
        rollbackOf: target.id,
        commitSha: target.commit_sha,
        status: dep.status,
      },
      render: (_d, ui) => ({
        lines: [checkmark(ui, `${name} is back on ${sha}`)],
      }),
    };
  },
});

export function pickRedeployTarget(deployments: any[]): any | null {
  return (
    deployments
      .slice()
      .sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at)),
      )[0] ?? null
  );
}

register({
  path: ['servers', 'deployments', 'redeploy'],
  summary: 'Rebuild the commit of a deployment',
  description:
    'Builds the exact commit of a finished deployment again with the ' +
    'server’s current env vars, e.g. to retry a failed build. Without a ' +
    'deployment ID it redeploys the newest one. A failed manual deploy has ' +
    'no recorded commit, so redeploying it builds the branch tip.',
  args: [
    { name: 'id', required: false, description: 'Server name or ID' },
    {
      name: 'deployId',
      required: false,
      description: 'Deployment ID (default: newest)',
    },
  ],
  flags: {
    follow: {
      type: 'boolean',
      description: 'Stream deployment logs to the end',
    },
    'wait-timeout': {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds before giving up',
    },
  },
  scope: 'servers:write',
  examples: [
    'bitqate servers deployments redeploy api --follow',
    'bitqate servers deployments redeploy api 3f2a9c1e',
  ],
  async run(ctx) {
    const { id, name } = await resolveSrv(ctx);
    const list =
      (await ctx.api().get(['servers', id, 'deployments']))?.deployments ?? [];
    let target: any;
    if (ctx.args[1]) {
      target = findDeployment(list, ctx.args[1], name);
    } else {
      target = pickRedeployTarget(list);
      if (!target)
        throw new CliError(
          'not_found',
          `${name} has no deployments to redeploy`,
        );
    }
    if (target.triggered_by === 'upload')
      throw new CliError(
        'usage',
        "Uploaded deployments can't be redeployed; deploy the code again with --dir.",
      );

    const resp = await ctx
      .api()
      .post(['servers', id, 'deployments', target.id, 'redeploy'], {});
    const deploymentId = resp?.deploymentId;
    const commitSha = resp?.commitSha ?? null;
    const detail = commitSha
      ? `at ${String(commitSha).slice(0, 8)}`
      : `from the tip of ${target.branch ?? 'its branch'}`;
    if (!ctx.flags.follow || !deploymentId) {
      return {
        data: {
          id,
          deploymentId,
          redeployOf: target.id,
          commitSha,
          status: resp?.status,
        },
        render: (_d, ui) => ({
          lines: [
            checkmark(
              ui,
              `Redeploying ${name} ${detail} (deployment ${shortId(deploymentId ?? '')})`,
            ),
            ui.theme.paint(
              'muted',
              `Follow with: bitqate servers deployments logs ${name} ${deploymentId}`,
            ),
          ],
        }),
      };
    }

    const timeoutMs = ctx.flags['wait-timeout']
      ? positiveInt(String(ctx.flags['wait-timeout']), 'wait-timeout') * 1000
      : 600_000;
    const dep = await followDeployment(
      ctx,
      { id, name },
      deploymentId,
      timeoutMs,
      'Redeploy failed',
    );
    return {
      data: {
        id,
        deploymentId,
        redeployOf: target.id,
        commitSha: dep.commit_sha ?? commitSha,
        status: dep.status,
      },
      render: (_d, ui) => ({
        lines: [
          checkmark(
            ui,
            `${name} is live on ${String(dep.commit_sha ?? commitSha ?? '').slice(0, 8)}`,
          ),
        ],
      }),
    };
  },
});
