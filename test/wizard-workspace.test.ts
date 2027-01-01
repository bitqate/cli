import { expect, test } from 'bun:test';
import { makeTheme } from '../src/ui/theme';
import { pickWorkspace } from '../src/wizards/shared';

const theme = makeTheme(0, false);
const workspaces = [
  { id: 't1', name: 'Team One' },
  { id: 't2', name: 'Team Two' },
];

test('a workspace name becomes its id', async () => {
  expect(await pickWorkspace('team two', workspaces, theme)).toBe('t2');
  expect(await pickWorkspace('t1', workspaces, theme)).toBe('t1');
});
