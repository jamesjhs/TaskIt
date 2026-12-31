import { dateInZone } from './alexa-dates';
import { zonedTimestamp } from './alexa-tasks';

export type DateRequest = { kind: 'choose' } | { kind: 'remove' } | { kind: 'move'; date: string }
  | { kind: 'defer'; days: number };

export function addCalendarDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

// Named SearchQuery commands support these unambiguous day forms. Other phrases
// ask for a separate AMAZON.DATE answer rather than guessing a date or range.
export function resolveMoveDay(value: string, zone: string, now = Date.now()): string | undefined {
  const text = value.trim().toLowerCase(), today = dateInZone(now, zone);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (text === 'today' || text === 'tomorrow') return addCalendarDays(today, text === 'tomorrow' ? 1 : 0);
  const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(text);
  if (weekday < 0) return undefined;
  return addCalendarDays(today, (weekday - new Date(today).getUTCDay() + 7) % 7);
}

export function parseDeferral(value: string): { title: string; request: DateRequest } | undefined {
  const match = value.trim().match(/^(.*?)\s+by\s+([a-z]+|\d+)\s+(days?|weeks?)$/i);
  if (!match || !match[1].trim()) return undefined;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, thirty: 30 };
  const days = (words[match[2].toLowerCase()] ?? Number(match[2])) * (/^week/i.test(match[3]) ? 7 : 1);
  return Number.isInteger(days) && days >= 1 && days <= 365 ?
    { title: match[1].trim(), request: { kind: 'defer', days } } : undefined;
}

export function dueOnDay(due: number | null, day: string, zone: string): number {
  // The schema has no date-only flag. Local midnight is retained as date-only;
  // all other stored wall-clock components (including milliseconds) survive edits.
  const time = due == null ? '00:00:00' : new Intl.DateTimeFormat('en-GB', { timeZone: zone,
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(due);
  return zonedTimestamp(day, time, zone) + (due == null ? 0 : ((due % 1000) + 1000) % 1000);
}

export function exactDue(due: number | null, zone: string): string {
  if (due == null) return 'no due date';
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23',
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset' }).format(due);
  return `${dateInZone(due, zone)} at ${time}`;
}

export function lastDoneLabel(timestamp: number | null, zone: string, now = Date.now()): string {
  if (timestamp == null) return 'last done not recorded yet';
  const days = Math.round((Date.parse(dateInZone(now, zone)) - Date.parse(dateInZone(timestamp, zone))) / 86400000);
  if (days < 0) return 'last done is recorded for a future day';
  if (!days) return 'last done today';
  const weeks = Math.floor(days / 7), remainder = days % 7;
  return `last done ${[weeks ? `${weeks} week${weeks === 1 ? '' : 's'}` : '',
    remainder ? `${remainder} day${remainder === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} ago`;
}
