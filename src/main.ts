import {
  destructiveGate,
  bindArgs,
  checkPathArgs,
  parseCommandLine,
  splitGlobalFlags,
  suggest,
} from './core/args';
import { ApiClient, DryRunRequest } from './core/client';
import { loadConfig, resolveAuth } from './core/config';
import { CliError, usageError } from './core/errors';
import {
  finishUpdateCheck,
  startUpdateCheck,
  updateCheckDisabled,
} from './core/update-check';
import {
  errorHint,
  isRenderable,
  printError,
  printJson,
  printQuiet,
  printRenderable,
} from './core/output';
import { encodePathSegment, isApiTokenFormat } from './core/validate';
import {
  canonicalize,
  commands,
  expandShortcut,
  findGroup,
  groupDefault,
  groups,
  matchPath,
  subcommandsOf,
} from './registry';
import { commandHelp, groupHelp, rootHelp, rootOverview } from './ui/help';
import { isInteractive } from './ui/spinner';
import { money } from './ui/format';
import { terminalWidth, truncate } from './ui/layout';
import { detectLevel, makeTheme, useUnicode } from './ui/theme';
import pkg from '../package.json';
import { engageInputGuard, releaseInputGuard } from './ui/input-guard';
import { besideMark, compactHeader, markFits, titleLine } from './ui/logo';
import { interactiveLogin } from './commands/auth';

import './commands/auth';
import './commands/account';
import './commands/vms';
import './commands/servers';
import './commands/schedules';
import './commands/runtime';
import './commands/prices';
import './commands/meta';
import './commands/tools';
import './commands/deploy';
import './commands/network';
import './commands/context';

function commandNames(): string[] {
  return commands.map((c) => c.path.join(' '));
}

function suggestCommand(words: string[]): string | null {
  const guess = suggest(words.join(' '), commandNames());
  if (guess) return guess;
  const canonical = canonicalize(words);
  for (let n = canonical.length; n >= 2; n--) {
    const near = suggest(
      canonical.slice(0, n).join(' '),
      subcommandsOf(canonical.slice(0, 1))
        .filter((c) => c.path.length === n)
        .map((c) => c.path.join(' ')),
    );
    if (near) return near;
  }
  return null;
}

const CONFIRM_HINT = 'pass --yes to confirm';

async function confirmDestructive(
  id: string,
  io: { json: boolean; yes: boolean; interactive: boolean },
): Promise<void> {
  const gate = destructiveGate({
    json: io.json,
    yes: io.yes,
    tty: io.interactive,
  });
  if (gate === 'proceed') return;
  if (gate === 'require-yes')
    throw new CliError('usage', 'This action is destructive.', {
      hint: CONFIRM_HINT,
    });
  const { text } = await import('./ui/prompts');
  const typed = await text(
    { message: `Type '${id}' to confirm` },
    makeTheme(detectLevel(process.stderr), useUnicode()),
  );
  if (typed !== id) throw usageError('Confirmation did not match; aborted.');
}

async function rootScreen(io: {
  interactive: boolean;
  json: boolean;
  help: boolean;
}): Promise<number> {
  const theme = makeTheme(detectLevel(process.stdout), useUnicode());
  const width = terminalWidth();
  const tagline = 'Deployments you can trust.';
  const version = `v${pkg.version}`;
  const tty = !!process.stdout.isTTY;

  if (io.help || !tty || !markFits(width)) {
    process.stdout.write(
      `${compactHeader(theme, { tagline, version, width })}\n\n`,
    );
    if (io.help) {
      process.stdout.write(`${rootHelp(theme)}\n`);
      return 0;
    }
  }

  const { token } = resolveAuth(loadConfig(), {});
  const apiToken = token && isApiTokenFormat(token) ? token : null;
  const info: string[] = [];
  if (tty) {
    if (!apiToken) {
      info.push(
        `${theme.paint('warning', theme.glyph('dot'))} Not logged in`,
        `${theme.paint('muted', 'Run')} ${theme.paint('brand', 'bitqate login')} ${theme.paint('muted', 'to get started')}`,
      );
    } else {
      try {
        const client = new ApiClient({
          token: apiToken,
          timeoutMs: 3000,
          retry: false,
        });
        const [account, vms, servers] = await Promise.all(
          ['account', 'vms', 'servers'].map((path) =>
            client.get([path]).catch(() => null),
          ),
        );
        const row = (label: string, value: string) =>
          `${theme.paint('muted', label.padEnd(9))}${value}`;
        if (account?.account) {
          const a = account.account;
          if (a.username)
            info.push(row('User', theme.paint('strong', a.username)));
          if (a.email) info.push(row('Email', a.email));
          info.push(
            row('Balance', theme.paint('strong', money(a.balance ?? 0))),
          );
        }
        const stateLine = (
          label: string,
          items: any[] | null,
          word: string,
        ) => {
          if (!items) return;
          const active = items.filter((x) =>
            ['running', 'online', 'active'].includes(x.status),
          ).length;
          const tone = active ? 'success' : 'muted';
          const total = items.length
            ? theme.paint('muted', ` of ${items.length}`)
            : '';
          info.push(
            row(
              label,
              `${theme.paint(tone, theme.glyph('dot'))} ${active}${total} ${word}`,
            ),
          );
        };
        stateLine('VMs', vms?.vms ?? null, 'running');
        stateLine('Servers', servers?.servers ?? null, 'online');
      } catch {}
    }
  }

  if (tty && markFits(width)) {
    const head = [
      titleLine(theme, { name: 'bitqate', version }),
      theme.paint('muted', tagline),
    ];
    const body = info.length ? [...head, '', ...info] : head;
    process.stdout.write(`\n${besideMark(theme, body, width)}\n\n`);
  } else if (info.length) {
    process.stdout.write(
      `${info.map((l) => truncate(`  ${l}`, width)).join('\n')}\n\n`,
    );
  }
  process.stdout.write(`${rootOverview(theme, !!apiToken)}\n`);
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const split = splitGlobalFlags(argv);
  const { flagArgv } = split;
  const restArgv = expandShortcut(split.restArgv);
  const theme = makeTheme(
    flagArgv.includes('--no-color') ? 0 : detectLevel(process.stderr),
    useUnicode(),
  );

  const leading: string[] = [];
  let i = 0;
  for (; i < restArgv.length; i++) {
    if (restArgv[i].startsWith('-')) break;
    leading.push(restArgv[i]);
  }

  const ioFlags = {
    json: flagArgv.includes('--json') || process.env.BITQATE_OUTPUT === 'json',
    interactive: isInteractive(),
  };

  if (!leading.length) {
    if (
      restArgv.includes('version') ||
      restArgv.includes('--version') ||
      restArgv.includes('-v')
    ) {
      process.stdout.write(`bitqate ${pkg.version}\n`);
      return 0;
    }
    const stray = restArgv.find((t) => t.startsWith('-'));
    if (stray) throw usageError(`Unknown flag '${stray.split('=')[0]}'`);
    return rootScreen({
      ...ioFlags,
      help: flagArgv.includes('-h') || flagArgv.includes('--help'),
    });
  }

  const wantsHelp = flagArgv.includes('-h') || flagArgv.includes('--help');
  const matched = matchPath(leading);
  const fallback =
    matched.command || wantsHelp ? undefined : groupDefault(leading);
  const command = matched.command ?? fallback;
  const consumed = fallback ? leading.length : matched.consumed;
  if (!command) {
    if (
      subcommandsOf(canonicalize(leading)).length ||
      (wantsHelp && findGroup(leading))
    ) {
      process.stdout.write(`${groupHelp(leading, theme)}\n`);
      return 0;
    }
    const guess = suggestCommand(leading);
    throw usageError(
      `Unknown command '${leading.join(' ')}'` +
        (guess ? `. Did you mean 'bitqate ${guess}'?` : ''),
    );
  }

  const tail = restArgv.slice(consumed);
  const dash = tail.indexOf('--');
  const { flags, positionals } = parseCommandLine(
    command,
    dash >= 0
      ? [...tail.slice(0, dash), ...flagArgv, ...tail.slice(dash)]
      : tail.concat(flagArgv),
  );

  if (flags.help) {
    process.stdout.write(`${commandHelp(command, theme)}\n`);
    return 0;
  }

  const args = bindArgs(command, positionals);
  if (command.scope !== null) checkPathArgs(command, args);

  const config = loadConfig();
  let auth = resolveAuth(config, { profile: flags.profile });

  const io = {
    json: ioFlags.json,
    quiet: !!flags.quiet,
    yes: !!flags.yes,
    interactive: ioFlags.interactive,
    theme,
    verbose: !!flags.verbose,
  };

  let built: ApiClient | undefined;
  if (io.interactive && !io.json && !flags['token-stdin']) engageInputGuard();

  const canPromptLogin =
    io.interactive && !io.json && !io.quiet && !flags['dry-run'];

  const offerLogin = async (reason: string): Promise<boolean> => {
    if (!canPromptLogin || auth.source === 'env') return false;
    const { confirm } = await import('./ui/prompts');
    process.stderr.write(
      `${theme.paint('warning', theme.glyph('bang'))} ${reason}\n`,
    );
    const go = await confirm(
      {
        message: 'Log in now through your browser?',
        label: 'Log in',
        default: true,
      },
      theme,
    );
    if (!go) return false;
    await interactiveLogin(auth.profile, theme);
    process.stderr.write(
      `${theme.paint('success', theme.glyph('check'))} Logged in\n\n`,
    );
    auth = resolveAuth(loadConfig(), { profile: flags.profile });
    built = undefined;
    return true;
  };

  if (command.scope !== null && !auth.token) {
    await offerLogin("You're not logged in.");
  }

  const api = (): ApiClient => {
    if (!built) {
      if (!auth.token)
        throw new CliError('unauthenticated', "You're not logged in.", {
          hint: 'Run bitqate login (or set BITQATE_TOKEN in CI)',
        });
      if (!isApiTokenFormat(auth.token))
        throw new CliError('unauthenticated', 'The stored login is invalid.', {
          hint: 'Run bitqate login',
        });
      built = new ApiClient({
        token: auth.token,
        verbose: io.verbose,
        dryRun: !!flags['dry-run'],
      });
    }
    return built;
  };

  if (command.destructive && !command.confirmInside && !flags['dry-run']) {
    await confirmDestructive(args[0], io);
  }

  try {
    const runOnce = () =>
      command.run({
        api,
        config,
        auth,
        args,
        flags,
        io,
      });
    let result;
    try {
      result = await runOnce();
    } catch (err) {
      if (
        err instanceof CliError &&
        err.code === 'unauthenticated' &&
        auth.source === 'profile' &&
        (await offerLogin('Your login has expired or was revoked.'))
      )
        result = await runOnce();
      else throw err;
    }
    if (io.json) {
      const data =
        result.data &&
        typeof result.data === 'object' &&
        !Array.isArray(result.data)
          ? Object.fromEntries(
              Object.entries(result.data).filter(([k]) => k !== 'success'),
            )
          : result.data;
      printJson(data);
    } else if (io.quiet) {
      printQuiet(result.data);
    } else if (result.render) {
      const rendered = result.render(result.data, io);
      if (isRenderable(rendered))
        printRenderable(rendered, { ...io, tty: !!process.stdout.isTTY });
    } else {
      printJson(result.data);
    }
    return result.exitCode ?? 0;
  } catch (err) {
    if (err instanceof DryRunRequest) {
      if (ioFlags.interactive) process.stderr.write('\n');
      const lines = [`${err.method} ${err.url}`];
      if (err.body !== null && err.body !== undefined)
        lines.push(JSON.stringify(err.body, null, 2));
      process.stdout.write(`${lines.join('\n')}\n`);
      return 0;
    }
    throw err;
  }
}

export function wantsJson(argv: string[]): boolean {
  return argv.includes('--json') || process.env.BITQATE_OUTPUT === 'json';
}

export async function run(argv: string[]): Promise<number> {
  const json = wantsJson(argv);
  const quiet = argv.includes('-q') || argv.includes('--quiet');
  const skipCheck = updateCheckDisabled({
    env: process.env,
    stderrTty: !!process.stderr.isTTY,
    json,
    quiet,
    commandPath: argv.filter((a) => !a.startsWith('-')),
  });
  const pending = skipCheck ? null : startUpdateCheck();
  const always = argv.every((a) => a.startsWith('-'));
  try {
    const code = await main(argv);
    return code;
  } catch (err) {
    releaseInputGuard();
    const theme = makeTheme(
      argv.includes('--no-color') ? 0 : detectLevel(process.stderr),
      useUnicode(),
    );
    if (err instanceof CliError) {
      printError(err, json, theme);
      return err.exitCode;
    }
    printError(
      new CliError('server', err instanceof Error ? err.message : String(err)),
      json,
      theme,
    );
    return 1;
  } finally {
    releaseInputGuard();
    if (!skipCheck)
      await finishUpdateCheck({
        pending,
        current: pkg.version,
        always,
        theme: makeTheme(
          argv.includes('--no-color') ? 0 : detectLevel(process.stderr),
          useUnicode(),
        ),
      }).catch(() => {});
  }
}
