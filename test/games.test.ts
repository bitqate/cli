import { expect, test } from 'bun:test';
import {
  findGame,
  gameByEggUrl,
  gameVariables,
  GAMES,
  OFFERED_GAMES,
} from '../src/data/games';

test('only games that can be installed are offered, the others stay known', () => {
  expect([...new Set(OFFERED_GAMES.map((g) => g.category))].sort()).toEqual([
    'Minecraft',
    'Modded Minecraft',
    'Terraria',
  ]);
  expect(findGame('valheim')).toBeUndefined();
  const valheim = GAMES.find((g) => g.name === 'Valheim')!;
  expect(gameByEggUrl(valheim.eggUrl)).toBe(valheim);
});

test('a game with an admin password gets its own', () => {
  const rust = GAMES.find((g) => g.name === 'Rust')!;
  const first = gameVariables(rust);
  expect(first.RCON_PASS).toMatch(/^[0-9a-f]{24}$/);
  expect(gameVariables(rust).RCON_PASS).not.toBe(first.RCON_PASS);
  expect(Object.keys(first)).toEqual(Object.keys(rust.variables));
});
