import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, usageError } from '../core/errors';
import { ensureDockerfile } from '../core/dockerfile';
import { detectPlatformConfig, platformSummary } from '../core/platform-config';
import { runCompose, findComposeFile, readComposeLink } from './compose';
import { runStack } from './stack';
import { findStackConfig } from '../core/stack-config';
import { isRenderable, sanitize, type Renderable } from '../core/output';
import { resolveResource } from '../core/resolve';
import {
  findCommand,
  register,
  type CommandResult,
  type RunContext,
} from '../registry';
import { confirm, select } from '../ui/prompts';
import { task } from '../ui/spinner';
import { pickSource, type PickedSource } from '../wizards/server';
import { resolveDeployDockerfile } from './servers';

const LINK_FILE = '.bitqate.json';

interface Link {
  id: string;
  name: string;
}

function readLink(dir: string): Link | null {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, LINK_FILE), 'utf8'));
    const s = raw?.server;
    if (s && typeof s.id === 'string' && /^[0-9a-f-]{36}$/i.test(s.id))
      return { id: s.id, name: typeof s.name === 'string' ? s.name : s.id };
  } catch {}
  return null;
}

function writeLink(dir: string, link: Link): boolean {
  try {
    writeFileSync(
      path.join(dir, LINK_FILE),
      `${JSON.stringify({ server: { id: link.id, name: link.name } }, null, 2)}\n`,
    );
    return true;
  } catch {
    return false;
  }
}

function bareHost(host: string): string {
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0];
}

async function liveAddress(
  ctx: RunContext,
  id: string,
): Promise<string | null> {
  try {
    const resp = await ctx.api().get(['servers', id]);
    const a = resp?.server?.address;
    if (a?.host && a?.port) return `${bareHost(String(a.host))}:${a.port}`;
  } catch {}
  return null;
}

function withExtras(
  result: CommandResult,
  extra: (ui: RunContext['io']) => string[],
  data: Record<string, unknown>,
): CommandResult {
  return {
    data: { ...(result.data ?? {}), ...data },
    render: (_d, ui) => {
      const base = result.render ? result.render(result.data, ui) : null;
      const lines =
        base && isRenderable(base) && 'lines' in base ? [...base.lines] : [];
      return { lines: [...lines, ...extra(ui)] } satisfies Renderable;
    },
  };
}

async function chooseTarget(
  ctx: RunContext,
): Promise<{ id: string; name: string } | null> {
  const resp = await task('Loading your servers', ctx.io.theme, () =>
    ctx.api().get(['servers']),
  );
  const servers: any[] = (resp?.servers ?? []).filter(
    (s: any) => s.kind === 'git',
  );
  if (!servers.length) return null;
  const picked = await select<string>(
    {
      message: 'Deploy to',
      options: [
        { label: 'A new server', value: '', hint: 'set it up now' },
        ...servers.map((s) => ({
          label: s.name ?? s.id,
          value: s.id,
          hint: [s.region?.name, s.status].filter(Boolean).join(' · '),
        })),
      ],
    },
    ctx.io.theme,
  );
  if (!picked) return null;
  const s = servers.find((x) => x.id === picked);
  return { id: picked, name: s?.name ?? picked };
}

register({
  path: ['deploy'],
  summary: 'Deploy your code, an app, a database or a game server',
  description:
    'Run it in your project folder. The first time it asks where to deploy and remembers the answer in .bitqate.json, so next time it just ships your latest code and streams the build. A bitqate.toml in the folder deploys every service it defines together. A token for a stack (bitqate.toml or --compose) also needs the projects:write scope.',
  args: [
    {
      name: 'path',
      required: false,
      freeText: true,
      description: 'Folder to deploy (default: the current folder)',
    },
  ],
  flags: {
    server: {
      type: 'string',
      placeholder: 'name',
      description: 'Deploy to this existing server',
    },
    new: { type: 'boolean', description: 'Always create a new server' },
    image: {
      type: 'string',
      placeholder: 'image',
      description: 'Deploy a Docker image instead of local code',
    },
    database: {
      type: 'string',
      placeholder: 'engine',
      description: 'Deploy a database: postgres, mysql, mongo or redis',
    },
    game: {
      type: 'string',
      placeholder: 'name',
      description: 'Deploy a game server from the catalog',
    },
    name: {
      type: 'string',
      placeholder: 'name',
      description: 'Name for a new server',
    },
    region: {
      type: 'string',
      placeholder: 'region',
      description: 'Region for a new server',
    },
    'memory-mb': {
      type: 'string',
      placeholder: 'mb',
      description: 'Memory in MB for a new server',
    },
    cpus: {
      type: 'string',
      placeholder: 'n',
      description: 'CPU cores for a new server',
    },
    'disk-gb': {
      type: 'string',
      placeholder: 'gb',
      description: 'Disk in GB for a new server',
    },
    env: {
      type: 'string',
      placeholder: 'KEY=VALUE',
      multiple: true,
      description: 'Environment variable for a new server',
    },
    'env-file': {
      type: 'string',
      placeholder: 'path',
      multiple: true,
      description: 'Read env vars from a dotenv file (repeatable)',
    },
    'no-platform-config': {
      type: 'boolean',
      description:
        'Ignore fly.toml, render.yaml, railway.json, Procfile settings',
    },
    compose: {
      type: 'boolean',
      description: 'Deploy a Compose file as a project',
    },
    'compose-file': {
      type: 'string',
      placeholder: 'file',
      description: 'Compose file to use with --compose',
    },
    'dry-run': {
      type: 'boolean',
      description:
        'Print the compose or bitqate.toml plan without creating anything',
    },
    input: {
      type: 'string',
      placeholder: 'key=value',
      multiple: true,
      description: 'Value for a bitqate.toml input (repeatable)',
    },
    workspace: {
      type: 'string',
      placeholder: 'workspace',
      description: 'Workspace to bill a new server to',
    },
    dockerfile: {
      type: 'string',
      placeholder: 'path',
      description: 'Dockerfile inside the folder (default: Dockerfile)',
    },
    'write-dockerfile': {
      type: 'boolean',
      description:
        'Without a Dockerfile, save the generated one to the folder instead of only using it for this deploy',
    },
    message: {
      type: 'string',
      short: 'm',
      placeholder: 'text',
      description: 'Deployment message',
    },
    'no-follow': {
      type: 'boolean',
      description: "Don't stream the build logs",
    },
    'wait-timeout': {
      type: 'string',
      placeholder: 'seconds',
      description: 'Seconds before giving up',
    },
  },
  scope: 'servers:write',
  charges: true,
  interactive: true,
  examples: [
    'bitqate deploy',
    'bitqate deploy ./api --server api',
    'bitqate deploy --database postgres',
    'bitqate deploy --image nginx:stable-alpine --name web',
    'bitqate deploy --game paper',
    'bitqate deploy --input admin_email=me@example.com',
  ],
  async run(ctx) {
    const create = findCommand(['servers', 'create'])!;
    const upload = findCommand(['servers', 'deploy'])!;
    const tty = ctx.io.interactive && !ctx.io.json;
    const follow = !ctx.flags['no-follow'];
    const picked = [ctx.flags.image, ctx.flags.database, ctx.flags.game].filter(
      Boolean,
    );
    if (picked.length > 1)
      throw usageError('Pass only one of --image, --database or --game');
    if (picked.length && ctx.args[0])
      throw usageError(
        'A folder cannot be combined with --image, --database or --game',
      );

    if (picked.length)
      return create.run({
        ...ctx,
        args: [],
        flags: { ...ctx.flags, wait: true },
      });

    let dir: string | undefined = ctx.args[0];
    let link = readLink(dir ?? '.');
    let source: PickedSource | undefined;

    const composeRequested = !!(ctx.flags.compose || ctx.flags['compose-file']);
    const useStack = (d: string) =>
      !link && !ctx.flags.server && !composeRequested && !!findStackConfig(d);

    if (
      dir === undefined &&
      !link &&
      !ctx.flags.server &&
      !ctx.flags.dockerfile &&
      tty &&
      !useStack('.')
    ) {
      source = await pickSource(ctx);
      if (source.dir === undefined)
        return create.run({
          ...ctx,
          args: [],
          flags: { ...ctx.flags, wait: true, __source: source },
        });
      dir = source.dir;
      link = readLink(dir);
    }
    dir ??= '.';

    let st;
    try {
      st = statSync(dir);
    } catch {
      throw usageError(`No such folder: ${dir}`);
    }
    if (!st.isDirectory()) throw usageError(`Not a folder: ${dir}`);

    if (useStack(dir)) return await runStack(ctx, dir);

    let composeFile: string | null = null;
    if (composeRequested) {
      composeFile = ctx.flags['compose-file']
        ? String(ctx.flags['compose-file'])
        : findComposeFile(dir);
      if (!composeFile)
        throw usageError('No compose file found in this folder');
    } else if (!link && tty && findComposeFile(dir)) {
      const sel = await select(
        {
          message: `Found ${findComposeFile(dir)} — how should I deploy it?`,
          options: [
            { label: 'Deploy all services as a project', value: 'project' },
            { label: 'Deploy this folder as one server', value: 'single' },
          ],
        },
        ctx.io.theme,
      );
      if (sel === 'project') composeFile = findComposeFile(dir);
    }
    if (composeFile) {
      return await runCompose(ctx, dir, composeFile);
    }

    let platform =
      ctx.flags['no-platform-config'] || link || ctx.flags.server
        ? null
        : detectPlatformConfig(dir);
    if (platform && tty && !ctx.io.yes) {
      process.stderr.write(
        `${(platformSummary(platform) as string[]).map(sanitize).join('\n')}\n`,
      );
      const use = await confirm(
        {
          message: 'Use these settings?',
          label: 'Use settings',
          default: true,
        },
        ctx.io.theme,
      );
      if (!use) platform = null;
    } else if (platform) {
      process.stderr.write(
        `${ctx.io.theme.paint('muted', `Using settings from ${platform.source} (${sanitize(platformSummary(platform, true) as string)})`)}\n`,
      );
    }
    if (platform?.dockerfilePath && !ctx.flags.dockerfile)
      ctx = {
        ...ctx,
        flags: {
          ...ctx.flags,
          dockerfile: path.join(dir, platform.dockerfilePath),
        },
      };

    const dockerfileRel = resolveDeployDockerfile(ctx, dir);
    if (platform?.startCommand && existsSync(path.resolve(dir, dockerfileRel)))
      process.stderr.write(
        `${ctx.io.theme.paint('muted', `The existing Dockerfile's CMD is used, not the start command from ${platform.source}.`)}\n`,
      );
    await ensureDockerfile(ctx, dir, dockerfileRel, platform?.startCommand);

    let target: { id: string; name: string } | null = null;
    if (ctx.flags.server) {
      target = await resolveResource(
        ctx,
        'servers',
        String(ctx.flags.server),
        ctx.io.theme,
      );
    } else if (link && !ctx.flags.new) {
      try {
        const resp = await ctx.api().get(['servers', link.id]);
        target = { id: link.id, name: resp?.server?.name ?? link.name };
        if (tty)
          process.stderr.write(
            `${ctx.io.theme.paint('muted', `Deploying ${sanitize(dir === '.' ? 'this folder' : dir)} to ${sanitize(target.name)} (from ${LINK_FILE})`)}\n`,
          );
      } catch (err) {
        if (!(err instanceof CliError && err.code === 'not_found')) throw err;
        if (tty)
          process.stderr.write(
            `${ctx.io.theme.paint('warning', ctx.io.theme.glyph('bang'))} The server in ${LINK_FILE} no longer exists. Pick another.\n`,
          );
      }
    }
    if (!target && !ctx.flags.new && tty) target = await chooseTarget(ctx);

    if (!target) {
      if (!tty && !(ctx.flags.region && ctx.flags.name))
        throw new CliError('usage', 'Nothing to deploy to yet.', {
          hint: `Pass --server <name>, or --new --name <name> --region <region> --memory-mb <mb> --cpus <n> --disk-gb <gb>`,
        });
      const result = await create.run({
        ...ctx,
        args: [],
        flags: {
          ...ctx.flags,
          dir,
          wait: follow,
          __platform: platform,
          __source: source ?? (await pickSource({ ...ctx, flags: { dir } })),
        },
      });
      const id = String(result.data?.id ?? '');
      const name = String(result.data?.name ?? id);
      if (platform?.healthCheck && id) {
        try {
          await ctx.api().put(['servers', id, 'health-check'], {
            healthCheck: { type: 'http', path: platform.healthCheck.path },
          });
        } catch (e) {
          process.stderr.write(
            `${ctx.io.theme.paint('warning', ctx.io.theme.glyph('bang'))} Could not set the health check: ${sanitize(e instanceof Error ? e.message : 'request failed')}\n`,
          );
        }
      }
      const manualEnv = platform?.needsManualEnv ?? [];
      const saved = id ? writeLink(dir, { id, name }) : false;
      const address = id && follow ? await liveAddress(ctx, id) : null;
      return withExtras(
        result,
        (ui) => [
          ...(address
            ? [`  ${ui.theme.paint('muted', 'Address')}  ${address}`]
            : []),
          ...(saved
            ? [
                ui.theme.paint(
                  'muted',
                  `  Linked this directory. bitqate deploy, logs and env now use it.`,
                ),
              ]
            : []),
          ...(manualEnv.length
            ? [
                `  ${ui.theme.paint('warning', 'Set these variables')}  ${manualEnv.map(sanitize).join(', ')}`,
                ui.theme.paint(
                  'muted',
                  `  In the dashboard, or with: bitqate env set ${sanitize(manualEnv[0])}=... --restart`,
                ),
              ]
            : []),
        ],
        { address, linked: saved, needsManualEnv: manualEnv },
      );
    }

    const result = await upload.run({
      ...ctx,
      args: [target.id],
      flags: { ...ctx.flags, dir, follow },
    });
    const saved =
      !link || link.id !== target.id ? writeLink(dir, target) : false;
    const address = follow ? await liveAddress(ctx, target.id) : null;
    return withExtras(
      result,
      (ui) => [
        ...(address
          ? [`  ${ui.theme.paint('muted', 'Address')}  ${address}`]
          : []),
        ...(saved
          ? [
              ui.theme.paint(
                'muted',
                `  Linked this directory. bitqate deploy, logs and env now use it.`,
              ),
            ]
          : []),
        ...(follow
          ? []
          : [
              ui.theme.paint(
                'muted',
                `  Watch the build with: ${
                  (saved || link) && path.resolve(dir) === process.cwd()
                    ? 'bitqate logs -f'
                    : `bitqate logs ${/\s/.test(target!.name) ? `"${target!.name}"` : target!.name} -f`
                }`,
              ),
            ]),
      ],
      { address, linked: saved || !!link },
    );
  },
});
