import { describe, expect, test } from 'bun:test';
import { commands } from '../src/registry';
import { findGame } from '../src/data/games';
import { makeTheme } from '../src/ui/theme';
import '../src/commands/servers';

const ID = 'aa11bb22-0000-0000-0000-000000000000';
const command = commands.find((c) => c.path.join(' ') === 'servers reinstall')!;

async function sent(eggUrl: string, current: string) {
  let body: any;
  const server = { id: ID, name: 'mc', egg_url: current };
  const ctx = {
    api: () => ({
      get: async (segs: string[]) =>
        segs.length > 1 ? { server } : { servers: [server] },
      post: async (_: string[], data: any) => {
        body = data;
        return {};
      },
    }),
    args: [ID],
    flags: { 'egg-url': eggUrl },
    io: { yes: true, interactive: false, theme: makeTheme(0, true) },
    config: {},
    auth: {},
  } as any;
  await command.run(ctx);
  return body;
}

describe('servers reinstall --egg-url', () => {
  const terraria = findGame('terraria')!;

  test('another known game brings its image, start command and variables', async () => {
    expect(await sent(terraria.eggUrl, 'https://example.com/old.json')).toEqual(
      {
        eggUrl: terraria.eggUrl,
        image: terraria.image,
        startup: terraria.startup,
        variables: terraria.variables,
      },
    );
  });

  test('the same game and unknown ones are sent by address only', async () => {
    expect(await sent(terraria.eggUrl, terraria.eggUrl)).toEqual({
      eggUrl: terraria.eggUrl,
    });
    const other = 'https://example.com/other.json';
    expect(await sent(other, terraria.eggUrl)).toEqual({ eggUrl: other });
  });
});
