import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'bq-open-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'linux')('openUrl', () => {
  test('keeps the process alive while the launcher is still running', async () => {
    const launcher = join(dir, 'xdg-open');
    writeFileSync(launcher, '#!/bin/sh\nexec sleep 8\n');
    chmodSync(launcher, 0o755);
    const script = join(dir, 'open.ts');
    const portal = join(import.meta.dir, '../src/core/portal');
    writeFileSync(
      script,
      `import { openUrl } from ${JSON.stringify(portal)};
openUrl('https://portal.bitqate.com').then((code) => console.log('opened', code));
`,
    );
    const child = Bun.spawn([process.execPath, script], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        WSL_DISTRO_NAME: '',
        WSL_INTEROP: '',
      },
      stdout: 'pipe',
    });
    expect(await new Response(child.stdout).text()).toBe('opened 0\n');
    expect(await child.exited).toBe(0);
  }, 15_000);
});
