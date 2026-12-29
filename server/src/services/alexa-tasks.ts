import { randomUUID } from 'crypto';
import db from '../db';
import { awardEventXp } from './gamification';

export interface AlexaTask {
  id: string; title: string; due_date: number | null; recur_interval: number | null; recur_unit: string | null;
}
export interface TaskDraft {
  title: string; date: string | null; timeZone: string;
  interval: number | null; unit: string | null; subtasks: string[];
}

export function outstandingTasks(userId: string): AlexaTask[] {
  return db.prepare(`SELECT t.id, t.title, t.due_date, t.recur_interval, t.recur_unit FROM tasks t
    WHERE t.archived = 0 AND t.status != 'complete' AND
    (t.created_by = ? OR (t.group_id IS NOT NULL AND EXISTS
      (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?)))
    ORDER BY t.due_date IS NULL, t.due_date, t.created_at, t.id`).all(userId, userId) as AlexaTask[];
}

export function pendingSubtasks(taskId: string): Array<{ title: string }> {
  return db.prepare(`SELECT title FROM task_subtasks WHERE task_id = ? AND completed = 0
    ORDER BY sort_order, created_at, id`).all(taskId) as Array<{ title: string }>;
}

export function dateInZone(timestamp: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(timestamp);
  const value = (type: string) => parts.find(p => p.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

// Convert a wall-clock time using IANA time-zone data, independent of server TZ.
// Nonexistent DST times are rejected rather than silently moved by an hour.
export function zonedTimestamp(date: string, time: string, timeZone: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    throw new Error('Please give a specific date and time.');
  }
  const target = Date.parse(`${date}T${time.length === 5 ? time + ':00' : time}Z`);
  if (!Number.isFinite(target) || new Date(target).toISOString().slice(0, 10) !== date) throw new Error('That date is invalid.');
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const wallTime = (ts: number) => {
    const parts = formatter.formatToParts(ts);
    const part = (type: string) => parts.find(p => p.type === type)!.value;
    return Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}Z`);
  };
  let candidate = target;
  for (let i = 0; i < 4; i++) candidate += target - wallTime(candidate);
  if (wallTime(candidate) !== target) throw new Error('That local time does not exist because the clocks change. Choose another time.');
  // Ambiguous autumn times use the earlier occurrence, consistently.
  for (const delta of [7200000, 3600000, 1800000]) {
    if (wallTime(candidate - delta) === target) { candidate -= delta; break; }
  }
  return candidate;
}

export function saveAlexaTask(userId: string, draft: TaskDraft): string {
  if (!draft.title.trim() || draft.title.length > 255 || draft.subtasks.length > 50 ||
      draft.subtasks.some(s => !s.trim() || s.length > 255) ||
      (draft.interval !== null && (!Number.isInteger(draft.interval) || draft.interval < 1 || draft.interval > 365 ||
        !['days', 'weeks', 'months', 'years'].includes(draft.unit || '')))) throw new Error('Invalid task details.');
  const due = draft.date ? zonedTimestamp(draft.date, '00:00', draft.timeZone) : null;
  const id = randomUUID(), now = Date.now();
  db.transaction(() => {
    const type = db.prepare("SELECT id FROM task_types WHERE name = 'Routine' AND created_by IS NULL AND group_id IS NULL")
      .get() as { id: string } | undefined;
    if (!type) throw new Error('The Routine task type is unavailable.');
    const user = db.prepare('SELECT notification_preferences FROM users WHERE id = ?').get(userId) as { notification_preferences: string };
    let prefs;
    try { prefs = JSON.parse(user.notification_preferences); } catch { /* use standard defaults */ }
    db.prepare(`INSERT INTO tasks (id, title, type_id, created_by, created_at, updated_at,
      due_date, original_due_date, recur_interval, recur_unit,
      notify_email, notify_7day, notify_1day, notify_onday, notify_popup_7day, notify_popup_1day, notify_popup_onday)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`)
      .run(id, draft.title.trim(), type.id, userId, now, now, due, due, draft.interval, draft.unit,
        prefs?.email?.notify_7day ? 1 : 0, (prefs?.email?.notify_1day ?? true) ? 1 : 0,
        prefs?.email?.notify_onday ? 1 : 0, prefs?.popup?.notify_7day ? 1 : 0,
        prefs?.popup?.notify_1day ? 1 : 0, prefs?.popup?.notify_onday ? 1 : 0);
    const insert = db.prepare('INSERT INTO task_subtasks (id, task_id, title, sort_order, created_at) VALUES (?, ?, ?, ?, ?)');
    draft.subtasks.forEach((title, index) => insert.run(randomUUID(), id, title.trim(), index, now));
  })();
  try { awardEventXp(userId, 'create_task'); } catch { console.error('[alexa] Unable to award task creation XP'); }
  return id;
}
