import { randomUUID } from 'crypto';
import { TaskDraft } from './alexa-tasks';
import { ChoiceList } from './alexa-selection';
import type { DateRequest } from './alexa-rescheduling';
import type { TaskFilters, FilterPicker } from './alexa-filters';

export type Stage = 'title' | 'date' | 'repeat' | 'interval' | 'subtasks' | 'subtask' | 'confirm' | 'reminderTime' | 'reminderConfirm' | 'existingSubtaskTitle' | 'existingSubtaskConfirm' | 'completeConfirm' | 'startConfirm' | 'changeDate' | 'deferBase' | 'dateConfirm' | 'sporadicConfirm' | 'noteText' | 'noteConfirm' | 'reminderManage';
export type CompletionAction = { kind: 'completeTask' | 'completeSubtask'; id: string; taskId: string; revision: string; subtaskId?: string; subtaskRevision?: string };
export type PendingAction = { kind: 'create'; id: string } | { kind: 'reminder'; id: string; taskId: string; dueDate: number }
  | { kind: 'appendSubtask'; id: string; taskId: string; revision: string; title: string } | CompletionAction
  | { kind: 'startTask'; id: string; taskId: string; revision: string; minutes?: number }
  | { kind: 'changeDate'; id: string; taskId: string; revision: string; due: number | null; zone: string; day: string }
  | { kind: 'sporadicDone'; id: string; taskId: string; revision: string }
  | { kind: 'appendNote'; id: string; taskId: string; revision: string; text: string };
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
  startMinutes?: number;
  dateRequest?: DateRequest;
  dateDraft?: { taskId: string; revision: string; zone: string; day: string; request: DateRequest };
  noteDraft?: { taskId: string; revision: string; text?: string };
  notesView?: { taskId: string; revision: string; noteId?: string; noteRevision?: string; part: number; canNext?: boolean; canPrevious?: boolean; canNextNote?: boolean };
  goalView?: { taskId: string; revision: string; part: number; total: number };
  reminderManage?: { taskId: string; revision: string; linkId: string; linkVersion: number; mode: 'sync' | 'future' | 'cancel' };
  lastReminderId?: string;
  reminderStatusOffset?: number;
  sporadicView?: 'detail' | 'history';
  sporadicHistory?: { taskId: string; revision: string; entries: Array<{ id: string; timestamp: number }>; offset: number };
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
  help?: { page: number; returnSpeech?: string };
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
  if (state.help) return 'Say more help for the next topic, previous for the last topic, or resume to return to what you were doing. Stop ends the conversation.';
  if (state.reminderManage) return 'Say yes to confirm the reminder change I named, no to discard it, or repeat to hear the details. Task saving and Amazon reminder status are separate.';
  if (state.goalView) return 'Say next or previous when another description part exists, repeat to hear this part, read the notes or read this goal checklist, or back for goals. Goal changes need the website.';
  if (state.stage === 'noteText') return 'Say note followed by the text, up to 300 characters. I will read the whole draft and ask you to confirm. Cancel discards it.';
  if (state.stage === 'noteConfirm') return 'Say yes to append the draft note I read, no to discard it, repeat to hear the entire draft, or note followed by replacement text. Existing notes stay unchanged.';
  if (state.notesView) return `${state.notesView.canNext ? 'Say next for the next part or note. ' : ''}${state.notesView.canNextNote ? 'Say read the next note to skip to another note. ' : ''}${state.notesView.canPrevious ? 'Say previous for the last page. ' : ''}Say repeat to hear this page, add a note to this task to begin a new draft, or back for the task.`;
  if (state.stage === 'dateConfirm') return 'Say yes to save the named due-date change, no to cancel, or repeat to hear the old and new date again. Only reminders explicitly kept in sync are queued for reconciliation; check reminder status separately.';
  if (state.stage === 'deferBase') return 'Say from today to count from today, or from the due date if this task has a due date. Cancel discards this request.';
  if (state.stage === 'changeDate') return 'Say due followed by a specific day, such as due tomorrow. Say remove this due date to propose removing it, or cancel.';
  if (state.stage === 'sporadicConfirm') return 'Say yes to record another completion of the sporadic task I named, no to cancel, or repeat to hear the confirmation.';
  if (state.sporadicView) return state.sporadicView === 'history' ? 'Say next or previous when another history page exists, repeat to hear this page, or back for the sporadic task.' : 'Say mark this sporadic task done to request a confirmed completion, or read the recent history to hear saved completions. Say back for sporadic tasks.';
  if (state.choices?.kind === 'tasks' && state.choices.purpose === 'goal' && !state.choices.items.length) return 'No long-term goals are available. Add a goal on the TaskWhack website, or say what tasks do I have for ordinary tasks.';
  if (state.choices?.kind === 'tasks' && state.choices.purpose === 'sporadic' && !state.choices.items.length) return 'No sporadic tasks are available. Add one on the TaskWhack website, or say what tasks do I have for ordinary tasks.';
  if (state.stage === 'startConfirm') return 'Nothing has been changed yet. Say yes to start the task I named, no to cancel, or repeat to hear the confirmation. A TaskWhack time limit does not ring an Alexa timer.';
  if (state.stage === 'completeConfirm') return 'Nothing has been changed yet. Say yes to complete the item I named, no to cancel, or repeat to hear the confirmation again. Only reminders explicitly kept in sync are queued for reconciliation; check reminder status separately.';
  if (state.selectedSubtask) return 'You have opened a checklist item. Say back to return to its checklist, or what can I do for more examples.';
  if (state.stage === 'existingSubtaskTitle') return 'Say subtask followed by its title, or cancel to discard the addition.';
  if (state.stage === 'existingSubtaskConfirm') return 'Say yes to add this subtask, no to discard it, or subtask followed by a corrected title.';
  if (state.filterPicker) {
    const p = state.filterPicker;
    if (!p.items.length) return 'There are no available options here. Say back to return to tasks, or clear the filters to start again.';
    return `Choose from the options on this page. For example, say the first one.${p.offset + 3 < p.items.length ? ' Say next for more options.' : ''}${p.offset > 0 ? ' Say previous for the last page.' : ''} Say back to return to your tasks.`;
  }
  if (state.choices && !state.selectedSubtask) {
    const p = state.choices;
    if (!p.items.length) return p.kind === 'subtasks' ? 'This task has no unfinished checklist items. Say back to return to tasks, or what can I do for more examples.' :
      'There are no tasks in this view. Say clear the filters to widen the list, or create a task to add one.';
    return `These numbers refer to this page. Say the first one to choose item one, and I'll guide you through the next step.${p.offset + 3 < p.items.length ? ' Say next for more items.' : ''}${p.offset > 0 ? ' Say previous for the last page.' : ''} Say repeat to hear the choices again, or what can I do for more examples.`;
  }
  if (state.collection?.kind === 'note') return 'Say note followed by the note text, or cancel to discard it.';
  if (state.collection?.kind === 'subtask') return 'Say subtask followed by its title, or cancel.';
  switch (state.stage) {
    case 'title': return 'Say called followed by the task title, or cancel.';
    case 'date': return 'Say due followed by a date, or no for no due date.';
    case 'repeat': return 'Should this task repeat after it is finished? Say yes if you want it to repeat, or no for a one-off task.';
    case 'interval': return 'Say repeat every two weeks, for example, or cancel.';
    case 'subtasks': return 'A subtask is a checklist item inside this task. Say yes to add one, or no to continue to the final review.';
    case 'subtask': return 'Say subtask followed by its title, or cancel.';
    case 'confirm': return 'Say yes to create this task, no to discard, called followed by a corrected name, due followed by a corrected day, or repeat every followed by a corrected interval. I will read a fresh confirmation.';
    case 'reminderTime': return 'Say at nine A M, for example, or cancel.';
    case 'reminderConfirm': return 'Say yes to set this one reminder, no to cancel, or at followed by a corrected time. I will read the new time before you confirm.';
    default: return state.selectedTask ? 'Say back for your task list, or what can I do for a short guide.' :
      'Try what tasks do I have or create a task. Say what can I do for a short guide.';
  }
}
