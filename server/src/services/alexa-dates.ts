export function dateInZone(timestamp: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(timestamp);
  const value = (type: string) => parts.find(p => p.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

// Compare local calendar dates, rather than elapsed hours, across midnight and DST.
export function relativeDueDate(due: number | null, timeZone: string, now = Date.now()): string {
  if (due == null) return 'no due date';
  const days = Math.round((Date.parse(dateInZone(due, timeZone)) - Date.parse(dateInZone(now, timeZone))) / 86400000);
  if (days === 0) return 'due today';
  const distance = Math.abs(days), weeks = Math.floor(distance / 7), remainder = distance % 7;
  const parts = [];
  if (weeks) parts.push(`${weeks} week${weeks === 1 ? '' : 's'}`);
  if (remainder) parts.push(`${remainder} day${remainder === 1 ? '' : 's'}`);
  return `${days < 0 ? 'overdue by' : 'due in'} ${parts.join(' and ')}`;
}
