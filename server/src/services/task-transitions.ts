import { reminderSuccessor } from './alexa-reminders';
import { randomUUID } from 'crypto';
import db from '../db';
import {
  awardTaskXp, awardFreezeCredit, consumeFreezeCredit, checkAndGrantAchievements,
  computeNewStreakValues, withGamificationTransaction, LootDropResult,
} from './gamification';

export type TaskStatus = 'not_started' | 'started' | 'complete';
interface Task {
  id: string; title: string; details: string | null; type_id: string; created_by: string;
  group_id: string | null; status: TaskStatus; archived: number; created_at: number;
  due_date: number | null; recur_interval: number | null; recur_unit: string | null;
  recurrence_spawned: number; xp_claimed: number; xp_multiplier: number;
  started_at: number | null; time_limit_expires_at: number | null;
  notify_email: number; notify_7day: number; notify_1day: number; notify_onday: number;
  notify_popup_7day: number; notify_popup_1day: number; notify_popup_onday: number;
  streak_current: number; streak_longest: number; streak_frozen: number;
}

export function computeNextDue(dueDateMs: number, interval: number, unit: string): number {
  const date = new Date(dueDateMs);
  switch (unit) {
    case 'days': date.setDate(date.getDate() + interval); break;
    case 'weeks': date.setDate(date.getDate() + interval * 7); break;
    case 'months': date.setMonth(date.getMonth() + interval); break;
    case 'years': date.setFullYear(date.getFullYear() + interval); break;
    default: throw new Error(`Invalid recur_unit: ${unit}`);
  }
  return date.getTime();
}

// The caller owns the transaction, including the action that consumes this occurrence.
// The durable flag survives reopen/archive/delete cycles and successor deletion.
export function spawnNextOccurrence(taskId: string, now: number, streak?: { newStreak: number; newLongest: number }): string | null {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Task;
  if (!task.recur_interval || !task.recur_unit || task.recurrence_spawned) return null;
  const nextDue = computeNextDue(task.due_date ?? now, task.recur_interval, task.recur_unit);
  const id = randomUUID();
  db.prepare(`
    INSERT INTO tasks (id, title, details, type_id, status, created_by, group_id, archived,
      created_at, updated_at, due_date, original_due_date, recur_interval, recur_unit,
      notify_email, notify_7day, notify_1day, notify_onday,
      notify_popup_7day, notify_popup_1day, notify_popup_onday,
      streak_current, streak_longest, streak_frozen, xp_multiplier)
    VALUES (?, ?, ?, ?, 'not_started', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, task.title, task.details, task.type_id, task.created_by, task.group_id,
    now, now, nextDue, nextDue, task.recur_interval, task.recur_unit,
    task.notify_email, task.notify_7day, task.notify_1day, task.notify_onday,
    task.notify_popup_7day, task.notify_popup_1day, task.notify_popup_onday,
    streak?.newStreak ?? 0, streak?.newLongest ?? 0, task.xp_multiplier);
  db.prepare(`INSERT INTO task_assignees (task_id, user_id)
    SELECT ?, user_id FROM task_assignees WHERE task_id = ?`).run(id, taskId);
  const subtasks = db.prepare('SELECT title, sort_order FROM task_subtasks WHERE task_id = ?').all(taskId) as Array<{ title: string; sort_order: number }>;
  const insert = db.prepare('INSERT INTO task_subtasks (id, task_id, title, completed, sort_order, created_at) VALUES (?, ?, ?, 0, ?, ?)');
  for (const subtask of subtasks) insert.run(randomUUID(), id, subtask.title, subtask.sort_order, now);
  db.prepare('UPDATE tasks SET recurrence_spawned = 1 WHERE id = ?').run(taskId);
  reminderSuccessor(taskId, id);
  return id;
}

export function transitionTaskStatus(taskId: string, userId: string, status: TaskStatus, timeLimitMinutes?: number | null) {
  return withGamificationTransaction(userId, () => {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Task;
    const result: { drop: LootDropResult | null; doubleXpAwarded: boolean; nextOccurrenceId: string | null } = { drop: null, doubleXpAwarded: false, nextOccurrenceId: null };
    // Ordinary edits that include the existing status must preserve timestamps and timers.
    if (task.status === status && (status !== 'started' || timeLimitMinutes === undefined)) return result;
    const now = Date.now();
    if (status !== 'complete') {
      db.prepare(`UPDATE tasks SET status = ?, updated_at = ?, completed_at = NULL,
        completed_by = NULL, started_at = ?, time_limit_expires_at = ? WHERE id = ?`)
        .run(status, now, status === 'started' ? now : null,
          status === 'started' && timeLimitMinutes ? now + timeLimitMinutes * 60000 : null, taskId);
      return result;
    }
    const timed = task.started_at != null && task.time_limit_expires_at != null && now <= task.time_limit_expires_at;
    const eligible = task.xp_claimed === 0 && (task.recur_interval != null || now - task.created_at >= 20000);
    db.prepare(`UPDATE tasks SET status = 'complete', archived = 1, updated_at = ?,
      completed_at = ?, completed_by = ?, started_at = NULL, time_limit_expires_at = NULL WHERE id = ?`)
      .run(now, now, userId, taskId);
    let freezeConsumed = false;
    if (task.recur_interval && task.recur_unit && !task.recurrence_spawned) {
      const streak = computeNewStreakValues(task.streak_current, task.streak_longest, !!task.streak_frozen, now, task.due_date);
      result.nextOccurrenceId = spawnNextOccurrence(taskId, now, streak);
      freezeConsumed = streak.freezeConsumed;
    }
    if (eligible) {
      const reward = awardTaskXp(userId, task.type_id, task.xp_multiplier * (timed ? 2 : 1));
      result.drop = reward?.drop ?? null;
      result.doubleXpAwarded = !!reward && timed;
      db.prepare('UPDATE tasks SET xp_claimed = 1 WHERE id = ?').run(taskId);
      awardFreezeCredit(userId);
    }
    if (freezeConsumed) consumeFreezeCredit(userId);
    checkAndGrantAchievements(userId);
    return result;
  });
}
