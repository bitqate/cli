import { spawn } from 'node:child_process';
import { usageError } from './errors';

const PORTAL_URL = 'https://portal.bitqate.com';
const SAFE_URL = /^https?:\/\/[A-Za-z0-9.:/\[\]?=-]+$/;
const LAUNCH_WAIT_MS = 3_000;

export function portalUrl(
  kind: 'vm' | 'server' | 'home' | 'cli',
  id?: string,
): string {
  if (kind === 'home') return PORTAL_URL;
  if (kind === 'cli') return `${PORTAL_URL}/cli?code=${id}`;
  return `${PORTAL_URL}/${kind}/${id}`;
}

export function launcher(): { cmd: string; args: (url: string) => string[] } {
  const isWsl = !!(
    process.env.WSL_DISTRO_NAME ||
    (process.platform === 'linux' &&
      /microsoft/i.test(process.env.WSL_INTEROP ?? ''))
  );
  if (process.platform === 'darwin') return { cmd: 'open', args: (u) => [u] };
  if (process.platform === 'win32')
    return { cmd: 'cmd', args: (u) => ['/c', 'start', '', u] };
  if (isWsl) return { cmd: 'wslview', args: (u) => [u] };
  return { cmd: 'xdg-open', args: (u) => [u] };
}

function trySpawn(cmd: string, args: string[]): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore' });
    const done = (code: number | null) => {
      clearTimeout(timer);
      child.unref();
      resolve(code);
    };
    const timer = setTimeout(() => done(0), LAUNCH_WAIT_MS);
    child.on('error', () => done(null));
    child.on('close', (code) => done(code ?? 0));
  });
}

export async function openUrl(
  url: string,
  opts: { quietFallback?: boolean } = {},
): Promise<number> {
  if (!SAFE_URL.test(url)) throw usageError(`Refusing to open '${url}'`);
  const l = launcher();
  let code = await trySpawn(l.cmd, l.args(url));
  if (code === null && l.cmd === 'wslview')
    code = await trySpawn('xdg-open', [url]);
  if (code === null || code !== 0) {
    if (!opts.quietFallback)
      process.stderr.write(`Open this URL in your browser: ${url}\n`);
    return 1;
  }
  return code;
}
