import { expect, test } from 'bun:test';
import { commands } from '../src/registry';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/vms';

const ID = 'aa11bb22-0000-0000-0000-000000000000';

async function resize(reply: object) {
  const command = commands.find((c) => c.path.join(' ') === 'vms resize')!;
  const vm = { id: ID, name: 'web', status: 'running' };
  const theme = makeTheme(0, true);
  const result = (await command.run({
    api: () => ({
      get: async (segs: string[]) => (segs.length > 1 ? { vm } : { vms: [vm] }),
      patch: async () => ({ vm, newMonthlyCost: 14, ...reply }),
    }),
    args: [ID],
    flags: { cpus: '3' },
    io: { json: false, interactive: false, theme },
    config: {},
    auth: {},
  } as any)) as any;
  return result.render(result.data, { theme }).lines.join('\n');
}

test('a resize that waits for a restart says so', async () => {
  expect(await resize({ restart_needed: true })).toContain(
    `bitqate vms restart ${ID}`,
  );
  expect(await resize({ restart_needed: false })).not.toContain('restart');
  expect(await resize({})).not.toContain('restart');
});
