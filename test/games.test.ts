import { expect, test } from 'bun:test';
import {
  findGame,
  gameByEggUrl,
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
