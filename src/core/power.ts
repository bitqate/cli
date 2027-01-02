import type { RunContext } from '../registry';
import { CliError } from './errors';

export type PowerOp = 'start' | 'stop' | 'restart';

export const POWER_DOING: Record<PowerOp, string> = {
  start: 'Starting',
  stop: 'Stopping',
  restart: 'Restarting',
};

export const POWER_TIMEOUT_MS: Record<PowerOp, number> = {
  start: 610_000,
  stop: 120_000,
  restart: 120_000,
};

const noAnswerYet = (err: unknown) =>
  err instanceof CliError &&
  (err.code === 'network'
    ? /timed? ?out/i.test(err.message)
    : (err.status === 504 || err.status === 524) &&
      err.message.includes('unreadable'));

export async function sendPower(
  ctx: RunContext,
  id: string,
  op: PowerOp,
  opts: { body?: unknown; timeoutMs?: number } = {},
): Promise<{ res: any; pending: boolean }> {
  try {
    const res = await ctx
      .api()
      .post(
        ['servers', id, op],
        opts.body,
        opts.timeoutMs ?? POWER_TIMEOUT_MS[op],
      );
    return { res, pending: false };
  } catch (err) {
    if (!noAnswerYet(err)) throw err;
    return { res: null, pending: true };
  }
}

export const stillRunning = (op: PowerOp, name: string, target: string) =>
  `The ${op} of ${name} takes longer and continues on its node. Check it with: bitqate servers get ${target}`;
