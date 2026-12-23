const SGR = new RegExp('\\x1b\\[[0-9;]*m', 'g');
const ESCAPES = new RegExp('\\x1b\\[[0-9;?]*[A-Za-z]', 'g');
const ASCII = /^[\x20-\x7e]*$/;
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]+$/u;
const EMOJI = /\p{Emoji_Presentation}|\ufe0f/u;
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

interface Sized {
  columns?: number;
  rows?: number;
  isTTY?: boolean;
}

export function terminalWidth(stream: Sized = process.stdout): number {
  return stream.columns && stream.columns > 0 ? stream.columns : 80;
}

export function terminalRows(stream: Sized): number {
  return stream.rows && stream.rows > 0 ? stream.rows : 24;
}

export function layoutWidth(stream: Sized = process.stdout): number {
  return stream.isTTY ? terminalWidth(stream) : Number.POSITIVE_INFINITY;
}

function clusterWidth(cluster: string): number {
  if (ZERO_WIDTH.test(cluster)) return 0;
  return EMOJI.test(cluster) || WIDE.test(cluster) ? 2 : 1;
}

export function displayWidth(value: string): number {
  const text = value.replace(ESCAPES, '');
  if (ASCII.test(text)) return text.length;
  let width = 0;
  for (const { segment } of graphemes.segment(text))
    width += clusterWidth(segment);
  return width;
}

export function padTo(value: string, width: number): string {
  return value + ' '.repeat(Math.max(0, width - displayWidth(value)));
}

export function truncate(value: string, width: number): string {
  if (width <= 0) return '';
  if (displayWidth(value) <= width) return value;
  const parts = value.split(SGR);
  const styles = value.match(SGR) ?? [];
  let out = '';
  let used = 0;
  let cut = false;
  parts.forEach((part, i) => {
    if (!cut)
      for (const { segment } of graphemes.segment(part)) {
        const w = clusterWidth(segment);
        if (used + w > width - 1) {
          out += '…';
          cut = true;
          break;
        }
        out += segment;
        used += w;
      }
    out += styles[i] ?? '';
  });
  return out;
}

export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (displayWidth(paragraph) <= width) {
      out.push(paragraph);
      continue;
    }
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && displayWidth(next) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export interface Definition {
  term: string;
  text: string;
  tag?: string;
}

const MIN_TEXT = 24;

interface DefinitionOpts {
  width: number;
  indent?: number;
  paint?: (text: string) => string;
}

export function definitions(
  items: Definition[],
  opts: DefinitionOpts,
): string[] {
  return definitionBlocks(items, opts).flat();
}

export function definitionBlocks(
  items: Definition[],
  opts: DefinitionOpts,
): string[][] {
  if (!items.length) return [];
  const indent = opts.indent ?? 2;
  const paint = opts.paint ?? ((s: string) => s);
  const lead = ' '.repeat(indent);
  const termWidth = Math.max(...items.map((i) => displayWidth(i.term)));
  const longest = Math.max(...items.map((i) => displayWidth(i.text)));
  const beside = opts.width - indent - termWidth - 2;
  const stacked = beside < Math.min(MIN_TEXT, longest);
  const hang = stacked ? indent + 2 : indent + termWidth + 2;
  const room = Math.max(8, opts.width - hang);
  const tagWidth = Math.max(0, ...items.map((i) => displayWidth(i.tag ?? '')));
  const tagsAlign = !stacked && longest + 2 + tagWidth <= room;

  return items.map(({ term, text, tag }) => {
    const wrapped = text ? wrapText(text, room) : [];
    const lines = wrapped.map(paint);
    if (tag) {
      const last = displayWidth(wrapped[wrapped.length - 1] ?? '');
      if (tagsAlign) lines[0] = `${padTo(lines[0] ?? '', longest + 2)}${tag}`;
      else if (last && last + 2 + displayWidth(tag) <= room)
        lines[lines.length - 1] += `  ${tag}`;
      else lines.push(tag);
    }
    const gutter = ' '.repeat(hang);
    if (stacked)
      return [`${lead}${term}`, ...lines.map((l) => `${gutter}${l}`)];
    return [
      `${lead}${padTo(term, termWidth)}  ${lines[0] ?? ''}`.trimEnd(),
      ...lines.slice(1).map((l) => `${gutter}${l}`),
    ];
  });
}
