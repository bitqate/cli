import { sanitize, sanitizeStyled } from '../core/output';
import {
  displayWidth,
  layoutWidth,
  padTo,
  terminalWidth,
  truncate,
  wrapText,
} from './layout';
import type { Theme } from './theme';

export interface TableColumn {
  title: string;
  priority?: number;
  minWidth?: number;
  truncate?: boolean;
}

export interface Table {
  columns: TableColumn[];
  rows: string[][];
  footer?: string;
}

export const PLAN_COLUMNS: TableColumn[] = [
  { title: 'Service', truncate: true },
  { title: 'Kind', priority: 3 },
  { title: 'Source', priority: 4, truncate: true },
  { title: 'RAM', priority: 6 },
  { title: 'CPU', priority: 5 },
  { title: 'Disk', priority: 2 },
  { title: 'Monthly', priority: 8 },
];

const GAP = 2;
const ROOMY = 20;
const TIGHT = 4;
const ANSI_RE = new RegExp('\\x1b\\[[0-9;]*m', 'g');

function plain(s: string): string {
  return s.replace(ANSI_RE, '');
}

export function renderTable(
  table: Table,
  theme: Theme,
  opts: { tty: boolean; width?: number },
): string {
  const { columns, rows } = table;
  const all = columns.map((_, i) => i);

  const raw = (r: string[], i: number) => sanitize(plain(r[i] ?? ''));

  if (!opts.tty) {
    const lines = [
      columns
        .map((c) => c.title)
        .join(' '.repeat(GAP))
        .trimEnd(),
      ...rows.map((r) =>
        all
          .map((i) => raw(r, i))
          .join(' '.repeat(GAP))
          .trimEnd(),
      ),
    ];
    if (table.footer) lines.push(sanitize(table.footer));
    return lines.join('\n');
  }

  const width = opts.width ?? terminalWidth();
  const cells = rows.map((r) => all.map((i) => sanitizeStyled(r[i] ?? '')));
  const natural = columns.map((c, i) =>
    Math.max(
      displayWidth(c.title),
      c.minWidth ?? 0,
      ...cells.map((r) => displayWidth(r[i])),
    ),
  );
  const floor = (i: number, least: number) =>
    Math.min(natural[i], Math.max(least, columns[i].minWidth ?? 0));
  const gaps = (cols: number[]) => GAP * (cols.length - 1);
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  const fits = (cols: number[]) =>
    sum(cols.map((i) => natural[i])) + gaps(cols) <= width;
  const fitsTruncated = (cols: number[]) =>
    !cols.slice(1).some((i) => columns[i].title === 'ID') &&
    sum(cols.map((i) => (columns[i].truncate ? floor(i, ROOMY) : natural[i]))) +
      gaps(cols) <=
      width;

  let keep = all;
  while (keep.length > 2 && !fits(keep) && !fitsTruncated(keep)) {
    const drop = keep
      .slice(1)
      .reduce((worst, i) =>
        (columns[i].priority ?? 0) <= (columns[worst].priority ?? 0)
          ? i
          : worst,
      );
    keep = keep.filter((i) => i !== drop);
  }

  const widths = keep.map((i) => natural[i]);
  const shrink = (can: (j: number) => boolean, least: number) => {
    while (sum(widths) + gaps(keep) > width) {
      let widest = -1;
      for (let j = 0; j < keep.length; j++)
        if (
          can(j) &&
          widths[j] > floor(keep[j], least) &&
          (widest < 0 || widths[j] > widths[widest])
        )
          widest = j;
      if (widest < 0) return;
      widths[widest]--;
    }
  };
  shrink((j) => !!columns[keep[j]].truncate, ROOMY);
  shrink((j) => columns[keep[j]].title === 'ID', TIGHT);
  shrink((j) => !!columns[keep[j]].truncate, TIGHT);
  shrink(() => true, TIGHT);

  const line = (row: string[], style: (s: string) => string = (s) => s) =>
    keep
      .map((i, j) => {
        const cell = truncate(row[i], widths[j]);
        return padTo(style(cell), widths[j]);
      })
      .join(' '.repeat(GAP))
      .trimEnd();

  const lines = [
    line(
      columns.map((c) => c.title.toUpperCase()),
      (s) => theme.paint('muted', s),
    ),
    ...cells.map((r) => line(r)),
  ];
  if (table.footer)
    lines.push(
      ...wrapText(table.footer, width).map((l) => theme.paint('muted', l)),
    );
  return lines.join('\n');
}

export function printTable(
  table: Table,
  theme: Theme,
  stream: NodeJS.WriteStream,
  indent = 0,
): void {
  const out = renderTable(table, theme, {
    tty: !!stream.isTTY,
    width: layoutWidth(stream) - indent,
  });
  const lead = ' '.repeat(indent);
  stream.write(`${out.replace(/^/gm, lead)}\n`);
}
