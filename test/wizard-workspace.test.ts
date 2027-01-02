import { expect, test } from 'bun:test';
import { makeTheme } from '../src/ui/theme';
import { billing, pickWorkspace } from '../src/wizards/shared';

const theme = makeTheme(0, false);
const workspaces = [
  { id: 't1', name: 'Team One' },
  { id: 't2', name: 'Team Two' },
];

test('a workspace name becomes its id', async () => {
  expect(await pickWorkspace('team two', workspaces, theme)).toBe('t2');
  expect(await pickWorkspace('t1', workspaces, theme)).toBe('t1');
});

test('an unknown workspace is refused, unless the list could not be read', async () => {
  await expect(pickWorkspace('nope', workspaces, theme)).rejects.toThrow(
    /Unknown workspace 'nope'/,
  );
  expect(await pickWorkspace('nope', null, theme)).toBe('nope');
});

test('the paying balance is shown', () => {
  const list = [
    { id: 't1', name: 'Team One', balance: 500 },
    { id: 't2', name: 'Team Two', balance: null },
  ];
  expect(billing(undefined, list, { balance: 1 }).balance).toBe(1);
  expect(billing('t1', list, { balance: 1 })).toEqual({
    label: 'Team One',
    balance: 500,
    personal: false,
  });
  expect(billing('t2', list, { balance: 1 })).toMatchObject({
    balance: 1,
    personal: true,
  });
});
