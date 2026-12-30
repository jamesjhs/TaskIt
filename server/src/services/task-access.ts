import db from '../db';

// Returns true when the requesting user may act on a task. Personal tasks are
// creator-only. Group tasks are visible to their creator and explicitly assigned
// group members; group membership alone is not enough to read another user's task.
export function hasTaskAccess(task: { id?: string; created_by: string; group_id: string | null }, userId: string): boolean {
  if (task.created_by === userId) return true;
  if (task.group_id && task.id) {
    return isGroupTaskAssignee(task, task.id, userId);
  }
  return false;
}

export function isGroupTaskAssignee(task: { group_id: string | null }, taskId: string, userId: string): boolean {
  if (!task.group_id) return false;
  return !!db.prepare(
    `SELECT 1 FROM task_assignees ta JOIN group_members gm ON gm.user_id = ta.user_id
      WHERE ta.task_id = ? AND ta.user_id = ? AND gm.group_id = ?`
  ).get(taskId, userId, task.group_id);
}

