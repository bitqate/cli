import fs from 'fs';
import path from 'path';
import { configDir } from './config';
import { API_URL } from './client';
import { displayWidth, layoutWidth, wrapText } from '../ui/layout';
import type { Theme } from '../ui/theme';

export interface UpdateCheckCache {
  checkedAt: number;
  latest: string | null;
  warnedAt: number;
  warnedFor?: string;
  triedAt?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const SEMVER = /^\d+\.\d+\.\d+$/;

export function isNewer(latest: string, current: string): boolean {
  if (!SEMVER.test(latest) || !SEMVER.test(current)) return false;
  const [a, b, c] = latest.split('.').map(Number);
  const [x, y, z] = current.split('.').map(Number);
  return a > x || (a === x && (b > y || (b === y && c > z)));
}

export function updateCommand(
  execPath: string,
  isCompiledBun: boolean,
  fsExists: (p: string) => boolean,
): string {
  if (!isCompiledBun) return 'npm i -g @bitqate/cli@latest';
  const p = execPath.replace(/\\/g, '/');
  if (p.includes('/uv/tools/')) return 'uv tool upgrade bitqate';
  if (p.includes('/.cache/uv/')) return 'uvx bitqate@latest';
  if (p.includes('pipx')) return 'pipx upgrade bitqate';
  if (
    p.includes('site-packages') ||
    fsExists(path.resolve(path.dirname(execPath), '..', '..', 'pyvenv.cfg'))
  )
    return 'pip install -U bitqate';
  return 'download the latest release from https://github.com/bitqate/cli/releases/latest';
}

export function isCompiledBinary(
  argv1: string | undefined = process.argv[1],
  bunVersion: string | undefined = process.versions.bun,
): boolean {
  if (!bunVersion || !argv1) return false;
  return argv1.startsWith('/$bunfs/') || argv1.includes('~BUN');
}

export function currentUpdateCommand(): string {
  return updateCommand(process.execPath, isCompiledBinary(), fs.existsSync);
}

export function updateCheckDisabled(opts: {
  env: NodeJS.ProcessEnv;
  stderrTty: boolean;
  json: boolean;
  quiet: boolean;
  commandPath: string[];
}): boolean {
  return (
    !!opts.env.BITQATE_NO_UPDATE_CHECK ||
    !!opts.env.CI ||
    !opts.stderrTty ||
    opts.json ||
    opts.quiet ||
    opts.commandPath[0] === 'completion' ||
    opts.commandPath[0] === 'version'
  );
}

const cachePath = () => path.join(configDir(), 'update-check.json');

export function readUpdateCheckCache(): UpdateCheckCache | null {
  try {
    return JSON.parse(fs.readFileSync(cachePath(), 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(c: UpdateCheckCache) {
  try {
    fs.mkdirSync(configDir(), { recursive: true });
    fs.writeFileSync(cachePath(), JSON.stringify(c), { mode: 0o600 });
  } catch {}
}

const within = (at: number | undefined, span: number, now: number) =>
  at !== undefined && now >= at && now - at < span;

export function startUpdateCheck(
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  force = false,
): Promise<string | null> | null {
  const cached = readUpdateCheckCache();
  if (
    !force &&
    (within(cached?.checkedAt, CHECK_EVERY_MS, now) ||
      within(cached?.triedAt, RETRY_AFTER_MS, now))
  )
    return null;
  const base = cached ?? { checkedAt: 0, latest: null, warnedAt: 0 };
  writeCache({ ...base, triedAt: now });
  return (async () => {
    try {
      const resp = await fetchImpl(`${API_URL}/public/cli/version`, {
        signal: AbortSignal.timeout(1500),
      });
      const data = (await resp.json()) as { latest?: unknown };
      if (typeof data?.latest !== 'string' || !SEMVER.test(data.latest))
        return null;
      const { triedAt: _, ...fresh } = readUpdateCheckCache() ?? base;
      writeCache({ ...fresh, checkedAt: now, latest: data.latest });
      return data.latest;
    } catch {
      return null;
    }
  })();
}

export async function latestVersion(): Promise<string | null> {
  const { BITQATE_NO_UPDATE_CHECK, CI } = process.env;
  const got =
    BITQATE_NO_UPDATE_CHECK || CI
      ? null
      : await startUpdateCheck(fetch, Date.now(), true);
  return got ?? readUpdateCheckCache()?.latest ?? null;
}

export async function finishUpdateCheck(opts: {
  pending: Promise<string | null> | null;
  current: string;
  theme: Theme;
  always?: boolean;
  width?: number;
  now?: number;
  write?: (s: string) => void;
}): Promise<void> {
  const { current, theme } = opts;
  const got = await opts.pending;
  const cached = readUpdateCheckCache();
  const latest = got ?? cached?.latest ?? null;
  if (!latest || !isNewer(latest, current)) return;
  const now = opts.now ?? Date.now();
  if (
    !opts.always &&
    cached?.warnedFor === latest &&
    within(cached.warnedAt, DAY_MS, now)
  )
    return;
  const news = `bitqate ${latest} is available (you have ${current}).`;
  const update = `Update: ${currentUpdateCommand()}`;
  const room = (opts.width ?? layoutWidth(process.stderr)) - 2;
  const lines =
    displayWidth(`${news} ${update}`) <= room
      ? [`${news} ${update}`]
      : [...wrapText(news, room), update];
  (opts.write ?? ((s: string) => process.stderr.write(s)))(
    `${theme.paint('warning', theme.glyph('bang'))} ${lines.join('\n  ')}\n`,
  );
  writeCache({
    ...(cached ?? { checkedAt: 0 }),
    latest,
    warnedAt: now,
    warnedFor: latest,
  });
}
