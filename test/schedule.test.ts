import { describe, expect, test } from 'bun:test';
import { cronFromFlags, parseSteps } from '../src/core/schedule';

describe('cronFromFlags', () => {
  test('turns --every and --at into cron', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ every: 'daily' }, '0 3 * * *'],
      [{ every: 'daily', at: '4:30' }, '30 4 * * *'],
      [{ every: 'weekly' }, '0 3 * * 0'],
      [{ every: 'Thursday', at: '19:00' }, '0 19 * * 4'],
      [{ every: '6h', at: '20:15' }, '15 2,8,14,20 * * *'],
      [{ every: '1h' }, '0 * * * *'],
      [{ cron: '5 4 * * 1' }, '5 4 * * 1'],
    ];
    for (const [flags, cron] of cases) expect(cronFromFlags(flags)).toBe(cron);
  });

  test('refuses unclear timing', () => {
    for (const flags of [
      {},
      { every: '5h' },
      { every: 'sometimes' },
      { every: 'daily', at: '25:00' },
      { every: 'daily', cron: '0 3 * * *' },
    ])
      expect(() => cronFromFlags(flags)).toThrow();
  });
});

describe('parseSteps', () => {
  test('waits delay the step that follows', () => {
    expect(
      parseSteps(['command say Back soon', 'wait 5m', 'wait 30s', 'restart']),
    ).toEqual([
      { action: 'command', command: 'say Back soon', delay_seconds: 0 },
      { action: 'restart', delay_seconds: 330 },
    ]);
  });

  test('refuses unknown steps, trailing waits and empty lists', () => {
    for (const steps of [['explode'], ['backup', 'wait 5m'], []])
      expect(() => parseSteps(steps)).toThrow();
  });
});
