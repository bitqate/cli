import { usageError } from './errors';

export interface ScheduleStep {
  action: 'backup' | 'command' | 'start' | 'stop' | 'restart';
  command?: string;
  delay_seconds: number;
}

const DAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];
const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600 };

export function cronFromFlags(flags: Record<string, any>): string {
  if (flags.cron && flags.every)
    throw usageError('Use either --cron or --every, not both');
  if (flags.cron) return String(flags.cron);
  if (!flags.every)
    throw usageError(
      'Say when to run with --every or --cron, e.g. --every daily --at 03:00',
    );
  const at = String(flags.at ?? '03:00');
  const time = at.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!time) throw usageError(`Invalid --at '${at}': expected HH:MM`);
  const [hour, minute] = [Number(time[1]), Number(time[2])];
  const every = String(flags.every).toLowerCase();
  if (every === 'daily') return `${minute} ${hour} * * *`;
  const hours = every.match(/^(\d+)h$/);
  if (hours) {
    const step = Number(hours[1]);
    if (step < 1 || step > 12 || 24 % step !== 0)
      throw usageError('--every accepts 1h, 2h, 3h, 4h, 6h, 8h or 12h');
    if (step === 1) return `${minute} * * * *`;
    const list = Array.from(
      { length: 24 / step },
      (_, i) => (hour + i * step) % 24,
    ).sort((a, b) => a - b);
    return `${minute} ${list.join(',')} * * *`;
  }
  const day = DAYS.findIndex((d) => d === every || d.slice(0, 3) === every);
  if (every === 'weekly') return `${minute} ${hour} * * 0`;
  if (day >= 0) return `${minute} ${hour} * * ${day}`;
  throw usageError(
    `Invalid --every '${every}': expected daily, weekly, a weekday or an interval like 6h`,
  );
}

export function parseSteps(values: string[]): ScheduleStep[] {
  const steps: ScheduleStep[] = [];
  let delay = 0;
  for (const raw of values) {
    const value = raw.trim();
    const wait = value.match(/^wait\s+(\d+)(s|m|h)$/i);
    if (wait) {
      delay += Number(wait[1]) * UNITS[wait[2].toLowerCase()];
      continue;
    }
    const command = value.match(/^command\s+(.+)$/is);
    if (command)
      steps.push({
        action: 'command',
        command: command[1],
        delay_seconds: delay,
      });
    else if (/^(backup|start|stop|restart)$/i.test(value))
      steps.push({
        action: value.toLowerCase() as ScheduleStep['action'],
        delay_seconds: delay,
      });
    else
      throw usageError(
        `Invalid --do '${raw}': expected backup, start, stop, restart, "wait 5m" or "command <text>"`,
      );
    delay = 0;
  }
  if (delay > 0) throw usageError('A wait needs a step after it');
  if (steps.length === 0) throw usageError('Add at least one step with --do');
  return steps;
}

export function describeSteps(steps: ScheduleStep[]): string {
  return steps
    .map((s) => (s.action === 'command' ? `"${s.command}"` : s.action))
    .join(', ');
}
