import { confirmDestroy } from '../core/confirm';
import { CliError } from '../core/errors';
import { sanitize } from '../core/output';
import { resolveResource } from '../core/resolve';
import { cronFromFlags, describeSteps, parseSteps } from '../core/schedule';
import { positiveInt } from '../core/validate';
import { type IoContext, register, type RunContext } from '../registry';
import { relTime } from '../ui/format';

const SERVER_ARG = {
  name: 'id',
  required: false,
  description: 'Server name or ID',
};
const SCHEDULE_ARG = {
  name: 'schedule',
  required: true,
  description: 'Schedule name or ID',
};

const done = (message: string) => (_: unknown, ui: IoContext) => ({
  lines: [`${ui.theme.paint('success', ui.theme.glyph('check'))} ${message}`],
});

const resolveServer = (ctx: RunContext) =>
  resolveResource(ctx, 'servers', ctx.args[0], ctx.io.theme);

async function resolveTarget(ctx: RunContext) {
  const [server, target] =
    ctx.args.length > 1 ? ctx.args : [undefined, ctx.args[0]];
  const resolved = await resolveResource(ctx, 'servers', server, ctx.io.theme);
  return { ...resolved, target };
}

async function resolveSchedule(ctx: RunContext, serverId: string, ref: string) {
  const resp = await ctx.api().get(['servers', serverId, 'schedules']);
  const all: any[] = resp?.schedules ?? [];
  const exact = all.filter((s) => s.id === ref || s.name === ref);
  const matches = exact.length
    ? exact
    : all.filter((s) => s.id.startsWith(ref));
  if (matches.length === 0)
    throw new CliError('not_found', `Schedule '${ref}' not found`);
  if (matches.length > 1)
    throw new CliError(
      'usage',
      `Several schedules match '${ref}'. Use the full ID.`,
    );
  return matches[0];
}

register({
  path: ['servers', 'schedules', 'list'],
  summary: 'List schedules',
  args: [SERVER_ARG],
  flags: {},
  scope: 'servers:read',
  aliases: ['ls'],
  examples: ['bitqate servers schedules list api'],
  async run(ctx) {
    const { id } = await resolveServer(ctx);
    const resp = await ctx.api().get(['servers', id, 'schedules']);
    return {
      data: resp?.schedules ?? [],
      render: (rows: any[]) => ({
        table: {
          columns: [
            { title: 'ID' },
            { title: 'Name', priority: 6 },
            { title: 'When', priority: 4 },
            { title: 'Steps', priority: 2 },
            { title: 'Next run', priority: 5 },
            { title: 'Last', priority: 3 },
          ],
          rows: rows.map((s) => [
            s.id,
            sanitize(s.name),
            `${s.cron} ${s.timezone}`,
            sanitize(describeSteps(s.steps ?? [])),
            s.enabled
              ? relTime(new Date(s.next_run_at * 1000).toISOString())
              : 'paused',
            s.running ? 'running' : (s.last_status ?? '-'),
          ]),
          footer: rows.length
            ? undefined
            : 'No schedules yet. Create one with `bitqate servers schedules create`.',
        },
      }),
    };
  },
});

register({
  path: ['servers', 'schedules', 'create'],
  summary: 'Back up, restart or run commands on a schedule',
  args: [SERVER_ARG],
  flags: {
    name: { type: 'string', description: 'Name (default: "Schedule")' },
    do: {
      type: 'string',
      multiple: true,
      required: true,
      placeholder: 'step',
      description:
        'Step to run, in order: backup, start, stop, restart, "wait 5m" or "command <text>"',
    },
    every: {
      type: 'string',
      placeholder: 'interval',
      description: 'daily, weekly, a weekday, or hours like 6h',
    },
    at: {
      type: 'string',
      placeholder: 'HH:MM',
      description: 'Time of day for --every (default: 03:00)',
    },
    cron: {
      type: 'string',
      placeholder: 'expression',
      description: '5-field cron instead of --every',
    },
    timezone: {
      type: 'string',
      placeholder: 'zone',
      description: 'Time zone such as America/Toronto (default: this machine)',
    },
    keep: {
      type: 'string',
      placeholder: 'count',
      description: 'Backups of this schedule to keep; older ones are deleted',
    },
    'only-when-online': {
      type: 'boolean',
      description: 'Skip the run when the server is offline',
    },
  },
  scope: 'servers:write',
  aliases: ['new'],
  examples: [
    'bitqate servers schedules create api --do backup --every daily --at 03:00 --keep 3',
    'bitqate servers schedules create mc --do "command say Restarting in 5 minutes" --do "wait 5m" --do restart --every daily',
  ],
  async run(ctx) {
    const steps = parseSteps(ctx.flags.do ?? []);
    const body = {
      name: ctx.flags.name ?? 'Schedule',
      cron: cronFromFlags(ctx.flags),
      timezone:
        ctx.flags.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      only_when_online: ctx.flags['only-when-online'] === true,
      keep_last: ctx.flags.keep
        ? positiveInt(String(ctx.flags.keep), 'keep')
        : null,
      steps,
    };
    const { id, name } = await resolveServer(ctx);
    const resp = await ctx.api().post(['servers', id, 'schedules'], body);
    const schedule = resp?.schedule;
    return {
      data: schedule,
      render: done(
        `Scheduled on ${name}, next run ${relTime(
          new Date((schedule?.next_run_at ?? 0) * 1000).toISOString(),
        )}`,
      ),
    };
  },
});

for (const enabled of [true, false]) {
  const verb = enabled ? 'enable' : 'disable';
  register({
    path: ['servers', 'schedules', verb],
    summary: enabled ? 'Resume a paused schedule' : 'Pause a schedule',
    args: [SERVER_ARG, SCHEDULE_ARG],
    flags: {},
    scope: 'servers:write',
    examples: [`bitqate servers schedules ${verb} api Nightly`],
    async run(ctx) {
      const { id, target } = await resolveTarget(ctx);
      const s = await resolveSchedule(ctx, id, target);
      const resp = await ctx.api().put(['servers', id, 'schedules', s.id], {
        name: s.name,
        cron: s.cron,
        timezone: s.timezone,
        only_when_online: s.only_when_online,
        keep_last: s.keep_last,
        steps: s.steps,
        enabled,
      });
      return {
        data: resp?.schedule,
        render: done(`${enabled ? 'Resumed' : 'Paused'} ${sanitize(s.name)}`),
      };
    },
  });
}

register({
  path: ['servers', 'schedules', 'run'],
  summary: 'Run a schedule now',
  args: [SERVER_ARG, SCHEDULE_ARG],
  flags: {},
  scope: 'servers:power',
  examples: ['bitqate servers schedules run api Nightly'],
  async run(ctx) {
    const { id, target } = await resolveTarget(ctx);
    const s = await resolveSchedule(ctx, id, target);
    const resp = await ctx
      .api()
      .post(['servers', id, 'schedules', s.id, 'run']);
    return {
      data: resp?.schedule,
      render: done(`Started ${sanitize(s.name)}`),
    };
  },
});

register({
  path: ['servers', 'schedules', 'delete'],
  summary: 'Delete a schedule and keep its backups',
  args: [SERVER_ARG, SCHEDULE_ARG],
  flags: {},
  scope: 'servers:write',
  destructive: true,
  confirmInside: true,
  examples: ['bitqate servers schedules delete api Nightly --yes'],
  async run(ctx) {
    const { id, target } = await resolveTarget(ctx);
    const s = await resolveSchedule(ctx, id, target);
    await confirmDestroy(ctx, `schedule ${sanitize(s.name)}`);
    await ctx.api().delete(['servers', id, 'schedules', s.id]);
    return {
      data: { id: s.id, deleted: true },
      render: done(`Deleted ${sanitize(s.name)}`),
    };
  },
});

for (const locked of [true, false]) {
  const verb = locked ? 'keep' : 'release';
  register({
    path: ['servers', 'backups', verb],
    summary: locked
      ? 'Keep a backup so schedules never replace it'
      : 'Let schedules replace a kept backup again',
    args: [
      SERVER_ARG,
      { name: 'backupId', required: true, description: 'Backup ID' },
    ],
    flags: {},
    scope: 'servers:write',
    examples: [`bitqate servers backups ${verb} api bak_1`],
    async run(ctx) {
      const { id, target } = await resolveTarget(ctx);
      const resp = await ctx
        .api()
        .patch(['servers', id, 'backups', target], { locked });
      return {
        data: resp?.backup,
        render: done(locked ? 'Backup kept' : 'Backup released'),
      };
    },
  });
}

register({
  path: ['servers', 'command'],
  summary: 'Send a command to the console of a running server',
  args: [
    SERVER_ARG,
    { name: 'command', required: true, description: 'Command to send' },
  ],
  flags: {},
  scope: 'servers:power',
  examples: ['bitqate servers command mc "say Hello"'],
  async run(ctx) {
    const { id, name, target } = await resolveTarget(ctx);
    await ctx.api().post(['servers', id, 'command'], { command: target });
    return { data: { id, sent: true }, render: done(`Sent to ${name}`) };
  },
});
