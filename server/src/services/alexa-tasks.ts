import { randomUUID } from 'crypto';
import db from '../db';
import { awardEventXp } from './gamification';
import { hasTaskAccess } from './task-access';
import { readTaskSubtasks } from './task-operations';

export interface AlexaTask {
  id: string; title: string; details: string | null; due_date: number | null; recur_interval: number | null; recur_unit: string | null;
  group_id: string | null; group_name: string | null; type_name: string; type_id: string;
  created_by: string; updated_at: number; status: string; archived: number;
  original_due_date: number | null; last_completed_at: number | null; sporadic_history_count: number;
  started_at: number | null; time_limit_expires_at: number | null;
  is_sporadic: number; is_long_term_goal: number; assignment_key: string | null;
}
export interface TaskDraft {
  title: string; date: string | null; timeZone: string;
  interval: number | null; unit: string | null; subtasks: string[];
}

const taskSelectionQuery = `SELECT t.id, t.title, t.details, t.due_date, t.recur_interval, t.recur_unit,
  t.group_id, g.name AS group_name, tt.name AS type_name, t.type_id, t.created_by,
  t.original_due_date, t.last_completed_at,
  CASE WHEN t.is_sporadic = 1 THEN (SELECT COUNT(*) FROM task_history WHERE task_id = t.id AND action = 'completed_sporadic') ELSE 0 END AS sporadic_history_count,
  t.updated_at, t.status, t.archived, t.started_at, t.time_limit_expires_at, t.is_sporadic, t.is_long_term_goal,
  (SELECT group_concat(user_id, ',') FROM
    (SELECT user_id FROM task_assignees WHERE task_id = t.id ORDER BY user_id)) AS assignment_key
  FROM tasks t JOIN task_types tt ON tt.id = t.type_id LEFT JOIN groups g ON g.id = t.group_id`;

export function outstandingTasks(userId: string, includeSpecial = false): AlexaTask[] {
  return accessibleTasks(userId, false, includeSpecial);
}

export function accessibleTasks(userId: string, includeClosed = false, includeSpecial = true): AlexaTask[] {
  return db.prepare(`${taskSelectionQuery}
    WHERE ${includeClosed ? '1 = 1' : "t.archived = 0 AND t.status != 'complete'"}
    ${includeSpecial ? '' : 'AND COALESCE(t.is_sporadic, 0) = 0 AND COALESCE(t.is_long_term_goal, 0) = 0'} AND
    (t.created_by = ? OR (t.group_id IS NOT NULL AND EXISTS
      (SELECT 1 FROM task_assignees ta JOIN group_members gm ON gm.user_id = ta.user_id
       WHERE ta.task_id = t.id AND ta.user_id = ? AND gm.group_id = t.group_id)))
    ORDER BY t.due_date IS NULL, t.due_date, t.created_at, t.id`).all(userId, userId) as AlexaTask[];
}

export interface AlexaSubtask { id: string; title: string; completed: number; sort_order: number; created_at: number }
export function pendingSubtasks(userId: string, taskId: string): AlexaSubtask[] {
  return (readTaskSubtasks(userId, taskId) as AlexaSubtask[])
    .filter(s => !s.completed);
}

export function accessibleOutstandingTask(userId: string, taskId: string): AlexaTask | undefined {
  const task = accessibleTask(userId, taskId);
  return task && !task.archived && task.status !== 'complete' ? task : undefined;
}

export function accessibleTask(userId: string, taskId: string): AlexaTask | undefined {
  const task = db.prepare(`${taskSelectionQuery} WHERE t.id = ?`).get(taskId) as AlexaTask | undefined;
  return task && hasTaskAccess(task, userId) ? task : undefined;
}

export { dateInZone } from './alexa-dates';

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
