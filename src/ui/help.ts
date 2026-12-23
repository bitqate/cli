import {
  commandAliases,
  groups,
  subcommandsOf,
  type Command,
} from '../registry';
import {
  definitionBlocks,
  definitions,
  displayWidth,
  layoutWidth,
  wrapText,
} from './layout';
import type { Theme } from './theme';

const DOCS = 'https://bitqate.com/docs';
const PORTAL = 'https://portal.bitqate.com';

const ROOT_SECTIONS: [string, [string, string][]][] = [
  [
    'Get started',
    [
      ['login', 'Log in through your browser'],
      ['deploy, up', 'Deploy your code, an app, a database or a game server'],
      ['link', 'Link this directory to a server'],
    ],
  ],
  [
    'Linked server',
    [
      ['status', 'Show the linked server, or everything you run'],
      ['logs', 'Print or follow its output'],
      ['env', 'List, set and remove environment variables'],
      ['restart', 'Restart it'],
      ['open', 'Open it in the dashboard'],
      ['unlink', 'Remove the directory link'],
    ],
  ],
  [
    'Resources',
    [
      ['ls', 'List your servers and VMs'],
      ['servers', 'Deploy containers, game servers and apps'],
      ['vms', 'Create and manage virtual private servers'],
      ['ssh', 'Connect to a VM over SSH'],
    ],
  ],
  [
    'Account',
    [
      ['account', 'Your account and balance'],
      ['workspaces', 'Workspaces you belong to'],
      ['transactions', 'Billing history'],
      ['prices', 'Resource prices'],
    ],
  ],
  [
    'Setup',
    [
      ['auth', 'Profiles, tokens and logout'],
      ['completion', 'Shell completion'],
    ],
  ],
  [
    'Tools',
    [
      ['schema', 'Machine-readable command list for agents'],
      ['version', 'Print the CLI version'],
      ['help', 'Show help'],
    ],
  ],
];

const GLOBAL_FLAGS_LIST: [string, string][] = [
  ['--json', 'Machine-readable JSON'],
  ['--yes, -y', 'Skip confirmations'],
  ['--quiet, -q', 'Print only resource IDs'],
  ['--profile <name>', 'Config profile to use'],
  ['--dry-run', 'Print the request without sending it'],
  ['--verbose', 'Log requests to stderr'],
  ['--no-color', 'Disable colored output'],
  ['--help, -h', 'Show help'],
  ['--version, -v', 'Print the CLI version'],
];

function heading(theme: Theme, s: string): string {
  return theme.paint('strong', theme.paint('brand', s));
}

function runLine(
  theme: Theme,
  cmd: string,
  rest: string,
  width: number,
): string[] {
  const run = `${theme.paint('muted', 'Run')} ${theme.paint('brand', cmd)}`;
  const after = theme.paint('muted', rest);
  return displayWidth(`${run} ${after}`) <= width
    ? [`${run} ${after}`]
    : [run, after];
}

function listBlocks(
  theme: Theme,
  items: [string, string][],
  width: number,
): string[][] {
  return definitionBlocks(
    items.map(([n, d]) => ({ term: theme.paint('strong', n), text: d })),
    { width, paint: (s) => theme.paint('muted', s) },
  );
}

function tagsColumn(cmd: Command): string {
  const out: string[] = [];
  if (cmd.charges) out.push('charges balance');
  if (cmd.destructive) out.push('destructive');
  return out.join(' ');
}

export function rootHelp(theme: Theme, width = layoutWidth()): string {
  const lines: string[] = [];
  const blocks = listBlocks(
    theme,
    ROOT_SECTIONS.flatMap(([, items]) => items),
    width,
  );
  for (const [section, items] of ROOT_SECTIONS) {
    lines.push(heading(theme, section));
    lines.push(...blocks.splice(0, items.length).flat(), '');
  }
  lines.push(
    heading(theme, 'Flags'),
    ...listBlocks(theme, GLOBAL_FLAGS_LIST, width).flat(),
    '',
  );
  lines.push(heading(theme, 'Examples'));
  for (const e of [
    'bitqate deploy',
    'bitqate logs -f',
    'bitqate env set API_KEY=secret --restart',
    'bitqate deploy --database postgres',
    'bitqate ssh dizzy-puma',
  ])
    lines.push(`  ${theme.paint('muted', '$')} ${e}`);
  lines.push(
    '',
    ...runLine(theme, 'bitqate <command> --help', 'for details.', width),
    `${theme.paint('muted', 'Docs')} ${theme.paint('brand', DOCS)}`,
  );
  return lines.join('\n');
}

const OVERVIEW: [string, string][] = [
  ['deploy', 'Deploy your code, an app, a database or a game server'],
  ['status', 'Show the linked server, or everything you run'],
  ['logs -f', 'Follow the linked server’s output'],
  ['env', 'Environment variables of the linked server'],
  ['ls', 'List your servers and VMs'],
];

export function rootOverview(
  theme: Theme,
  loggedIn: boolean,
  width = layoutWidth(),
): string {
  const items: [string, string][] = loggedIn
    ? OVERVIEW
    : [['login', 'Log in through your browser'], ...OVERVIEW];
  const w = Math.max(...items.map(([n]) => n.length));
  const pointer = theme.paint('brand', theme.glyph('pointer'));
  const lines = [
    heading(theme, loggedIn ? 'Commands' : 'Get started'),
    ...definitions(
      items.map(([n, d]) => ({
        term: `${pointer} ${theme.paint('strong', n.padEnd(w))}`,
        text: d,
      })),
      { width: width - 2, paint: (s) => theme.paint('muted', s) },
    ),
    '',
    ...runLine(theme, 'bitqate -h', 'for all commands and flags.', width - 2),
    `${theme.paint('muted', 'Docs')} ${theme.paint('brand', DOCS)}`,
  ];
  return lines.map((l) => (l ? `  ${l}` : l)).join('\n');
}

const GROUP_SECTIONS: Record<string, [string, string[]][]> = {
  vms: [
    [
      'Manage',
      [
        'list',
        'get',
        'create',
        'rename',
        'resize',
        'renew',
        'auto-renew',
        'clone',
        'reinstall',
        'delete',
      ],
    ],
    ['Power', ['start', 'stop', 'restart']],
    ['Connect', ['ssh', 'open']],
    [
      'Backups',
      ['backups list', 'backups create', 'backups restore', 'backups delete'],
    ],
    [
      'Snapshots',
      [
        'snapshots list',
        'snapshots create',
        'snapshots rollback',
        'snapshots delete',
      ],
    ],
    [
      'Network',
      [
        'network',
        'rdns',
        'dns',
        'ipv6 list',
        'ipv6 add',
        'ipv6 rdns',
        'ipv6 remove',
        'networking',
      ],
    ],
    ['Info', ['nodes', 'os', 'stats', 'wait']],
  ],
  'vms backups': [['Backups', ['list', 'create', 'restore', 'delete']]],
  'vms snapshots': [['Snapshots', ['list', 'create', 'rollback', 'delete']]],
  'vms ipv6': [['IPv6', ['list', 'add', 'rdns', 'remove']]],
  servers: [
    [
      'Manage',
      [
        'list',
        'get',
        'create',
        'rename',
        'resize',
        'renew',
        'auto-renew',
        'reinstall',
        'delete',
      ],
    ],
    ['Power', ['start', 'stop', 'restart']],
    ['Connect', ['logs', 'command', 'open']],
    [
      'Deploy',
      [
        'deploy',
        'deployments list',
        'deployments get',
        'deployments logs',
        'deployments redeploy',
        'deployments rollback',
      ],
    ],
    [
      'Config',
      [
        'startup',
        'ports',
        'app get',
        'app set',
        'health get',
        'health set',
        'health clear',
      ],
    ],
    [
      'Network',
      [
        'network get',
        'network enable',
        'network disable',
        'public-access get',
        'public-access enable',
        'public-access disable',
      ],
    ],
    ['Database', ['db import', 'db import-status']],
    [
      'Backups',
      [
        'backups list',
        'backups create',
        'backups restore',
        'backups delete',
        'backups keep',
        'backups release',
      ],
    ],
    [
      'Schedules',
      [
        'schedules list',
        'schedules create',
        'schedules enable',
        'schedules disable',
        'schedules run',
        'schedules delete',
      ],
    ],
    ['Info', ['regions', 'install-state', 'wait']],
  ],
  'servers deployments': [
    ['Deployments', ['list', 'get', 'logs', 'redeploy', 'rollback']],
  ],
  'servers backups': [
    ['Backups', ['list', 'create', 'restore', 'delete', 'keep', 'release']],
  ],
  'servers schedules': [
    ['Schedules', ['list', 'create', 'enable', 'disable', 'run', 'delete']],
  ],
  auth: [
    ['Profiles', ['login', 'logout', 'list', 'switch']],
    ['Info', ['status']],
  ],
  workspaces: [['Workspaces', ['list']]],
  env: [['Variables', ['list', 'set', 'unset', 'pull']]],
  transactions: [['Transactions', ['list']]],
};

export function groupHelp(
  path: string[],
  theme: Theme,
  width = layoutWidth(),
): string {
  const key = path.join(' ');
  const g = groups.find((g) => g.path.join(' ') === key);
  const subs = subcommandsOf(path);
  const sections = GROUP_SECTIONS[key] ?? [['Commands', subs.map(() => '')]];

  const lines: string[] = [];
  if (g?.summary) lines.push(...wrapText(g.summary, width), '');
  lines.push(heading(theme, 'Usage'));
  lines.push(
    `  bitqate ${key} ${theme.paint('muted', '<command> [flags]')}`,
    '',
  );
  const printed = new Set<string>();
  const sectionItems: [string, Command[]][] = [];
  const rest: Command[] = [];
  for (const [section, names] of sections) {
    const items: Command[] = [];
    for (const n of names) {
      for (const c of subs) {
        if (
          c.path.slice(path.length).join(' ') === n &&
          !printed.has(c.path.join(' '))
        ) {
          printed.add(c.path.join(' '));
          items.push(c);
        }
      }
    }
    if (items.length) sectionItems.push([section, items]);
  }
  for (const c of subs)
    if (!printed.has(c.path.join(' '))) {
      printed.add(c.path.join(' '));
      rest.push(c);
    }
  const all = sectionItems.flatMap(([, items]) => items).concat(rest);
  const blocks = definitionBlocks(
    all.map((c) => {
      const tag = tagsColumn(c);
      return {
        term: theme.paint('strong', c.path.slice(path.length).join(' ')),
        text: c.summary,
        tag: tag && theme.paint(c.destructive ? 'danger' : 'warning', tag),
      };
    }),
    { width, paint: (s) => theme.paint('muted', s) },
  );
  for (const [section, items] of sectionItems) {
    lines.push(heading(theme, section));
    for (const c of items) lines.push(...blocks[all.indexOf(c)]);
    lines.push('');
  }
  for (const c of rest) lines.push(...blocks[all.indexOf(c)]);
  if (lines[lines.length - 1] === '') lines.pop();
  lines.push(
    '',
    ...runLine(theme, `bitqate ${key} <command> --help`, 'for details.', width),
  );
  return lines.join('\n');
}

export function commandUsage(cmd: Command): string {
  const parts = ['bitqate', ...cmd.path];
  for (const arg of cmd.args) {
    const name = arg.variadic ? `${arg.name}...` : arg.name;
    parts.push(arg.required === false ? `[${name}]` : `<${name}>`);
  }
  if (Object.keys(cmd.flags).length) parts.push('[flags]');
  return parts.join(' ');
}

export function commandHelp(
  cmd: Command,
  theme: Theme,
  width = layoutWidth(),
): string {
  const lines: string[] = [...wrapText(cmd.summary, width), ''];
  if (cmd.description) lines.push(...wrapText(cmd.description, width), '');
  const usage = commandUsage(cmd);
  const head = ['bitqate', ...cmd.path].join(' ');
  lines.push(
    heading(theme, 'Usage'),
    `  ${head}${theme.paint('muted', usage.slice(head.length))}`,
  );
  if (cmd.interactive)
    lines.push(
      '',
      ...wrapText(
        'Runs interactively when flags are omitted on a terminal.',
        width - 2,
      ).map((l) => `  ${theme.paint('muted', l)}`),
    );
  if (cmd.args.length) {
    lines.push('', heading(theme, 'Arguments'));
    lines.push(
      ...definitions(
        cmd.args.map((a) => ({ term: a.name, text: a.description ?? '' })),
        { width },
      ),
    );
  }
  const flags = Object.entries(cmd.flags);
  if (flags.length) {
    lines.push('', heading(theme, 'Flags'));
    const names = flags.map(([n, s]) =>
      n === '--'
        ? `-- <${s.placeholder ?? 'args'}>`
        : s.type === 'string'
          ? `--${n} <${s.placeholder ?? 'value'}>`
          : `--${n}`,
    );
    const items = flags.map(([n, s], i): [string, string] => {
      const bits = [s.description];
      if (s.required) bits.push('required');
      if (s.multiple && n !== '--') bits.push('repeatable');
      if (s.short) bits.push(`-${s.short}`);
      return [names[i], bits.join(' · ')];
    });
    lines.push(...listBlocks(theme, items, width).flat());
  }
  lines.push(
    '',
    heading(theme, 'Global flags'),
    ...listBlocks(theme, GLOBAL_FLAGS_LIST, width).flat(),
  );
  const alias = commandAliases(cmd);
  if (alias.length)
    lines.push(
      '',
      heading(theme, 'Aliases'),
      ...wrapText(alias.join(', '), width - 2).map((l) => `  ${l}`),
    );
  if (cmd.examples.length) {
    lines.push('', heading(theme, 'Examples'));
    for (const e of cmd.examples)
      lines.push(`  ${theme.paint('muted', '$')} ${e}`);
  }
  const footer: string[] = [];
  if (cmd.scope)
    footer.push(
      `Requires the ${cmd.scope === 'any' ? 'any valid token' : `${cmd.scope} scope`}`,
    );
  if (cmd.charges) footer.push('charges your balance');
  if (cmd.destructive) footer.push('destructive: asks for confirmation');
  if (footer.length)
    lines.push(
      '',
      ...wrapText(footer.join(' · '), width).map((l) =>
        theme.paint('muted', l),
      ),
    );
  return lines.join('\n');
}
