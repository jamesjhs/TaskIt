import { randomUUID } from 'crypto';
import { TaskDraft } from './alexa-tasks';
import { ChoiceList } from './alexa-selection';
import type { TaskFilters, FilterPicker } from './alexa-filters';

export type Stage = 'title' | 'date' | 'repeat' | 'interval' | 'subtasks' | 'subtask' | 'confirm' | 'reminderTime' | 'reminderConfirm' | 'existingSubtaskTitle' | 'existingSubtaskConfirm' | 'completeConfirm';
export type CompletionAction = { kind: 'completeTask' | 'completeSubtask'; id: string; taskId: string; revision: string; subtaskId?: string; subtaskRevision?: string };
export type PendingAction = { kind: 'create'; id: string } | { kind: 'reminder'; id: string; taskId: string; dueDate: number }
  | { kind: 'appendSubtask'; id: string; taskId: string; revision: string; title: string } | CompletionAction;
export interface AlexaDialogue {
  userId: string;
  interactionId: string;
  stage?: Stage;
  draft?: TaskDraft;
  selectedTask?: { id: string; dueDate: number | null; revision?: string };
  selectedSubtask?: { id: string; taskId: string; revision?: string };
  choices?: ChoiceList;
  backChoices?: ChoiceList;
  filters?: TaskFilters;
  filterPicker?: FilterPicker;
  subtaskDraft?: { taskId: string; revision: string; title?: string };
  completionSubtaskName?: string;
  // Collection context is scoped to the selected parent and current dialogue.
  collection?: { kind: 'note' | 'subtask'; taskId: string };
  results?: { taskIds: string[]; offset: number; filters: { kind: 'outstanding' } };
  pendingAction?: PendingAction;
  confirmation?: { actionId: string };
  presentation?: { token: string; actions: string[] };
  listOffset?: number;
  subtaskId?: string;
  subtaskOffset?: number;
  reminder?: { taskId: string; timestamp: number; timeZone: string; dueDate: number; targetRevision?: string };
  reminderTaskId?: string;
  lastSpeech?: string;
}

export function newDialogue(userId: string): AlexaDialogue {
  return { userId, interactionId: randomUUID() };
}

export function clearDialogue(state: AlexaDialogue): void {
  const fresh = newDialogue(state.userId);
  for (const key of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[key];
  Object.assign(state, fresh);
}

export function dialoguePrompt(state: AlexaDialogue): string {
  if (state.stage === 'completeConfirm') return 'Say yes to complete this item, or no to cancel. Completion does not update existing Alexa reminders.';
  if (state.selectedSubtask) return 'Say complete this subtask, back for the checklist, or cancel.';
  if (state.stage === 'existingSubtaskTitle') return 'Say subtask followed by its title, or cancel to discard the addition.';
  if (state.stage === 'existingSubtaskConfirm') return 'Say yes to add this subtask, no to discard it, or subtask followed by a corrected title.';
  if (state.filterPicker) return 'Choose a filter number on this page or a unique label. Say next, previous, back, repeat or cancel.';
  if (state.choices?.kind === 'tasks' && state.choices.filters && !state.choices.items.length) return 'Say all outstanding tasks, choose groups, choose task types, clear the filters, or cancel.';
  if (state.choices && !state.selectedSubtask) return state.choices.kind === 'subtasks' ?
    'Choose a checklist item on this page, say complete the first subtask, open subtask followed by its name, or add another subtask. Say next, back, repeat or cancel.' :
    'Choose a number, group or task type on this page, or say complete the first task. Say next, back, repeat or cancel.';
  if (state.collection?.kind === 'note') return 'Say note followed by the note text, or cancel to discard it.';
  if (state.collection?.kind === 'subtask') return 'Say subtask followed by its title, or cancel.';
  switch (state.stage) {
    case 'title': return 'Say called followed by the task title, or cancel.';
    case 'date': return 'Say due followed by a date, or no for no due date.';
    case 'repeat': return 'Should this task repeat? Say yes or no.';
    case 'interval': return 'Say repeat every two weeks, for example, or cancel.';
    case 'subtasks': return 'Would you like a subtask? Say yes or no.';
    case 'subtask': return 'Say subtask followed by its title, or cancel.';
    case 'confirm': return 'Say yes to create this task, or no to discard it.';
    case 'reminderTime': return 'Say at nine A M, for example, or cancel.';
    case 'reminderConfirm': return 'Say yes to set this one reminder, or no to cancel.';
    default: return state.selectedTask ? 'Ask for subtasks, say back for your list, or cancel.' :
      'Ask for your tasks, create a task, or say cancel.';
  }
}
