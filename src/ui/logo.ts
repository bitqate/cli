import { truncate } from './layout';
import type { Theme } from './theme';

type Rgb = [number, number, number];

const MARK = [
  '-----',
  '-#%%*',
  '-#@%*',
  '-#@%*',
  '-#@%*',
  '-#@%*=+*#####*+==',
  '-#@@%#*+===*#%%%*-',
  '-#%@%*-     +#%%*-',
  '-*%%#=      -*%%*-',
  '-*%%*-      -*%%*-',
  '-*%%*-      -*%%*-',
  '-*%%*-      =*%%*-',
  '-*%@#+     -+#%%*-',
  '-*%%%#*===+*#%%%*-',
  ' ==+*###***+=+#%*-',
  '             +#%*-',
  '             +##*-',
  '             +##*-',
  '             +##*-',
  '             ----',
];

const RAMP = ' -=+*#%@';
const DIM: Rgb = [46, 42, 92];

const MARK_WIDTH = Math.max(...MARK.map((l) => [...l].length));
const GAP = 6;
const INDENT = '  ';

const FROM: Rgb = [124, 108, 255];
const TO: Rgb = [56, 189, 248];

function blend(a: Rgb, b: Rgb, t: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;
}

function mix(t: number): Rgb {
  return blend(FROM, TO, t);
}

function shade(theme: Theme, line: string, t: number): string {
  let out = '';
  for (const ch of line) {
    const k = RAMP.indexOf(ch) / (RAMP.length - 1);
    if (ch === ' ' || k <= 0) {
      out += ch;
      continue;
    }
    if (theme.level === 3) {
      const [r, g, b] = blend(DIM, mix(t), 0.25 + 0.75 * k);
      out += `\x1b[38;2;${r};${g};${b}m${ch}`;
    } else {
      out += theme.paint(k < 0.4 ? 'muted' : 'brand', ch);
    }
  }
  return theme.level === 3 ? `${out}\x1b[39m` : out;
}

function tint(theme: Theme, text: string, t: number): string {
  if (theme.level !== 3) return theme.paint('brand', text);
  const [r, g, b] = mix(Math.max(0, Math.min(1, t)));
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
}

export function gradient(theme: Theme, text: string): string {
  if (theme.level !== 3) return theme.paint('brand', text);
  const chars = [...text];
  const span = Math.max(1, chars.length - 1);
  return chars.map((ch, i) => tint(theme, ch, i / span)).join('');
}

export function markFits(width: number): boolean {
  return width >= INDENT.length + MARK_WIDTH + GAP + 40;
}

export function besideMark(
  theme: Theme,
  info: string[],
  width: number,
): string {
  const room = width - INDENT.length - MARK_WIDTH - GAP;
  const top = Math.max(0, Math.floor((MARK.length - info.length) / 2));
  const total = Math.max(MARK.length, top + info.length);
  const out: string[] = [];
  for (let i = 0; i < total; i++) {
    const art = MARK[i] ?? '';
    const painted = art ? shade(theme, art, i / (MARK.length - 1)) : '';
    const pad = ' '.repeat(MARK_WIDTH - [...art].length + GAP);
    const text = truncate(info[i - top] ?? '', room);
    out.push(`${INDENT}${painted}${text ? pad + text : ''}`);
  }
  return out.join('\n');
}

export function titleLine(
  theme: Theme,
  opts: { name: string; version: string },
): string {
  return `${theme.paint('strong', gradient(theme, opts.name))}  ${theme.paint('muted', opts.version)}`;
}

export function compactHeader(
  theme: Theme,
  opts: { tagline: string; version: string; width: number },
): string {
  const name = 'bitqate';
  const fits =
    name.length + 2 + opts.tagline.length + 2 + opts.version.length <=
    opts.width;
  const tagline = fits ? `  ${theme.paint('muted', opts.tagline)}` : '';
  const used = name.length + (fits ? 2 + opts.tagline.length : 0);
  const pad = Math.max(2, opts.width - used - opts.version.length - 1);
  return `${theme.paint('strong', gradient(theme, name))}${tagline}${' '.repeat(pad)}${theme.paint('muted', opts.version)}`;
}
