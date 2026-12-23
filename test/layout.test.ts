import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import '../src/main';
import { detailToLines } from '../src/core/output';
import { commands, groups } from '../src/registry';
import { commandHelp, groupHelp, rootHelp, rootOverview } from '../src/ui/help';
import {
  definitions,
  displayWidth,
  truncate,
  wrapText,
} from '../src/ui/layout';
import { confirm, select } from '../src/ui/prompts';
import { PLAN_COLUMNS, renderTable } from '../src/ui/table';
import { makeTheme } from '../src/ui/theme';

const plain = makeTheme(0, true);
const color = makeTheme(3, true);
const WIDTHS = [40, 60, 80, 120];

const tooWide = (text: string, width: number) =>
  text.split('\n').filter((l) => displayWidth(l) > width);

describe('measuring', () => {
  test('counts columns, not characters', () => {
    expect(displayWidth('\x1b[31mred\x1b[39m')).toBe(3);
    expect(displayWidth('日本')).toBe(4);
    expect(displayWidth('🚀 go')).toBe(5);
    expect(displayWidth('👨‍👩‍👧')).toBe(2);
    expect(displayWidth('é')).toBe(1);
    expect(displayWidth('✓ › ● …')).toBe(7);
  });

  test('truncating keeps color codes closed', () => {
    const out = truncate('\x1b[31mabcdef\x1b[39m!', 4);
    expect(out).toBe('\x1b[31mabc…\x1b[39m');
    expect(displayWidth(truncate('日本語', 4))).toBeLessThanOrEqual(4);
  });

  test('wrapping never breaks a word', () => {
    expect(wrapText('one two three', 7)).toEqual(['one two', 'three']);
    expect(wrapText('https://bitqate.com/docs', 8)).toEqual([
      'https://bitqate.com/docs',
    ]);
  });

  test('definitions stack when there is no room beside the term', () => {
    const items = [{ term: '--a-very-long-flag-name', text: 'what it does' }];
    expect(definitions(items, { width: 80 })).toHaveLength(1);
    expect(definitions(items, { width: 30 })).toEqual([
      '  --a-very-long-flag-name',
      '    what it does',
    ]);
  });
});

describe('help fits the terminal', () => {
  test.each(WIDTHS)('%i columns', (width) => {
    const copyable = (l: string) =>
      l.startsWith('  $ ') || l.startsWith('  bitqate ');
    const bad: string[] = [];
    const check = (out: string) =>
      bad.push(...tooWide(out, width).filter((l) => !copyable(l)));
    check(rootHelp(plain, width));
    check(rootOverview(plain, true, width));
    check(rootOverview(plain, false, width));
    for (const g of groups) check(groupHelp(g.path, plain, width));
    for (const c of commands) check(commandHelp(c, plain, width));
    expect(bad).toEqual([]);
  });
});

describe('tables fit the terminal', () => {
  const id = 'f1de2391-1c98-4b1c-9d0e-9f728a868116';
  const table = {
    columns: [
      { title: 'Name', truncate: true },
      { title: 'ID', priority: 1 },
      { title: 'Status', priority: 8 },
      { title: 'IPv4', priority: 6 },
    ],
    rows: [
      [
        'production-database-primary',
        id,
        '\x1b[32m●\x1b[39m running',
        '1.2.3.4',
      ],
      ['🚀 launch', id, 'stopped', '255.255.255.255'],
    ],
    footer: '2 VMs · 1 running',
  };

  test.each([20, 30, ...WIDTHS])('%i columns', (width) => {
    expect(
      tooWide(renderTable(table, color, { tty: true, width }), width),
    ).toEqual([]);
  });

  test('the ID goes before a name is cut', () => {
    const out = renderTable(table, plain, { tty: true, width: 60 });
    expect(out).toContain('production-database-primary');
    expect(out).not.toContain('f1de');
  });

  test('two columns still fit', () => {
    const two = {
      columns: [{ title: 'ID' }, { title: 'Name' }],
      rows: [[id, 'Debian 13 with a long description']],
    };
    expect(
      tooWide(renderTable(two, plain, { tty: true, width: 40 }), 40),
    ).toEqual([]);
  });

  test('the stack plan renders on a terminal', () => {
    const rows = [
      [
        'api',
        'app',
        'ghcr.io/acme/api:latest',
        '512MB',
        '0.5',
        '5GB',
        '$1.32/mo',
      ],
    ];
    for (const width of [40, 80]) {
      const out = renderTable({ columns: PLAN_COLUMNS, rows }, plain, {
        tty: true,
        width,
      });
      expect(out).toContain('$1.32/mo');
      expect(tooWide(out, width)).toEqual([]);
    }
  });
});

test('details wrap under their value', () => {
  const lines = detailToLines(
    { fields: [['Scopes', 'account:read, vms:read, vms:write']] },
    plain,
    true,
    34,
  );
  expect(lines).toEqual([
    '  Scopes  account:read, vms:read,',
    '          vms:write',
  ]);
});

describe('prompts follow the terminal', () => {
  const terminal = (columns: number, rows: number) => {
    const input = new PassThrough();
    const output = Object.assign(new PassThrough(), { columns, rows });
    let text = '';
    output.on('data', (c) => {
      text += c.toString();
    });
    return {
      io: { input, output },
      take: () => {
        const got = text;
        text = '';
        return got;
      },
    };
  };
  const options = Array.from({ length: 12 }, (_, i) => ({
    label: `option ${i}`,
    value: i,
    hint: 'a hint that is far too long for a narrow terminal window',
  }));

  test('options are cut to the width and the list to the height', async () => {
    const { io, take } = terminal(40, 8);
    const picked = select({ message: 'Pick', options, io }, plain);
    const first = take();
    expect(first.match(/option \d/g)).toHaveLength(5);
    expect(tooWide(first, 40)).toEqual([]);
    io.output.columns = 30;
    io.output.emit('resize');
    const redrawn = take();
    expect(redrawn).toStartWith('\x1b[11A');
    expect(tooWide(redrawn, 30)).toEqual([]);
    io.input.write('\r');
    expect(await picked).toBe(0);
    expect(io.output.listenerCount('resize')).toBe(0);
  });

  test('a question that wrapped is cleared whole', async () => {
    const { io, take } = terminal(20, 24);
    const answer = confirm(
      { message: 'Create this server for $7.90/mo?', label: 'Create', io },
      plain,
    );
    take();
    io.input.write('y');
    expect(await answer).toBe(true);
    expect(take()).toStartWith('\x1b[2A\r\x1b[J');
  });
});
