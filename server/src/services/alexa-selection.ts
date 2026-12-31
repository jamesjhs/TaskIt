import { createHash } from 'crypto';
import { AlexaSubtask, AlexaTask } from './alexa-tasks';
import type { TaskFilters } from './alexa-filters';
import { lastDoneLabel } from './alexa-rescheduling';
import { relativeDueDate, dateInZone } from './alexa-dates';

export const SELECTION_PAGE_SIZE = 3;
export const MAX_SELECTION_RESULTS = 30;
export type TaskSelectionPurpose = 'open' | 'subtasks' | 'reminder' | 'addSubtask' | 'completeTask' | 'completeSubtaskParent' | 'startTask' | 'changeDate' | 'sporadic' | 'sporadicDone' | 'sporadicHistory' | 'notes' | 'addNote' | 'goal' | 'cancelReminder';
export interface Choice {
  id: string; revision: string; title: string; context: string[]; label: string; speechLabel: string;
}
export type ChoiceList = {
  kind: 'tasks'; purpose: TaskSelectionPurpose; items: Choice[]; offset: number;
  truncated: boolean; source: 'search' | 'browse';
  filters?: TaskFilters; day?: string; zone?: string; total?: number;
} | {
  kind: 'subtasks'; purpose: 'openSubtask' | 'completeSubtask'; parent: { id: string; revision: string };
  items: Choice[]; offset: number; truncated: boolean; source: 'search' | 'browse';
};

export const normaliseName = (value: string): string => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-GB');

// Budget by escaped SSML size so even markup-like titles leave every page item audible.
export function speechPreview(value: string, budget = 180): string {
  let used = 0, text = '';
  for (const character of value) {
    const cost = ({ '&': 5, '<': 4, '>': 4, '"': 6, "'": 6 } as Record<string, number>)[character] || character.length;
    if (used + cost > budget) return text + '...';
    used += cost; text += character;
  }
  return text;
}

// Whole phrases only: no edit-distance guesses, substring fragments or ranking-based writes.
export function nameMatches<T extends { title: string }>(items: T[], name: string): { matches: T[]; exact: boolean } {
  const query = normaliseName(name);
  if (!query) return { matches: [], exact: false };
  const exact = items.filter(item => normaliseName(item.title) === query);
  if (exact.length) return { matches: exact, exact: true };
  return { matches: query.length < 2 ? [] : items.filter(item =>
    ` ${normaliseName(item.title)} `.includes(` ${query} `)), exact: false };
}

export function taskRevision(task: AlexaTask): string {
  return JSON.stringify([task.title, task.due_date, task.recur_interval, task.recur_unit, task.status, task.archived, task.updated_at, createHash('sha256').update(task.details || '').digest('hex'),
    task.created_by, task.group_id, task.group_name, task.type_id, task.type_name,
    task.is_sporadic, task.is_long_term_goal, task.assignment_key, task.started_at, task.time_limit_expires_at, task.original_due_date, task.last_completed_at, task.sporadic_history_count]);
}
export const subtaskRevision = (item: AlexaSubtask): string => JSON.stringify([
  item.title, item.completed, item.sort_order, item.created_at,
]);

export function taskChoice(task: AlexaTask, timeZone: string): Choice {
  const group = task.group_id ? `${task.group_name || 'Unnamed'} group` : 'personal';
  const kind = task.is_sporadic ? 'sporadic task' : task.is_long_term_goal ? 'long-term goal' : 'task';
  const date = task.is_sporadic ? lastDoneLabel(task.last_completed_at, timeZone) : relativeDueDate(task.due_date, timeZone);
  return { id: task.id, revision: taskRevision(task), title: task.title,
    context: [task.title, group, ...(task.group_id ? [task.group_name || 'Unnamed'] : []), task.type_name, kind, date,
      ...(task.is_sporadic ? ['sporadic'] : task.is_long_term_goal ? ['goal', 'long term goal'] : []),
      ...(task.archived ? ['archived'] : task.status === 'complete' ? ['complete', 'completed'] : [])],
    label: `${task.title}, ${group}, ${task.type_name}, ${kind}, ${date}${task.archived ? ', archived' : task.status === 'complete' ? ', complete' : ''}`,
    speechLabel: `${speechPreview(task.title)}, ${speechPreview(group, 120)}, ${speechPreview(task.type_name, 80)}, ${kind}, ${date}${task.archived ? ', archived' : task.status === 'complete' ? ', complete' : ''}` };
}

export function taskChoices(tasks: AlexaTask[], purpose: TaskSelectionPurpose, timeZone: string, source: 'search' | 'browse'): ChoiceList {
  return { kind: 'tasks', purpose, items: tasks.slice(0, MAX_SELECTION_RESULTS).map(t => taskChoice(t, timeZone)),
    offset: 0, truncated: tasks.length > MAX_SELECTION_RESULTS, source, zone: timeZone, day: dateInZone(Date.now(), timeZone) };
}

export function subtaskChoices(parent: AlexaTask, items: AlexaSubtask[], source: 'search' | 'browse', purpose: 'openSubtask' | 'completeSubtask' = 'openSubtask'): ChoiceList {
  return { kind: 'subtasks', purpose, parent: { id: parent.id, revision: taskRevision(parent) },
    items: items.slice(0, MAX_SELECTION_RESULTS).map(item => ({ id: item.id, revision: subtaskRevision(item),
      title: item.title, context: [item.title, `checklist item ${item.sort_order + 1}`],
      label: `${item.title}, checklist item ${item.sort_order + 1}${item.completed ? ', already complete' : ''}`,
      speechLabel: `${speechPreview(item.title)}, checklist item ${item.sort_order + 1}${item.completed ? ', already complete' : ''}` })), offset: 0,
    truncated: items.length > MAX_SELECTION_RESULTS, source };
}

export function ordinalIndex(value: string): number | undefined {
  const ordinal = normaliseName(value).replace(/^(?:the|number|item)\s+/, '').replace(/\s+(?:one|item)$/, '');
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
  const word = words.indexOf(ordinal);
  if (word >= 0) return word;
  if (!/^\d+(?:st|nd|rd|th)?$/.test(ordinal)) return undefined;
  const number = Number(ordinal.replace(/(?:st|nd|rd|th)$/, ''));
  return Number.isSafeInteger(number) ? number - 1 : undefined;
}

export function contextualChoices(list: ChoiceList, answer: string): Choice[] {
  const context = normaliseName(answer).replace(/^(?:the|choose|select)\s+/, '').replace(/\s+one$/, '');
  return list.items.slice(list.offset, list.offset + SELECTION_PAGE_SIZE)
    .filter(item => item.context.some(value => normaliseName(value) === context));
}
