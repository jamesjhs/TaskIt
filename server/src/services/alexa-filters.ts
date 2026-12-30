import db from '../db';
import { AlexaTask, dateInZone } from './alexa-tasks';
import { normaliseName } from './alexa-selection';

export interface TaskFilters { view: 'all' | 'today' | 'overdue'; groupId?: string; typeId?: string }
export interface FilterOption { id: string; name: string; label: string }
export interface FilterRequest { filters: TaskFilters; groupName?: string; typeName?: string }
export interface FilterPicker { kind: 'group' | 'type'; items: FilterOption[]; offset: number; request: FilterRequest }
export const defaultFilters = (): TaskFilters => ({ view: 'all' });

// Same visibility as the web type picker; no task assignment is implied by these options.
export function filterOptions(userId: string, kind: 'group' | 'type'): FilterOption[] {
  if (kind === 'group') return db.prepare(`SELECT g.id, g.name, g.name || ' group' AS label FROM groups g
    WHERE g.created_by = ? OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?)
    ORDER BY g.name, g.id`).all(userId, userId) as FilterOption[];
  return db.prepare(`SELECT tt.id, tt.name, tt.name || ', ' || CASE WHEN tt.group_id IS NOT NULL
    THEN COALESCE(g.name, 'Unnamed') || ' group' WHEN tt.created_by IS NULL THEN 'shared type' ELSE 'personal type' END AS label
    FROM task_types tt LEFT JOIN groups g ON g.id = tt.group_id
    WHERE COALESCE(tt.archived, 0) = 0 AND ((tt.group_id IS NULL AND (tt.created_by IS NULL OR tt.created_by = ?))
      OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = tt.group_id AND gm.user_id = ?))
    ORDER BY tt.name, tt.id`).all(userId, userId) as FilterOption[];
}
export function filtersAvailable(userId: string, filters: TaskFilters): boolean {
  return (!filters.groupId || filters.groupId === '__personal__' || filterOptions(userId, 'group').some(o => o.id === filters.groupId)) &&
    (!filters.typeId || filterOptions(userId, 'type').some(o => o.id === filters.typeId));
}
export function taskMatchesFilters(task: AlexaTask, filters: TaskFilters, zone: string, now = Date.now()): boolean {
  if (task.is_sporadic || task.is_long_term_goal || task.archived || task.status === 'complete') return false;
  if (filters.groupId === '__personal__' ? !!task.group_id : filters.groupId && task.group_id !== filters.groupId) return false;
  if (filters.typeId && task.type_id !== filters.typeId) return false;
  if (filters.view === 'all') return true;
  if (task.due_date == null) return false;
  const dueDay = dateInZone(task.due_date, zone), today = dateInZone(now, zone);
  // The website has calendar-day deadlines, with no separate precise-time flag.
  return filters.view === 'today' ? dueDay === today : dueDay < today;
}
export function filterSummary(userId: string, filters: TaskFilters, zone: string): string {
  const group = filters.groupId === '__personal__' ? 'personal tasks' : filters.groupId ?
    (filterOptions(userId, 'group').find(o => o.id === filters.groupId)?.label || 'unavailable group') : 'all groups and personal tasks';
  const type = filters.typeId ? filterOptions(userId, 'type').find(o => o.id === filters.typeId)?.label || 'unavailable type' : 'all task types';
  return `${filters.view === 'all' ? 'All outstanding' : filters.view === 'today' ? 'Due today' : 'Overdue'}; ${group}; ${type}; ${zone}`;
}

// An explicit, predictable grammar; names are resolved exactly against permitted records below.
export function parseFilterExpression(expression: string, previous: TaskFilters): FilterRequest | undefined {
  let value = normaliseName(expression).replace(/[.!?]+$/, '').replace(/^show\s+/, '');
  const filters = { ...previous };
  if (/^(?:only )?(?:my )?personal tasks$/.test(value)) return { filters: { ...filters, groupId: '__personal__' } };
  const groupOnly = /^(?:tasks )?for (?:my )?(.+?)(?: group)?$/.exec(value);
  if (groupOnly) return { filters, groupName: groupOnly[1] };
  const match = /^(?:(today|overdue|all outstanding|all)\s+)?(?:my\s+)?(?:(.+?)\s+)?tasks(?:\s+(?:in|for)\s+(?:my\s+)?(.+?)(?: group)?)?$/.exec(value);
  if (!match) return undefined;
  if (match[1]) filters.view = match[1] === 'today' || match[1] === 'overdue' ? match[1] : 'all';
  return { filters, ...(match[2] ? { typeName: match[2] } : {}), ...(match[3] ? { groupName: match[3] } : {}) };
}
