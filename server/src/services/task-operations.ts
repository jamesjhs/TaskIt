import { randomUUID } from 'crypto';
import db from '../db';
import { hasTaskAccess } from './task-access';
import { transitionTaskStatus } from './task-transitions';
import { awardTaskXp, awardFreezeCredit, checkAndGrantAchievements, awardEventXp,
  LootDropResult, withGamificationTransaction, getXpEventValue } from './gamification';

export class TaskOperationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const ALLOWED_STATUSES = new Set(['not_started', 'started', 'complete']);
const ALLOWED_START_LIMITS = new Set([5, 10, 15, 60]);
export interface TaskNote { id: string; note: string; created_at: number; username: string }

// Bounded cursor read for voice/touch. Web's existing full-history response is
// unchanged. IDs are scoped to this parent before deriving a cursor.
export function readTaskNotePage(userId: string, taskId: string, noteId?: string,
    direction: 'current' | 'first' | 'next' | 'previous' = 'current') {
  return db.transaction(() => {
    const task = db.prepare('SELECT id, created_by, group_id FROM tasks WHERE id = ?').get(taskId) as
      { id: string; created_by: string; group_id: string | null } | undefined;
    if (!task || !hasTaskAccess(task, userId)) throw new TaskOperationError(404, 'Task unavailable');
    const reference = noteId ? db.prepare('SELECT id, created_at FROM task_notes WHERE task_id = ? AND id = ?')
      .get(taskId, noteId) as { id: string; created_at: number } | undefined : undefined;
    if (noteId && !reference) throw new TaskOperationError(409, 'Notes changed');
    const adjacent = reference && (direction === 'next' || direction === 'previous');
    const operator = direction === 'previous' ? '<' : '>';
    const order = direction === 'previous' ? 'DESC' : 'ASC';
    const where = adjacent ? `AND (tn.created_at, tn.id) ${operator} (?, ?)` : reference && direction !== 'first' ? 'AND tn.id = ?' : '';
    const values = adjacent ? [reference!.created_at, reference!.id] : reference && direction !== 'first' ? [reference.id] : [];
    const note = db.prepare(`SELECT tn.id, tn.note, tn.created_at, u.username FROM task_notes tn
      JOIN users u ON u.id = tn.user_id WHERE tn.task_id = ? ${where}
      ORDER BY tn.created_at ${order}, tn.id ${order} LIMIT 1`).get(taskId, ...values) as TaskNote | undefined;
    const exists = (op: '<' | '>') => !!note && !!db.prepare(`SELECT 1 FROM task_notes
      WHERE task_id = ? AND (created_at, id) ${op} (?, ?) LIMIT 1`).get(taskId, note.created_at, note.id);
    return { note, hasPrevious: exists('<'), hasNext: exists('>') };
  })();
}
function formatDueDate(ms: number | null | undefined): string {
  return ms == null ? '(no date)' : new Date(ms).toISOString().split('T')[0];
}

export function readTaskNotes(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {

    // Check access: creator, or explicit group task assignee.
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null }
      | undefined;

    if (!task) {
      throw new TaskOperationError(404, 'Task not found');
    }

    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const notes = db.prepare(`
      SELECT tn.id, tn.note, tn.created_at, u.username
      FROM task_notes tn
      JOIN users u ON u.id = tn.user_id
      WHERE tn.task_id = ?
      ORDER BY tn.created_at ASC
    `).all(taskId);

    return notes;
  })();
}

export function appendTaskNote(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {
    const { note } = body;

    if (!note || typeof note !== 'string' || !note.trim()) {
      throw new TaskOperationError(400, 'note is required');
    }

    if (note.length > 5000) {
      throw new TaskOperationError(400, 'note must not exceed 5000 characters');
    }

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null }
      | undefined;

    if (!task) {
      throw new TaskOperationError(404, 'Task not found');
    }

    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const id = randomUUID();
    const now = Date.now();

    db.prepare(
      'INSERT INTO task_notes (id, task_id, user_id, note, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, taskId, userId, note.trim(), now);

    // Check note-related achievements (e.g. 'detail_oriented')
    try {
      checkAndGrantAchievements(userId);
    } catch (gamErr) {
      console.error('[gamification] Error processing note creation:', gamErr);
    }

    const created = db.prepare(`
      SELECT tn.id, tn.note, tn.created_at, u.username
      FROM task_notes tn
      JOIN users u ON u.id = tn.user_id
      WHERE tn.id = ?
    `).get(id);

    return created;
  })();
}

export function readTaskSubtasks(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {

    const task = db.prepare('SELECT id, created_by, group_id FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null }
      | undefined;

    if (!task) { throw new TaskOperationError(404, 'Task not found'); }

    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const subtasks = db.prepare(
      'SELECT id, title, completed, completed_by, completed_at, sort_order, created_at FROM task_subtasks WHERE task_id = ? ORDER BY sort_order ASC, created_at ASC'
    ).all(taskId);

    return subtasks;
  })();
}

export function appendTaskSubtask(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {
    const { title } = body;

    if (!title || typeof title !== 'string' || !title.trim()) {
      throw new TaskOperationError(400, 'title is required');
    }

    if (title.length > 255) {
      throw new TaskOperationError(400, 'title must not exceed 255 characters');
    }

    const task = db.prepare('SELECT id, created_by, group_id FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null }
      | undefined;

    if (!task) { throw new TaskOperationError(404, 'Task not found'); }

    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    // Limit to 50 sub-tasks per task
    const count = (db.prepare('SELECT COUNT(*) AS cnt FROM task_subtasks WHERE task_id = ?').get(taskId) as { cnt: number }).cnt;
    if (count >= 50) {
      throw new TaskOperationError(400, 'A task cannot have more than 50 sub-tasks');
    }

    const id = randomUUID();
    const now = Date.now();
    // Deletions can leave gaps; count is not necessarily after the final item.
    const sortOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM task_subtasks WHERE task_id = ?')
      .get(taskId) as { next: number }).next;

    db.prepare(
      'INSERT INTO task_subtasks (id, task_id, title, completed, sort_order, created_at) VALUES (?, ?, ?, 0, ?, ?)'
    ).run(id, taskId, title.trim(), sortOrder, now);

    const created = db.prepare(
      'SELECT id, title, completed, completed_by, completed_at, sort_order, created_at FROM task_subtasks WHERE id = ?'
    ).get(id);

    return created;
  })();
}

export function updateTaskSubtask(userId: string, taskId: string, body: Record<string, any> = {}, subId: string) {
  return db.transaction(() => {

    const task = db.prepare('SELECT id, created_by, group_id, status FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null; status: string }
      | undefined;

    if (!task) { throw new TaskOperationError(404, 'Task not found'); }

    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const subtask = db.prepare(
      'SELECT id, task_id, completed, xp_claimed FROM task_subtasks WHERE id = ? AND task_id = ?'
    ).get(subId, taskId) as { id: string; task_id: string; completed: number; xp_claimed: number } | undefined;

    if (!subtask) { throw new TaskOperationError(404, 'Sub-task not found'); }

    const { title, completed } = body;
    const setClauses: string[] = [];
    const vals: (string | number | null)[] = [];
    const now = Date.now();

    if (title !== undefined) {
      if (typeof title !== 'string' || !title.trim() || title.length > 255) {
        throw new TaskOperationError(400, 'title must be between 1 and 255 characters');
      }
      setClauses.push('title = ?'); vals.push(title.trim());
    }

    const wasCompleted = subtask.completed === 1;
    let justCompleted = false;

    if (completed !== undefined) {
      const completedBool = completed === true || completed === 1;
      setClauses.push('completed = ?'); vals.push(completedBool ? 1 : 0);
      if (completedBool) {
        setClauses.push('completed_by = ?'); vals.push(userId);
        setClauses.push('completed_at = ?'); vals.push(now);
        justCompleted = !wasCompleted;
      } else {
        setClauses.push('completed_by = ?'); vals.push(null);
        setClauses.push('completed_at = ?'); vals.push(null);
      }
    }

    if (setClauses.length === 0) {
      throw new TaskOperationError(400, 'Nothing to update');
    }

    const awardedXp = withGamificationTransaction(userId, () => {
      vals.push(subId);
      db.prepare(`UPDATE task_subtasks SET ${setClauses.join(', ')} WHERE id = ?`).run(...vals);
      if (justCompleted && task.status === 'not_started') {
        transitionTaskStatus(taskId, userId, 'started');
      }
      if (!justCompleted || subtask.xp_claimed) return 0;
      const reward = awardEventXp(userId, 'complete_subtask');
      db.prepare('UPDATE task_subtasks SET xp_claimed = 1 WHERE id = ?').run(subId);
      return reward ? getXpEventValue('complete_subtask') : 0;
    });

    const updated = db.prepare(
      'SELECT id, title, completed, completed_by, completed_at, sort_order, created_at FROM task_subtasks WHERE id = ?'
    ).get(subId);

    // Refresh the parent task status for the response
    const updatedTask = db.prepare(
      `SELECT t.*, tt.name AS type_name FROM tasks t JOIN task_types tt ON tt.id = t.type_id WHERE t.id = ?`
    ).get(taskId) as Record<string, unknown>;

    return { subtask: updated, task: { ...updatedTask, archived: updatedTask.archived === 1 }, awardedXp };
  })();
}

export function completeSporadicTask(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
      | {
          id: string;
          is_sporadic: number;
          created_by: string;
          group_id: string | null;
          type_id: string;
          xp_multiplier: number;
        }
      | undefined;

    if (!task) {
      throw new TaskOperationError(404, 'Task not found');
    }

    if (task.is_sporadic !== 1) {
      throw new TaskOperationError(400, 'Task is not sporadic');
    }

    // Allow creator or explicit group-task assignee only
    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const now = Date.now();

    // Reset status to 'not_started' and update last_completed_at
    const updateTx = db.transaction(() => {
      db.prepare(
        'UPDATE tasks SET status = ?, last_completed_at = ?, updated_at = ?, completed_at = ?, completed_by = ? WHERE id = ?'
      ).run('not_started', now, now, now, userId, taskId);

      // Log to task_history
      db.prepare(
        'INSERT INTO task_history (id, task_id, user_id, action, timestamp) VALUES (?, ?, ?, ?, ?)'
      ).run(randomUUID(), taskId, userId, 'completed_sporadic', now);
    });

    updateTx();

    // Award XP and check achievements (same as regular task completion)
    let lootDrop: LootDropResult | null = null;
    try {
      const xpResult = awardTaskXp(userId, task.type_id, task.xp_multiplier ?? 1.0);
      if (xpResult) lootDrop = xpResult.drop;
      awardFreezeCredit(userId);
      checkAndGrantAchievements(userId);
    } catch (gamErr) {
      console.error('[gamification] Error processing sporadic task completion:', gamErr);
    }

    const updated = db.prepare(`
      SELECT t.*, tt.name AS type_name
      FROM tasks t
      JOIN task_types tt ON tt.id = t.type_id
      WHERE t.id = ?
    `).get(taskId) as Record<string, unknown>;

    const response: Record<string, unknown> = { ...updated, archived: updated.archived === 1, is_sporadic: updated.is_sporadic === 1 };
    if (lootDrop) response.drop = lootDrop;
    return response;
  })();
}

export function deferTask(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null; due_date: number | null }
      | undefined;

    if (!task) {
      throw new TaskOperationError(404, 'Task not found');
    }

    // Allow creator or explicit group-task assignee to defer.
    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const { dueDate } = body;
    const oldDueDate = task.due_date;
    // Normalise to number|null so the strict equality comparison is reliable
    // regardless of whether the client sent a number or a numeric string.
    const newDueDate: number | null = dueDate !== undefined ? (dueDate ? Number(dueDate) : null) : null;
    const deferNow = Date.now();

    const deferTx = db.transaction(() => {
      db.prepare('UPDATE tasks SET due_date = ?, updated_at = ? WHERE id = ?').run(
        newDueDate, deferNow, taskId
      );

      // Audit trail: insert a system note if the due_date has actually changed
      if (newDueDate !== oldDueDate) {
        db.prepare(
          'INSERT INTO task_notes (id, task_id, user_id, note, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(
          randomUUID(), taskId, userId,
          `System: Deadline deferred from ${formatDueDate(oldDueDate)} to ${formatDueDate(newDueDate)}`,
          deferNow
        );
      }
    });
    deferTx();

    const updated = db.prepare(`
      SELECT t.*, tt.name AS type_name
      FROM tasks t
      JOIN task_types tt ON tt.id = t.type_id
      WHERE t.id = ?
    `).get(taskId) as Record<string, unknown>;

    const assignees = db.prepare(`
      SELECT u.id, u.username, u.email
      FROM task_assignees ta
      JOIN users u ON u.id = ta.user_id
      WHERE ta.task_id = ?
    `).all(taskId);

    return { ...updated, archived: updated.archived === 1, assignees };
  })();
}

export function changeTaskStatus(userId: string, taskId: string, body: Record<string, any> = {}) {
  return db.transaction(() => {
    const { status, timeLimitMinutes } = body;

    if (!status || !ALLOWED_STATUSES.has(status)) {
      throw new TaskOperationError(400, 'status must be one of: not_started, started, complete');
    }

    let resolvedTimeLimitMinutes: number | null = null;
    if (status === 'started' && timeLimitMinutes != null) {
      const parsedLimit = parseInt(String(timeLimitMinutes), 10);
      if (!Number.isInteger(parsedLimit) || !ALLOWED_START_LIMITS.has(parsedLimit)) {
        throw new TaskOperationError(400, 'timeLimitMinutes must be one of: 5, 10, 15, 60');
      }
      resolvedTimeLimitMinutes = parsedLimit;
    }

    const task = db.prepare('SELECT id, created_by, group_id FROM tasks WHERE id = ?').get(taskId) as
      | { id: string; created_by: string; group_id: string | null }
      | undefined;

    if (!task) {
      throw new TaskOperationError(404, 'Task not found');
    }

    // Personal tasks remain creator-only; explicitly assigned group members may update status.
    if (!hasTaskAccess(task, userId)) {
      throw new TaskOperationError(403, 'Not authorized');
    }

    const transitionResult = transitionTaskStatus(taskId, userId, status,
      timeLimitMinutes === undefined ? undefined : resolvedTimeLimitMinutes);

    const updated = db.prepare(`
      SELECT t.*, tt.name AS type_name
      FROM tasks t
      JOIN task_types tt ON tt.id = t.type_id
      WHERE t.id = ?
    `).get(taskId) as Record<string, unknown>;

    return { ...updated, archived: updated.archived === 1, ...transitionResult };
  })();
}


// Shared web/Alexa sporadic visibility and ordering.
export function readSporadicTasks(userId: string) {
  return db.prepare(`
    SELECT t.*, tt.name AS type_name,
      u.username AS created_by_username,
      g.name AS group_name
    FROM tasks t
    JOIN task_types tt ON tt.id = t.type_id
    JOIN users u ON u.id = t.created_by
    LEFT JOIN groups g ON g.id = t.group_id
    WHERE t.is_sporadic = 1 AND t.archived = 0
      AND (
        t.created_by = ?
        OR (t.group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM task_assignees ta JOIN group_members gm ON gm.user_id = ta.user_id WHERE ta.task_id = t.id AND ta.user_id = ? AND gm.group_id = t.group_id
        ))
      )
    ORDER BY t.last_completed_at ASC NULLS FIRST, t.created_at ASC
  `).all(userId, userId) as Array<Record<string, unknown>>;
}

export function readSporadicHistory(userId: string, taskId: string) {
  const task = db.prepare('SELECT id, created_by, group_id, is_sporadic, archived FROM tasks WHERE id = ?').get(taskId) as
    { id: string; created_by: string; group_id: string | null; is_sporadic: number; archived: number } | undefined;
  if (!task || !task.is_sporadic || task.archived || !hasTaskAccess(task, userId)) throw new TaskOperationError(404, 'Task unavailable');
  return db.prepare("SELECT id, timestamp FROM task_history WHERE task_id = ? AND action = 'completed_sporadic' ORDER BY timestamp DESC, id DESC LIMIT 30")
    .all(taskId) as Array<{ id: string; timestamp: number }>;
}

// Matches the website: all non-archived goals, including complete goals, oldest first.
export function readLongTermGoals(userId: string) {
  return db.prepare(`
    SELECT t.*, tt.name AS type_name,
      u.username AS created_by_username,
      g.name AS group_name
    FROM tasks t
    JOIN task_types tt ON tt.id = t.type_id
    JOIN users u ON u.id = t.created_by
    LEFT JOIN groups g ON g.id = t.group_id
    WHERE t.is_long_term_goal = 1 AND t.archived = 0
      AND (
        t.created_by = ?
        OR (t.group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM task_assignees ta JOIN group_members gm ON gm.user_id = ta.user_id WHERE ta.task_id = t.id AND ta.user_id = ? AND gm.group_id = t.group_id
        ))
      )
    ORDER BY t.created_at ASC
  `).all(userId, userId) as Array<Record<string, unknown>>;
}
