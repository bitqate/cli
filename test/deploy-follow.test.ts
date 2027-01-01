import { describe, expect, test } from 'bun:test';
import { followDeployment } from '../src/commands/deploy-follow';

function ctxWith(statuses: string[]) {
  let looks = 0;
  const ctx = {
    api: () => ({
      get: async (segs: string[]) =>
        segs[4] === 'logs'
          ? { lines: [], done: true }
          : {
              deployment: {
                id: 'd1',
                status: statuses[Math.min(looks++, statuses.length - 1)],
              },
            },
    }),
    io: { json: true },
  } as any;
  return { ctx, looks: () => looks };
}

const follow = (ctx: any, timeoutMs = 20_000) =>
  followDeployment(ctx, { id: 's1', name: 'api' }, 'd1', timeoutMs);

describe('followDeployment', () => {
  test('returns a finished deployment', async () => {
    const { ctx } = ctxWith(['success']);
    expect((await follow(ctx)).status).toBe('success');
  });

  test('keeps waiting while the result is not saved yet', async () => {
    const { ctx, looks } = ctxWith(['building', 'failed']);
    await expect(follow(ctx)).rejects.toThrow('Deployment failed');
    expect(looks()).toBe(2);
  });

  test('never reports an unfinished deployment as done', async () => {
    const { ctx } = ctxWith(['building']);
    await expect(follow(ctx, 20)).rejects.toThrow('Timed out');
  });
});
