import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findCommand } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/deploy';
import '../src/commands/runtime';

const replies: Record<string, any> = {
  servers: { servers: [] },
  daemons: { daemons: [{ id: 'd1', name: 'montreal' }] },
};

function context(flags: Record<string, unknown>, calls: string[]) {
  return {
    api: () => ({
      get: async (p: string[]) => replies[p[0]] ?? {},
      post: async (p: string[], body: any) => {
        calls.push(`POST ${p.join('/')} ${body?.mode ?? ''}`.trim());
        return { id: 's1' };
      },
      upload: async (p: string[], _data: unknown, opts: any) => {
        calls.push(`UPLOAD ${p.join('/')} ${opts.query.dockerfile}`);
        return { deploymentId: 'dep1' };
      },
    }),
    args: [] as string[],
    flags,
    io: {
      json: false,
      quiet: false,
      yes: true,
      interactive: true,
      theme: makeTheme(0, true),
      verbose: false,
    },
  } as any;
}

test('--dockerfile on a terminal still sends the folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-dfile-'));
  const before = process.cwd();
  fs.mkdirSync(path.join(dir, 'docker'));
  fs.writeFileSync(path.join(dir, 'docker', 'Dockerfile'), 'FROM scratch\n');
  process.chdir(dir);
  try {
    const calls: string[] = [];
    await findCommand(['deploy'])!.run(
      context(
        {
          dockerfile: 'docker/Dockerfile',
          name: 'q',
          region: 'montreal',
          'memory-mb': '4096',
          cpus: '2',
          'disk-gb': '40',
          'no-follow': true,
        },
        calls,
      ),
    );
    expect(calls).toEqual([
      'POST servers git',
      'UPLOAD servers/s1/deploy/upload docker/Dockerfile',
    ]);
  } finally {
    process.chdir(before);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a database import is confirmed once, by the command itself', async () => {
  const command = findCommand(['servers', 'db', 'import'])!;
  expect(command.confirmInside).toBe(true);
  const calls: string[] = [];
  const ctx = context({ 'from-url': 'postgres://h/db' }, calls);
  ctx.args = ['11111111-1111-4111-8111-111111111111'];
  ctx.io.yes = false;
  ctx.io.interactive = false;
  await expect(command.run(ctx)).rejects.toMatchObject({
    message: 'This action is destructive.',
  });
  expect(calls).toEqual([]);
});
