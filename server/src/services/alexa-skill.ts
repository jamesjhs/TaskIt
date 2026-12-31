import { createTrackedReminder, reminderStatus, reminderForTask, setReminderMode, reminderEvent, disconnectAmazonReminders } from './alexa-reminders';
import { HandlerInput, SkillBuilders } from 'ask-sdk-core';
import { IntentRequest, Response } from 'ask-sdk-model';
import db from '../db';
import { randomUUID } from 'crypto';
import { AlexaDialogue as State, clearDialogue, newDialogue, dialoguePrompt } from './alexa-dialogue';
import { present, escapeAlexa as escape, ScreenAction } from './alexa-presentation';
import { Choice, ChoiceList, SELECTION_PAGE_SIZE, contextualChoices, nameMatches, ordinalIndex,
  speechPreview, subtaskChoices, subtaskRevision, taskChoice, taskChoices, taskRevision } from './alexa-selection';
import { AlexaUser, resolveAlexaUser } from './alexa-account-linking';
import { AlexaTask, AlexaSubtask, accessibleTask, accessibleTasks, accessibleOutstandingTask, dateInZone, outstandingTasks, pendingSubtasks, saveAlexaTask, zonedTimestamp } from './alexa-tasks';
import { appendTaskSubtask, readTaskSubtasks, changeTaskStatus, updateTaskSubtask, TaskOperationError, deferTask, completeSporadicTask, readSporadicTasks, readSporadicHistory, appendTaskNote, readTaskNotePage, readLongTermGoals } from './task-operations';
import { TaskFilters, FilterRequest, defaultFilters, filterOptions, filtersAvailable, taskMatchesFilters, filterSummary, parseFilterExpression } from './alexa-filters';
import { DateRequest, addCalendarDays, resolveMoveDay, parseDeferral, dueOnDay, exactDue, lastDoneLabel } from './alexa-rescheduling';
import { ALEXA_NOTE_LIMIT, noteRevision, noteParts, noteDate, validNoteText } from './alexa-notes';
import { normaliseName } from './alexa-selection';
import { HELP_PAGES, HELP_ACTION_INTENTS, helpTopicPage } from './alexa-help';

const REMINDERS_PERMISSION = 'alexa::alerts:reminders:skill:readwrite';
const API_ENDPOINTS = new Set(['https://api.amazonalexa.com', 'https://api.eu.amazonalexa.com', 'https://api.fe.amazon.com']);
const titleValue = (value: string) => value.trim().slice(0, 256);
function say(input: HandlerInput, text: string, end = false): Response {
  const speech = escape(text).length > 4000 ? text.slice(0, 500) + '. See the Alexa app for the rest. Say next for the next page.' : text;
  const builder = input.responseBuilder.speak(escape(speech)).withShouldEndSession(end);
  const state = input.attributesManager.getSessionAttributes().taskwhack as State | undefined;
  if (state) state.lastSpeech = text;
  if (!end) builder.reprompt(escape(state ? dialoguePrompt(state) : 'Ask for your tasks, create a task, or say cancel.'));
  return builder.getResponse();
}

function show(input: HandlerInput, text: string, actions: ScreenAction[] = []): void {
  present(input, input.attributesManager.getSessionAttributes().taskwhack, text, actions);
}

function staleSelection(input: HandlerInput, state: State): Response {
  clearDialogue(state);
  const text = 'Those results have changed or are no longer available. Ask for your tasks or search again.';
  show(input, text);
  return say(input, text);
}

function choiceAvailable(user: AlexaUser, list: ChoiceList, choice: Choice): boolean {
  if (list.kind === 'tasks') {
    if (list.zone && (list.zone !== (user.push_time_zone || 'UTC') || list.day !== dateInZone(Date.now(), list.zone))) return false;
    const task = ['addSubtask', 'completeTask', 'completeSubtaskParent', 'startTask', 'changeDate', 'sporadic', 'sporadicDone', 'sporadicHistory', 'notes', 'addNote', 'goal', 'cancelReminder'].includes(list.purpose) ? accessibleTask(user.id, choice.id) : accessibleOutstandingTask(user.id, choice.id);
    return !!task && taskRevision(task) === choice.revision && (!list.filters ||
      (list.zone === (user.push_time_zone || 'UTC') &&
      (filtersAvailable(user.id, list.filters) && (list.filters.view === 'all' || list.day === dateInZone(Date.now(), list.zone || 'UTC')) &&
        taskMatchesFilters(task, list.filters, list.zone || 'UTC'))));
  }
  const parent = accessibleTask(user.id, list.parent.id);
  if (!parent || taskRevision(parent) !== list.parent.revision) return false;
  const item = (list.purpose === 'completeSubtask' || parent.is_long_term_goal ? readTaskSubtasks(user.id, parent.id) as AlexaSubtask[] : pendingSubtasks(user.id, parent.id)).find(s => s.id === choice.id);
  return !!item && subtaskRevision(item) === choice.revision;
}

function renderChoices(input: HandlerInput, user: AlexaUser, state: State, feedback = '', welcome = false): Response {
  const list = state.choices!;
  if (list.kind === 'tasks' && list.filters) {
    if (list.zone !== (user.push_time_zone || 'UTC') || !filtersAvailable(user.id, list.filters) || (list.filters.view !== 'all' && list.day !== dateInZone(Date.now(), list.zone || 'UTC'))) return staleSelection(input, state);
    state.filters = list.filters;
  }
  const page = list.items.slice(list.offset, list.offset + SELECTION_PAGE_SIZE);
  if (page.some(choice => !choiceAvailable(user, list, choice))) return staleSelection(input, state);
  if (list.kind === 'tasks') {
    for (const item of page) {
      const current = taskChoice(accessibleTask(user.id, item.id)!, user.push_time_zone || 'UTC');
      Object.assign(item, { label: current.label, speechLabel: current.speechLabel, context: current.context });
    }
  }
  let heading: string;
  if (list.kind === 'subtasks') {
    const task = accessibleTask(user.id, list.parent.id);
    if (!task || taskRevision(task) !== list.parent.revision) return staleSelection(input, state);
    const total = readTaskSubtasks(user.id, task.id).length;
    heading = task.is_long_term_goal ? `Selected long-term goal ${speechPreview(task.title)}. ${pendingSubtasks(user.id,task.id).length} unfinished checklist items. Goal changes need the website.` : `Selected ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}. ${startStatus(task)} It has ${pendingSubtasks(user.id, task.id).length} outstanding subtasks. ${Math.max(0, 50 - total)} checklist spaces remain. ${task.archived || task.status === 'complete' ? 'Adding a subtask will not reopen this parent. ' : ''}Say add another subtask to extend the checklist.`;
    state.subtaskOffset = list.offset;
  } else {
    state.listOffset = list.offset;
    heading = list.source === 'browse' ? `You have ${list.total ?? list.items.length} ${list.purpose === 'goal' ? 'long-term goal' : list.purpose === 'sporadic' ? 'sporadic' : 'outstanding'} tasks. ${list.filters ? 'Filters: ' + filterSummary(user.id, list.filters) + '.' : ''}` :
      `I found ${list.items.length}${list.truncated ? ' or more' : ''} matching tasks. Choose one.`;
  }
  if (welcome) heading = 'Welcome to TaskWhack. Say what can I do for a short guide. ' + heading;
  const lines = page.map((item, index) => {
    const subs = list.kind === 'tasks' && list.source === 'browse' && !['sporadic', 'goal'].includes(list.purpose) && !feedback ? pendingSubtasks(user.id, item.id) : [];
    return `${index + 1}. ${item.speechLabel}.${subs.length ? ' Outstanding subtasks: ' + subs.slice(0, 3).map(s => speechPreview(s.title, 120)).join('; ') + '.' : ''}`;
  });
  const more = list.offset + SELECTION_PAGE_SIZE < list.items.length;
  const text = `${feedback ? feedback + ' ' : ''}${heading} ${lines.join(' ')} ${list.truncated ? 'Showing the first thirty matches. Refine the filters or search for a task by name for others. ' : ''}${more ? 'Say next for more.' : page.length ? 'That is the last page.' : list.kind === 'subtasks' ? 'There are no outstanding checklist items.' : list.kind === 'tasks' && list.purpose === 'goal' ? 'No long-term goals are available. Add one on the TaskWhack website, or ask what tasks do I have.' : list.kind === 'tasks' && list.purpose === 'sporadic' ? 'No sporadic tasks are available. Add one on the TaskWhack website, or ask what tasks do I have for ordinary tasks.' : 'No tasks match. Try all outstanding tasks, change the group or task type, or clear the filters.'} ${page.length ? 'Choose a number on this page or the group or task type. ' : ''}Say back or cancel.`;
  show(input, text, [...page.map((item, index) => ({ label: `${index + 1}. ${item.label}`,
    action: list.kind === 'tasks' ? 'select' : 'selectSubtask', taskId: item.id })),
    ...(list.offset > 0 ? [{ label: 'Previous page', action: 'previous' }] : []),
    ...(more ? [{ label: 'Next', action: 'next' }] : []),
    ...(list.kind === 'tasks' && list.filters ? filterControls() : []),
    ...(list.kind === 'subtasks' ? (accessibleTask(user.id,list.parent.id)?.is_long_term_goal ? [{label:'Notes',action:'notes'}] : noteControls()) : []),
    ...(list.kind === 'subtasks' && !accessibleTask(user.id,list.parent.id)?.is_long_term_goal ? [{ label: 'Add subtask', action: 'addSubtask' }] : []),
    ...(list.kind === 'subtasks' && canStart(accessibleTask(user.id, list.parent.id)) ? [{ label: 'Start task', action: 'startTask' }] : []),
    ...(list.kind === 'subtasks' && canChangeDate(accessibleTask(user.id, list.parent.id)) ? dateControls() : []),
    ...(list.kind === 'subtasks' && !accessibleTask(user.id,list.parent.id)?.is_long_term_goal ? [{ label: 'Complete parent task', action: 'completeTask' }] : []),
    { label: 'Back', action: 'back' }, { label: 'Cancel', action: 'cancel' }]);
  return say(input, text);
}

const filterControls = (): ScreenAction[] => [
  { label: 'Today', action: 'filterToday' }, { label: 'Overdue', action: 'filterOverdue' }, { label: 'All outstanding', action: 'filterAll' },
  { label: 'Choose group', action: 'filterGroups' }, { label: 'Choose task type', action: 'filterTypes' },
  { label: 'Personal tasks', action: 'filterPersonal' }, { label: 'Clear filters', action: 'filterClear' },
];

function listTasks(input: HandlerInput, user: AlexaUser, state: State, next: boolean, filters = state.filters || defaultFilters(), feedback = '', welcome = false): Response {
  if (next && state.choices) return pageChoices(input, user, state, 1);
  clearDialogue(state);
  if (!filtersAvailable(user.id, filters)) return staleSelection(input, state);
  const zone = user.push_time_zone || 'UTC';
  const tasks = outstandingTasks(user.id).filter(t => taskMatchesFilters(t, filters, zone));
  state.filters = filters;
  const choices = taskChoices(tasks, 'open', zone, 'browse');
  if (choices.kind === 'tasks') Object.assign(choices, { filters, zone, day: dateInZone(Date.now(), zone), total: tasks.length });
  state.choices = choices;
  state.results = { taskIds: state.choices.items.map(t => t.id), offset: 0, filters: { kind: 'outstanding' } };
  return renderChoices(input, user, state, feedback, welcome);
}

function renderFilterPicker(input: HandlerInput, user: AlexaUser, state: State): Response {
  const picker = state.filterPicker!;
  const current = filterOptions(user.id, picker.kind);
  const page = picker.items.slice(picker.offset, picker.offset + SELECTION_PAGE_SIZE);
  if (!filtersAvailable(user.id, picker.request.filters) || page.some(item => !current.some(o => o.id === item.id && o.label === item.label && o.name === item.name))) return staleSelection(input, state);
  const text = `Choose a ${picker.kind === 'group' ? 'group' : 'task type'}. ${page.map((o, i) => `${i + 1}. ${speechPreview(o.label)}.`).join(' ')} ${page.length ? 'Numbers refer to this page. Say next, previous, back or cancel.' : 'No accessible options. Say back or clear the filters.'}`;
  show(input, text, [...page.map((o, i) => ({ label: `${i + 1}. ${o.label}`, action: 'filterSelect', taskId: o.id })),
    ...(picker.offset > 0 ? [{ label: 'Previous', action: 'previous' }] : []),
    ...(picker.offset + SELECTION_PAGE_SIZE < picker.items.length ? [{ label: 'Next', action: 'next' }] : []),
    { label: 'Back', action: 'back' }, { label: 'Clear filters', action: 'filterClear' }, { label: 'Cancel', action: 'cancel' }]);
  return say(input, text);
}

function startFilterRequest(input: HandlerInput, user: AlexaUser, state: State, request: FilterRequest): Response {
  const previous = state.filters || defaultFilters();
  clearDialogue(state); state.filters = previous;
  if (!filtersAvailable(user.id, request.filters)) return staleSelection(input, state);
  for (const kind of ['group', 'type'] as const) {
    const name = kind === 'group' ? request.groupName : request.typeName;
    if (name === undefined) continue;
    const items = filterOptions(user.id, kind).filter(o => normaliseName(o.name) === normaliseName(name));
    if (!items.length) return say(input, `I could not find an accessible ${kind === 'group' ? 'group' : 'task type'} with that name. Say choose groups, choose task types, or clear the filters.`);
    if (items.length > 1) {
      state.filterPicker = { kind, items, offset: 0, request };
      return renderFilterPicker(input, user, state);
    }
    if (kind === 'group') { request.filters.groupId = items[0].id; delete request.groupName; }
    else { request.filters.typeId = items[0].id; delete request.typeName; }
  }
  return listTasks(input, user, state, false, request.filters);
}

function selectFilter(input: HandlerInput, user: AlexaUser, state: State, id: string): Response {
  const picker = state.filterPicker;
  const item = picker?.items.slice(picker.offset, picker.offset + SELECTION_PAGE_SIZE).find(o => o.id === id);
  if (!picker || !item) return say(input, 'Choose a filter on the current page.');
  if (!filterOptions(user.id, picker.kind).some(o => o.id === item.id && o.label === item.label && o.name === item.name)) return staleSelection(input, state);
  const request = picker.request;
  if (picker.kind === 'group') { request.filters.groupId = item.id; delete request.groupName; }
  else { request.filters.typeId = item.id; delete request.typeName; }
  return startFilterRequest(input, user, state, request);
}

function pageChoices(input: HandlerInput, user: AlexaUser, state: State, direction: number): Response {
  if (state.filterPicker) {
    const picker = state.filterPicker, offset = picker.offset + direction * SELECTION_PAGE_SIZE;
    if (offset < 0 || offset >= picker.items.length) return say(input, 'There is no further page. Choose a number, say back or cancel.');
    picker.offset = offset;
    return renderFilterPicker(input, user, state);
  }
  const list = state.choices;
  if (!list) return say(input, 'Ask for your tasks or open a task first.');
  const offset = list.offset + direction * SELECTION_PAGE_SIZE;
  if (offset < 0 || offset >= list.items.length) return say(input, direction > 0 ?
    'That was the last page. Say back or repeat.' : 'That is the first page. Say next or choose an item.');
  list.offset = offset;
  if (state.results && list.kind === 'tasks') state.results.offset = offset;
  delete state.selectedSubtask;
  return renderChoices(input, user, state);
}

function listSubtasks(input: HandlerInput, user: AlexaUser, state: State, taskId: string, feedback = ''): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task) return staleSelection(input, state);
  const back = state.choices?.kind === 'tasks' ? state.choices : state.backChoices;
  const subs = task.is_long_term_goal ? readTaskSubtasks(user.id,task.id) as AlexaSubtask[] : pendingSubtasks(user.id, task.id);
  const filters = state.filters;
  clearDialogue(state);
  state.filters = filters;
  state.backChoices = back;
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision: taskRevision(task) };
  state.subtaskId = task.id;
  state.choices = subtaskChoices(task, subs, 'browse');
  return renderChoices(input, user, state, feedback);
}

function subtaskDetail(input: HandlerInput, user: AlexaUser, state: State, choice: Choice): Response {
  const list = state.choices!;
  if (list.kind !== 'subtasks' || !choiceAvailable(user, list, choice)) return staleSelection(input, state);
  const task = accessibleTask(user.id, list.parent.id)!;
  state.selectedSubtask = { id: choice.id, taskId: task.id, revision: choice.revision };
  const text = `${speechPreview(choice.title)} is ${task.is_long_term_goal ? choice.label.includes('already complete') ? 'a completed' : 'an unfinished' : 'an outstanding'} checklist item in ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}. Say back for the checklist, or cancel.`;
  show(input, text, [...(!task.is_long_term_goal ? [{ label: 'Complete checklist item', action: 'completeSubtask' }, { label: 'Add subtask to parent', action: 'addSubtask' }] : []), { label: 'Back to checklist', action: 'back' }, { label: 'Cancel', action: 'cancel' }]);
  return say(input, text);
}

async function chooseItem(input: HandlerInput, user: AlexaUser, state: State, id: string, apiFetch: typeof fetch): Promise<Response> {
  const list = state.choices;
  const choice = list?.items.slice(list.offset, list.offset + SELECTION_PAGE_SIZE).find(item => item.id === id);
  if (!list || !choice) return say(input, 'Choose a number or context from the current page.');
  if (!choiceAvailable(user, list, choice)) return staleSelection(input, state);
  if (list.kind === 'subtasks') return list.purpose === 'completeSubtask' ? prepareCompletion(input, user, state, list.parent.id, list.parent.revision, choice.id, choice.revision) : subtaskDetail(input, user, state, choice);
  const task = ['addSubtask', 'completeTask', 'completeSubtaskParent', 'startTask', 'changeDate', 'sporadic', 'sporadicDone', 'sporadicHistory', 'notes', 'addNote', 'goal', 'cancelReminder'].includes(list.purpose) ? accessibleTask(user.id, choice.id)! : accessibleOutstandingTask(user.id, choice.id)!;
  if (list.purpose === 'cancelReminder') return prepareReminderMode(input, user, state, task.id, 'cancel');
  if (list.purpose === 'goal') return openGoal(input, user, state, task.id, choice.revision);
  if (list.purpose === 'notes') return openNotes(input, user, state, task.id, choice.revision);
  if (list.purpose === 'addNote') return beginNote(input, user, state, task.id, choice.revision);
  if (list.purpose === 'changeDate') return beginDateChange(input, user, state, task.id, choice.revision, state.dateRequest || { kind: 'choose' });
  if (['sporadic', 'sporadicDone', 'sporadicHistory'].includes(list.purpose)) {
    if (list.purpose === 'sporadicDone') return prepareSporadicDone(input, user, state, task.id, choice.revision);
    return openSporadic(input, user, state, task.id, choice.revision, list.purpose === 'sporadicHistory');
  }
  if (list.purpose === 'startTask') return prepareStart(input, user, state, task.id, choice.revision, state.startMinutes);
  if (list.purpose === 'completeTask') return prepareCompletion(input, user, state, task.id, choice.revision);
  if (list.purpose === 'completeSubtaskParent') {
    const childName = state.completionSubtaskName || '';
    state.selectedTask = { id: task.id, dueDate: task.due_date, revision: choice.revision };
    return searchSubtasks(input, user, state, childName, apiFetch, true);
  }
  if (list.purpose === 'addSubtask') return beginSubtask(input, user, state, task.id, choice.revision);
  if (list.purpose === 'reminder') {
    clearDialogue(state);
    state.selectedTask = { id: task.id, dueDate: task.due_date, revision: taskRevision(task) };
    return prepareReminder(input, user, state, task, '', apiFetch);
  }
  return listSubtasks(input, user, state, task.id);
}

async function searchTasks(input: HandlerInput, user: AlexaUser, state: State, name: string,
    purpose: 'open' | 'subtasks' | 'reminder' | 'addSubtask' | 'completeTask' | 'completeSubtaskParent' | 'startTask' | 'changeDate' | 'sporadic' | 'sporadicDone' | 'sporadicHistory' | 'notes' | 'addNote' | 'goal' | 'cancelReminder', apiFetch: typeof fetch, childName?: string, startMinutes?: number, dateRequest?: DateRequest): Promise<Response> {
  const found = nameMatches(purpose === 'goal' ? goalTasks(user.id) : ['sporadic', 'sporadicDone', 'sporadicHistory'].includes(purpose) ? sporadicTasks(user.id) : ['addSubtask', 'completeTask', 'completeSubtaskParent', 'startTask', 'changeDate', 'sporadic', 'sporadicDone', 'sporadicHistory', 'notes', 'addNote', 'goal', 'cancelReminder'].includes(purpose) ? accessibleTasks(user.id, true) : outstandingTasks(user.id, true), name);
  clearDialogue(state);
  if (childName) state.completionSubtaskName = childName;
  state.startMinutes = startMinutes; state.dateRequest = dateRequest;
  if (!found.matches.length && ['sporadic', 'sporadicDone', 'sporadicHistory'].includes(purpose)) return say(input, 'I could not find an accessible sporadic task with that name. Say list my sporadic tasks to choose one, or add one on the TaskWhack website.');
  if (!found.matches.length) return say(input, purpose === 'addSubtask' ? 'I could not find an accessible parent task with that name. Ask for your tasks and try again.' : 'I could not find an outstanding task with that name. Ask for your tasks and try again.');
  state.choices = taskChoices(found.matches, purpose, user.push_time_zone || 'UTC', 'search');
  if (found.exact && found.matches.length === 1) return chooseItem(input, user, state, found.matches[0].id, apiFetch);
  return renderChoices(input, user, state);
}

async function searchSubtasks(input: HandlerInput, user: AlexaUser, state: State, name: string, apiFetch: typeof fetch, completing = false): Promise<Response> {
  const parent = state.selectedTask && accessibleTask(user.id, state.selectedTask.id);
  if (!parent || taskRevision(parent) !== state.selectedTask?.revision) {
    clearDialogue(state); return say(input, 'Open a task first, then say open subtask followed by its name.');
  }
  const previous = state.choices?.kind === 'tasks' ? state.choices : state.backChoices, filters = state.filters;
  clearDialogue(state);
  state.filters = filters;
  state.selectedTask = { id: parent.id, dueDate: parent.due_date, revision: taskRevision(parent) };
  state.backChoices = previous;
  const found = nameMatches(completing ? readTaskSubtasks(user.id, parent.id) as AlexaSubtask[] : pendingSubtasks(user.id, parent.id), name);
  delete state.selectedSubtask;
  if (!found.matches.length) return say(input, 'I could not find an outstanding subtask with that name in this task.');
  state.choices = subtaskChoices(parent, found.matches, 'search', completing ? 'completeSubtask' : 'openSubtask');
  if (found.exact && found.matches.length === 1) return chooseItem(input, user, state, found.matches[0].id, apiFetch);
  return renderChoices(input, user, state);
}

function back(input: HandlerInput, user: AlexaUser, state: State): Response {
  if (state.goalView) return listGoals(input, user, state);
  if (state.reminderManage || state.reminderStatusOffset !== undefined) return showReminderStatus(input, user, state);
  if (state.selectedSubtask && state.choices?.kind === 'subtasks') { delete state.selectedSubtask; return renderChoices(input,user,state); }
  if (state.choices?.kind === 'subtasks' && state.selectedTask) {
    const parent = accessibleTask(user.id,state.selectedTask.id);
    if (parent?.is_long_term_goal && !parent.archived) return openGoal(input,user,state,parent.id,taskRevision(parent));
  }
  if (state.noteDraft || state.notesView) return returnFromNotes(input, user, state, state.noteDraft ? 'Draft note discarded.' : '');
  if (state.dateDraft) return listSubtasks(input, user, state, state.dateDraft.taskId, 'Due-date change cancelled.');
  if (state.pendingAction?.kind === 'sporadicDone' || state.sporadicView) {
    if (state.sporadicView === 'history' && state.selectedTask) return openSporadic(input, user, state, state.selectedTask.id, state.selectedTask.revision, false);
    return listSporadic(input, user, state);
  }
  if (state.pendingAction?.kind === 'startTask') return listSubtasks(input, user, state, state.pendingAction.taskId, 'Start cancelled.');
  if (state.pendingAction?.kind === 'completeTask') return listTasks(input, user, state, false);
  if (state.pendingAction?.kind === 'completeSubtask') return listSubtasks(input, user, state, state.pendingAction.taskId, 'Completion cancelled.');
  if (state.subtaskDraft) return listSubtasks(input, user, state, state.subtaskDraft.taskId, 'Subtask addition discarded.');
  if (state.filterPicker) return listTasks(input, user, state, false);
  if (state.selectedSubtask) { delete state.selectedSubtask; return renderChoices(input, user, state); }
  if (state.choices && state.choices.offset > 0) return pageChoices(input, user, state, -1);
  if (state.choices?.kind === 'subtasks') {
    if (state.choices.source === 'search') return listSubtasks(input, user, state, state.choices.parent.id);
    const previous = state.backChoices;
    if (previous) { clearDialogue(state); state.choices = previous; return renderChoices(input, user, state); }
  }
  return listTasks(input, user, state, false);
}

function renderGuide(input: HandlerInput, state: State, intro = ''): Response {
  const page = Math.max(0, Math.min(HELP_PAGES.length - 1, state.help!.page));
  state.help!.page = page;
  const content = HELP_PAGES[page];
  const more = page + 1 < HELP_PAGES.length;
  const text = `${intro ? intro + ' ' : ''}${content.title}. ${content.text} ${more ? 'Say more help for the next topic. ' : 'That is the last topic. '}Say resume to return to what you were doing, or try an example to get started.`;
  show(input, text, [...(page > 0 ? [{ label: 'Previous help topic', action: 'helpPrevious' }] : []),
    ...(more ? [{ label: 'More help', action: 'helpMore' }] : []), { label: 'Return to my task', action: 'helpResume' }, { label: 'Stop', action: 'cancel' }]);
  return say(input, text);
}

function openGuide(input: HandlerInput, state: State, page = 0): Response {
  const returnSpeech = state.help ? state.help.returnSpeech : state.lastSpeech;
  state.help = { page: page < 0 ? 0 : page, returnSpeech };
  return renderGuide(input, state, "Here's a short guide. I'll keep your place while you listen.");
}

function resumeGuide(input: HandlerInput, user: AlexaUser, state: State): Response {
  const savedSpeech = state.help?.returnSpeech;
  delete state.help;
  if (state.reminderManage) return renderReminderMode(input, user, state);
  if (state.reminderStatusOffset !== undefined) return showReminderStatus(input, user, state);
  if (state.goalView) return renderGoal(input, user, state);
  if (state.noteDraft) return renderNoteDraft(input, user, state);
  if (state.notesView) return renderNotes(input, user, state);
  if (state.dateDraft) return renderDateChange(input, user, state);
  if (state.stage === 'sporadicConfirm') return renderSporadicConfirmation(input, user, state);
  if (state.sporadicView) return renderSporadic(input, user, state);
  if (state.stage === 'startConfirm') return renderStart(input, user, state);
  if (state.stage === 'completeConfirm') return renderCompletion(input, user, state);
  if (state.subtaskDraft) return renderSubtaskDraft(input, user, state);
  if (state.stage === 'confirm' && state.draft) return confirmDraft(input, state);
  if (state.stage === 'reminderConfirm') return renderReminderConfirmation(input,user,state);
  if (state.stage === 'reminderTime') {
    const task=state.selectedTask && accessibleOutstandingTask(user.id,state.selectedTask.id);
    if (!task || taskRevision(task)!==state.selectedTask?.revision) return staleSelection(input,state);
    return say(input,'What time on the due date should I remind you? Say at nine A M, for example, or cancel.');
  }
  if (state.filterPicker) return renderFilterPicker(input, user, state);
  if (state.choices) {
    if (state.selectedSubtask) {
      const child = state.choices.items.find(c => c.id === state.selectedSubtask!.id);
      return child ? subtaskDetail(input, user, state, child) : staleSelection(input, state);
    }
    return renderChoices(input, user, state);
  }
  if (state.stage && state.draft) {
    const text = savedSpeech || dialoguePrompt(state);
    show(input, text); return say(input, text);
  }
  return listTasks(input, user, state, false);
}

function contextualHelp(input: HandlerInput, user: AlexaUser, state: State): Response {
  if (!state.stage && !state.choices && !state.filterPicker && !state.selectedTask) return openGuide(input, state);
  if (state.noteDraft) {
    if (!noteTarget(user, state, state.noteDraft)) return staleSelection(input, state);
    const text = dialoguePrompt(state), previous = state.lastSpeech;
    const response = say(input, text); state.lastSpeech = previous; return response;
  }
  if (state.reminderManage) return renderReminderMode(input, user, state);
  if (state.reminderStatusOffset !== undefined) return showReminderStatus(input, user, state);
  if (state.goalView) return renderGoal(input, user, state, true);
  if (state.notesView) return renderNotes(input, user, state, '', true);
  if (state.dateDraft && !dateTarget(user, state)) return staleSelection(input, state);
  if (state.sporadicView) {
    if (!sporadicTarget(user, state)) return staleSelection(input, state);
    if (state.sporadicView === 'history') {
      const history = state.sporadicHistory!;
      return say(input, `This is saved sporadic completion history.${history.offset + 3 < history.entries.length ? ' Say next for more.' : ''}${history.offset > 0 ? ' Say previous for the last page.' : ''} Say repeat to hear this page, or back for the sporadic task.`);
    }
  }
  let text = dialoguePrompt(state);
  if (state.selectedTask) {
    const task = accessibleTask(user.id, state.selectedTask.id);
    if (!task || taskRevision(task) !== state.selectedTask.revision) return staleSelection(input, state);
    if (state.subtaskDraft && readTaskSubtasks(user.id, task.id).length >= 50) return renderSubtaskDraft(input, user, state);
    if (!state.stage && state.selectedSubtask) {
      const child = (readTaskSubtasks(user.id, task.id) as AlexaSubtask[]).find(s => s.id === state.selectedSubtask!.id);
      if (!child || (child.completed && !task.is_long_term_goal) || subtaskRevision(child) !== state.selectedSubtask.revision) return staleSelection(input, state);
      text = completionLimitation(task) ? 'You can read this item and say back for its checklist. Goal completion still needs the website. For a sporadic parent, say list my sporadic tasks and select it before recording a completion.' :
        'You have opened a checklist item. Say complete this subtask to request completion. I will name it and ask you to confirm before changing anything. Say back for the checklist.';
    } else if (!state.stage && state.choices?.kind === 'subtasks' && !state.choices.items.length && readTaskSubtasks(user.id, task.id).length < 50) {
      text = task.is_long_term_goal ? 'This goal has no checklist items. Say read the notes to explicitly read its progress notes, or back for the goal description. Goal changes need the website.' : `${canStart(task) ? 'Say start this task to request a confirmed start. ' : ''}There are no unfinished checklist items here. Say add another subtask, then say subtask followed by the new item. I will ask you to confirm before saving. Say back for your tasks.`;
    }
  }
  const previousSpeech = state.lastSpeech;
  const response = say(input, text);
  state.lastSpeech = previousSpeech;
  return response;
}

function showReminderStatus(input: HandlerInput, user: AlexaUser, state: State, offset = state.reminderStatusOffset || 0): Response {
  const data = reminderStatus(user.id), rows = data.reminders.slice(offset,offset+3);
  clearDialogue(state); state.reminderStatusOffset = offset;
  const text = `Alexa reminder status. ${data.setupReady && data.authorized ? 'Background authorization is available.' : 'Background setup is incomplete. Use Manage Alexa connection in your TaskWhack Profile and allow reminders or relink in the Alexa app.'} ${rows.map((r,i) => `${i+1}. ${speechPreview(r.title)}: ${r.status.replace(/_/g,' ')}. ${r.reason}`).join(' ')} ${data.reminders.length ? 'To cancel an accessible task reminder, say cancel the reminder for followed by its task name.' : 'No tracked reminders. Set one explicitly for a task with a due date first.'} Future occurrences require opening Alexa and setting their reminder; Amazon does not allow automatic background creation. You can inspect or disable synchronization from Manage Alexa connection in your Profile.`;
  show(input,text,[...(offset ? [{label:'Previous reminders',action:'previous'}] : []),...(offset+3<data.reminders.length ? [{label:'Next reminders',action:'next'}] : []),{label:'Back',action:'back'},{label:'Cancel',action:'cancel'}]);
  return say(input,text);
}
function prepareReminderMode(input: HandlerInput,user: AlexaUser,state: State,taskId: string,mode: 'sync'|'future'|'cancel'): Response {
  const task = accessibleTask(user.id,taskId), row = reminderForTask(user.id,taskId), data = reminderStatus(user.id);
  clearDialogue(state);
  if (!task || !row?.alert_token || row.cancelled || (mode === 'cancel' ? ['uncertain','creating','deleted'] : ['uncertain','creating','deleted','manual_change','manual_cleanup']).includes(row.status)) return say(input,'No manageable tracked reminder is available for that task. Check the Alexa app or request reminder status.');
  if (mode !== 'cancel' && (!data.setupReady || !data.authorized)) return say(input,'Background setup is incomplete. Open Manage Alexa connection in your TaskWhack Profile for setup status, then allow reminders or relink in the Alexa app. No synchronization was enabled.');
  state.selectedTask={id:taskId,dueDate:task.due_date,revision:taskRevision(task)};
  state.reminderManage={taskId,revision:taskRevision(task),linkId:row.id,linkVersion:row.version,mode}; state.stage='reminderManage';
  return renderReminderMode(input,user,state);
}
function renderReminderMode(input: HandlerInput,user: AlexaUser,state: State): Response {
  const draft=state.reminderManage, task=draft && accessibleTask(user.id,draft.taskId), row=draft && reminderForTask(user.id,draft.taskId);
  if (!draft || !task || taskRevision(task)!==draft.revision || !row?.alert_token || row.cancelled || row.id!==draft.linkId || row.version!==draft.linkVersion) return staleSelection(input,state);
  const text=`${draft.mode==='cancel' ? 'Cancel the skill reminder and stop synchronization' : 'Keep the skill reminder in sync with due-date and title changes; cancel it after completion, archive, deletion or access loss'} for ${taskChoice(task,user.push_time_zone || 'UTC').speechLabel}? Saved reminder time ${row.local_time} in ${row.time_zone}. ${draft.mode==='future' ? 'Future occurrences will be listed as needing a new Alexa interaction; no background reminder is created.' : ''} Say yes to confirm, no to discard, or repeat. Amazon reconciliation is separate from the saved task.`;
  show(input,text,[{label:'Confirm reminder change',action:'confirm'},{label:'Discard reminder change',action:'reject'}]); return say(input,text);
}

function goalTasks(userId: string): AlexaTask[] {
  return readLongTermGoals(userId).map(row => accessibleTask(userId, row.id as string)).filter((t): t is AlexaTask => !!t);
}
function listGoals(input: HandlerInput, user: AlexaUser, state: State): Response {
  clearDialogue(state); const tasks = goalTasks(user.id);
  state.choices = taskChoices(tasks, 'goal', user.push_time_zone || 'UTC', 'browse');
  if (state.choices.kind === 'tasks') state.choices.total = tasks.length;
  return renderChoices(input, user, state);
}
function openGoal(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task || !task.is_long_term_goal || task.archived || taskRevision(task) !== revision) return staleSelection(input, state);
  const previous = state.choices?.kind === 'tasks' && state.choices.purpose === 'goal' ? state.choices : state.backChoices;
  clearDialogue(state); state.backChoices = previous;
  state.selectedTask = { id: task.id, revision, dueDate: task.due_date };
  state.goalView = { taskId, revision: revision!, part: 0, total: noteParts(task.details || '').length };
  return renderGoal(input, user, state);
}
function renderGoal(input: HandlerInput, user: AlexaUser, state: State, help = false): Response {
  const view = state.goalView, task = view && accessibleTask(user.id, view.taskId);
  if (!view || !task || !task.is_long_term_goal || task.archived || taskRevision(task) !== view.revision) return staleSelection(input, state);
  const parts = noteParts(task.details || 'No description is recorded.');
  view.total = parts.length;
  const instructions = `${view.part + 1 < parts.length ? 'Say next for more description. ' : ''}${view.part ? 'Say previous for the last part. ' : ''}Say read the notes for saved progress notes, or read this goal checklist for its checklist. Repeat repeats this part; back returns to goals. Goal changes need the website.`;
  const text = help ? instructions : `Long-term goal ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}. Description, part ${view.part + 1} of ${parts.length}: ${parts[view.part]} ${instructions}`;
  show(input, text, [...(view.part ? [{ label: 'Previous description', action: 'previous' }] : []),
    ...(view.part + 1 < parts.length ? [{ label: 'Next description', action: 'next' }] : []),
    { label: 'Notes', action: 'notes' }, { label: 'Checklist', action: 'goalChecklist' }, { label: 'Back to goals', action: 'back' }, { label: 'Cancel', action: 'cancel' }]);
  return say(input, text);
}

const noteControls = (): ScreenAction[] => [{ label: 'Notes', action: 'notes' }, { label: 'Add note', action: 'addNote' }];
function noteTarget(user: AlexaUser, state: State, target: { taskId: string; revision: string }): AlexaTask | undefined {
  const task = accessibleTask(user.id, target.taskId);
  return task && taskRevision(task) === target.revision && state.selectedTask?.id === task.id && state.selectedTask.revision === target.revision ? task : undefined;
}
function selectNoteParent(state: State, task: AlexaTask): void {
  const filters = state.filters, previous = state.choices?.kind === 'tasks' ? state.choices : state.backChoices;
  clearDialogue(state); state.filters = filters; state.backChoices = previous;
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision: taskRevision(task) };
}
function openNotes(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  selectNoteParent(state, task);
  state.notesView = { taskId, revision, part: 0 };
  return renderNotes(input, user, state);
}
function renderNotes(input: HandlerInput, user: AlexaUser, state: State, feedback = '', help = false): Response {
  const view = state.notesView, task = view && noteTarget(user, state, view);
  if (!view || !task) return staleSelection(input, state);
  let page: ReturnType<typeof readTaskNotePage>;
  try { page = readTaskNotePage(user.id, task.id, view.noteId); }
  catch (error) { if (!(error instanceof TaskOperationError)) throw error; return staleSelection(input, state); }
  const note = page.note;
  if (view.noteId && (!note || noteRevision(note) !== view.noteRevision)) return staleSelection(input, state);
  const parts = note ? noteParts(note.note) : [];
  if (note && (view.part < 0 || view.part >= parts.length)) return staleSelection(input, state);
  Object.assign(view, { noteId: note?.id, noteRevision: note && noteRevision(note),
    canNext: view.part + 1 < parts.length || page.hasNext, canPrevious: view.part > 0 || page.hasPrevious, canNextNote: page.hasNext });
  const instructions = dialoguePrompt(state);
  const text = help ? `These are saved task notes, separate from the task description. ${instructions}` : note ?
    `${feedback ? feedback + ' ' : ''}Task notes for ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}. By ${speechPreview(note.username, 80)}, ${noteDate(note.created_at, user.push_time_zone || 'UTC')}. Part ${view.part + 1} of ${parts.length}. ${parts[view.part]} ${instructions}` :
    `There are no task notes for ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}. The task description is separate and has not been read. Say add a note to this task to begin a confirmed addition, or back for the task.`;
  const actions: ScreenAction[] = [
    ...(view.canPrevious ? [{ label: view.part > 0 ? 'Previous part' : 'Previous note', action: 'previous' }] : []),
    ...(view.part + 1 < parts.length ? [{ label: 'Next part', action: 'next' }] : []),
    ...(page.hasNext ? [{ label: 'Read next note', action: 'noteNext' }] : []),
    { label: 'Add note', action: 'addNote' }, { label: 'Back to task', action: 'back' }, { label: 'Cancel', action: 'cancel' },
  ];
  show(input, text, actions); return say(input, text);
}
function navigateNotes(input: HandlerInput, user: AlexaUser, state: State, direction: number, wholeNote = false): Response {
  const view = state.notesView, task = view && noteTarget(user, state, view);
  if (!view || !task) return staleSelection(input, state);
  try {
    const current = readTaskNotePage(user.id, task.id, view.noteId);
    if (!current.note) return renderNotes(input, user, state);
    if (view.noteId && noteRevision(current.note) !== view.noteRevision) return staleSelection(input, state);
    const parts = noteParts(current.note.note), part = view.part + direction;
    if (!wholeNote && part >= 0 && part < parts.length) { view.part = part; return renderNotes(input, user, state); }
    const adjacent = readTaskNotePage(user.id, task.id, current.note.id, direction > 0 ? 'next' : 'previous');
    if (!adjacent.note) return renderNotes(input, user, state, direction > 0 ? 'There is no later note.' : 'There is no earlier note.');
    view.noteId = adjacent.note.id; view.noteRevision = noteRevision(adjacent.note);
    view.part = direction > 0 ? 0 : noteParts(adjacent.note.note).length - 1;
    return renderNotes(input, user, state);
  } catch (error) { if (!(error instanceof TaskOperationError)) throw error; return staleSelection(input, state); }
}
function beginNote(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  selectNoteParent(state, task);
  state.noteDraft = { taskId, revision }; state.stage = 'noteText';
  return renderNoteDraft(input, user, state);
}
function captureNote(input: HandlerInput, user: AlexaUser, state: State, value: string): Response {
  const draft = state.noteDraft;
  if (!draft || !noteTarget(user, state, draft)) return staleSelection(input, state);
  delete draft.text; delete state.pendingAction; delete state.confirmation; state.stage = 'noteText';
  const text = value.trim();
  if (!validNoteText(text)) return renderNoteDraft(input, user, state, 'Nothing was saved. Use plain note text without unsupported control characters, or cancel.');
  if (!text || text.length > ALEXA_NOTE_LIMIT) return renderNoteDraft(input, user, state,
    `Nothing was saved. Use a non-empty note of at most ${ALEXA_NOTE_LIMIT} characters, or add a longer note on the website. I will not shorten and save a different note.`);
  draft.text = text;
  state.pendingAction = { kind: 'appendNote', id: randomUUID(), taskId: draft.taskId, revision: draft.revision, text };
  state.confirmation = { actionId: state.pendingAction.id }; state.stage = 'noteConfirm';
  return renderNoteDraft(input, user, state);
}
function renderNoteDraft(input: HandlerInput, user: AlexaUser, state: State, feedback = ''): Response {
  const draft = state.noteDraft, task = draft && noteTarget(user, state, draft);
  if (!draft || !task) return staleSelection(input, state);
  let text: string, actions: ScreenAction[];
  if (state.stage === 'noteConfirm' && draft.text) {
    const action = state.pendingAction;
    if (action?.kind !== 'appendNote' || action.taskId !== task.id || action.revision !== draft.revision || action.text !== draft.text || state.confirmation?.actionId !== action.id) return staleSelection(input, state);
    text = `Append this task note to ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}: ${draft.text} Say yes to append this exact draft, no to discard it, or note followed by replacement text. Existing notes and the task description stay unchanged.`;
    actions = [{ label: 'Append note', action: 'confirm' }, { label: 'Change draft text', action: 'noteChange' }, { label: 'Discard note', action: 'reject' }];
  } else {
    text = `${feedback ? feedback + ' ' : ''}What note should I add to ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}? Say note followed by the text, up to ${ALEXA_NOTE_LIMIT} characters. I will read the whole draft and ask you to confirm. This appends a task note, not the task description.`;
    actions = [{ label: 'Cancel note', action: 'cancel' }];
  }
  show(input, text, actions); return say(input, text);
}
function returnFromNotes(input: HandlerInput, user: AlexaUser, state: State, feedback = ''): Response {
  const target = state.noteDraft || state.notesView, task = target && noteTarget(user, state, target);
  if (!task) return staleSelection(input, state);
  if (task.is_long_term_goal && !task.archived) return openGoal(input, user, state, task.id, taskRevision(task));
  return task.is_sporadic && !task.archived && !task.is_long_term_goal ? openSporadic(input, user, state, task.id, taskRevision(task), false, feedback) : listSubtasks(input, user, state, task.id, feedback);
}
function confirmNote(input: HandlerInput, user: AlexaUser, state: State): Response {
  const draft = state.noteDraft, action = state.pendingAction;
  if (!draft || action?.kind !== 'appendNote' || action.taskId !== draft.taskId || action.revision !== draft.revision || action.text !== draft.text ||
      state.confirmation?.actionId !== action.id || !draft.text || draft.text.length > ALEXA_NOTE_LIMIT) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  try {
    db.transaction(() => {
      const linked = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = linked?.id === user.id ? noteTarget(linked, state, draft) : undefined;
      if (!task) throw new TaskOperationError(409, 'Changed target');
      appendTaskNote(user.id, task.id, { note: action.text });
    })();
  } catch (error) { if (!(error instanceof TaskOperationError)) throw error; return staleSelection(input, state); }
  return returnFromNotes(input, user, state, 'Added the task note. Existing notes and the task description stay unchanged.');
}

function canChangeDate(task: AlexaTask | undefined): boolean {
  return !!task && !task.archived && task.status !== 'complete' && !task.is_sporadic && !task.is_long_term_goal;
}
const dateControls = (): ScreenAction[] => [{ label: 'Tomorrow', action: 'dateTomorrow' },
  { label: 'Choose date by voice', action: 'dateChoose' }, { label: 'Remove due date', action: 'dateRemove' }];

function dateTarget(user: AlexaUser, state: State): AlexaTask | undefined {
  const draft = state.dateDraft;
  if (!draft || draft.zone !== (user.push_time_zone || 'UTC') || draft.day !== dateInZone(Date.now(), draft.zone)) return;
  const task = accessibleTask(user.id, draft.taskId);
  return canChangeDate(task) && taskRevision(task!) === draft.revision && state.selectedTask?.id === draft.taskId &&
    state.selectedTask.revision === draft.revision ? task : undefined;
}

function beginDateChange(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision: string | undefined, request: DateRequest): Response {
  const task = accessibleTask(user.id, taskId), filters = state.filters;
  const previous = state.choices?.kind === 'tasks' ? state.choices : state.backChoices;
  clearDialogue(state); state.filters = filters; state.backChoices = previous;
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  if (!canChangeDate(task)) return say(input, 'Alexa can change the due date of an outstanding ordinary task. Manage closed tasks, sporadic tasks and goals in TaskWhack. No date was changed.');
  const zone = user.push_time_zone || 'UTC', day = dateInZone(Date.now(), zone);
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision };
  state.dateDraft = { taskId, revision, zone, day, request };
  state.stage = request.kind === 'defer' ? 'deferBase' : 'changeDate';
  if (request.kind === 'remove') return proposeDueDay(input, user, state, null);
  if (request.kind === 'move') {
    const date = resolveMoveDay(request.date, zone);
    if (date) return proposeDueDay(input, user, state, date);
  }
  return renderDateChange(input, user, state);
}

function proposeDueDay(input: HandlerInput, user: AlexaUser, state: State, day: string | null): Response {
  const task = dateTarget(user, state), draft = state.dateDraft;
  if (!task || !draft) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation; state.stage = 'changeDate';
  let due: number | null;
  try { due = day === null ? null : dueOnDay(task.due_date, day, draft.zone); }
  catch (error) {
    const text = `I need a valid specific day. ${(error as Error).message} Say due followed by another day, or cancel.`;
    show(input, text, [{ label: 'Cancel', action: 'cancel' }]); return say(input, text);
  }
  state.pendingAction = { kind: 'changeDate', id: randomUUID(), taskId: task.id, revision: draft.revision,
    due, zone: draft.zone, day: draft.day };
  state.confirmation = { actionId: state.pendingAction.id }; state.stage = 'dateConfirm';
  return renderDateChange(input, user, state);
}

function renderDateChange(input: HandlerInput, user: AlexaUser, state: State): Response {
  const task = dateTarget(user, state), draft = state.dateDraft;
  if (!task || !draft) return staleSelection(input, state);
  let text: string, actions: ScreenAction[];
  if (state.stage === 'dateConfirm') {
    const action = state.pendingAction;
    if (action?.kind !== 'changeDate' || state.confirmation?.actionId !== action.id || action.revision !== draft.revision ||
        action.taskId !== task.id || action.zone !== draft.zone || action.day !== draft.day) return staleSelection(input, state);
    text = `Change ${taskChoice(task, draft.zone).speechLabel} from ${exactDue(task.due_date, draft.zone)} to ${exactDue(action.due, draft.zone)}, in ${draft.zone}? ${action.due === null ? 'This removes the due date and time; recurrence settings stay unchanged.' : task.due_date === null ? 'This sets local midnight as the due time; recurrence settings stay unchanged.' : 'The saved local due time and recurrence settings stay unchanged.'} Opted-in reminders are queued separately; check reminder status for Amazon confirmation. Say yes to save or no to cancel.`;
    actions = [{ label: 'Save due-date change', action: 'confirm' }, { label: 'Cancel change', action: 'reject' }, { label: 'Choose another date by voice', action: 'dateChoose' }];
  } else if (state.stage === 'deferBase' && draft.request.kind === 'defer') {
    text = `Defer ${taskChoice(task, draft.zone).speechLabel} by ${draft.request.days} days. Count from today${task.due_date == null ? '? This task has no due date. Say from today, or cancel.' : ' or its existing due date? Say from today or from the due date.'} Nothing has changed yet.`;
    actions = [{ label: 'From today', action: 'deferToday' }, ...(task.due_date == null ? [] : [{ label: 'From current due date', action: 'deferDue' }]), { label: 'Cancel', action: 'cancel' }];
  } else {
    text = `What day should ${speechPreview(task.title)} be due? Say due followed by a specific day, such as due tomorrow. I will preserve its saved local due time and ask you to confirm. Only opted-in reminders follow changes; check reminder status separately.`;
    actions = [...dateControls(), { label: 'Cancel', action: 'cancel' }];
  }
  show(input, text, actions); return say(input, text);
}

function confirmDateChange(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (action?.kind !== 'changeDate' || state.confirmation?.actionId !== action.id || !dateTarget(user, state)) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  let changed = false;
  try {
    db.transaction(() => {
      const current = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = current?.id === user.id ? dateTarget(current, state) : undefined;
      if (!task || task.id !== action.taskId || taskRevision(task) !== action.revision || action.zone !== (current!.push_time_zone || 'UTC') ||
          action.day !== dateInZone(Date.now(), action.zone)) throw new TaskOperationError(409, 'Changed target');
      if (task.due_date !== action.due) { deferTask(user.id, task.id, { dueDate: action.due }); changed = true; }
    })();
  } catch (error) {
    if (!(error instanceof TaskOperationError)) throw error;
    return staleSelection(input, state);
  }
  // Rebuild the saved filtered list as well as the detail, so Back cannot revive
  // an outdated Today/Overdue membership or another task's confirmation.
  const filters = state.filters || defaultFilters(), zone = user.push_time_zone || 'UTC';
  if (!filtersAvailable(user.id, filters)) return staleSelection(input, state);
  const tasks = outstandingTasks(user.id).filter(task => taskMatchesFilters(task, filters, zone));
  const choices = taskChoices(tasks, 'open', zone, 'browse');
  if (choices.kind === 'tasks') Object.assign(choices, { filters, total: tasks.length });
  delete state.choices; state.backChoices = choices;
  return listSubtasks(input, user, state, action.taskId, changed ? 'Due date updated. Existing Alexa reminders remain unchanged.' : 'That due date was already set. No change was needed. Existing Alexa reminders remain unchanged.');
}

function sporadicTasks(userId: string): AlexaTask[] {
  return readSporadicTasks(userId).map(row => accessibleTask(userId, String(row.id)))
    .filter((task): task is AlexaTask => !!task && !!task.is_sporadic && !task.archived && !task.is_long_term_goal);
}
function sporadicTarget(user: AlexaUser, state: State): AlexaTask | undefined {
  const selected = state.selectedTask;
  const task = selected && accessibleTask(user.id, selected.id);
  return task && task.is_sporadic && !task.archived && !task.is_long_term_goal && taskRevision(task) === selected!.revision ? task : undefined;
}
function listSporadic(input: HandlerInput, user: AlexaUser, state: State, feedback = ''): Response {
  clearDialogue(state);
  state.choices = taskChoices(sporadicTasks(user.id), 'sporadic', user.push_time_zone || 'UTC', 'browse');
  return renderChoices(input, user, state, feedback);
}
function openSporadic(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string, history = false, feedback = ''): Response {
  const task = accessibleTask(user.id, taskId);
  clearDialogue(state);
  if (!task || !revision || taskRevision(task) !== revision || !task.is_sporadic || task.archived || task.is_long_term_goal) return staleSelection(input, state);
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision };
  state.sporadicView = history ? 'history' : 'detail';
  if (history) state.sporadicHistory = { taskId, revision, entries: readSporadicHistory(user.id, taskId), offset: 0 };
  return renderSporadic(input, user, state, feedback);
}
function renderSporadic(input: HandlerInput, user: AlexaUser, state: State, feedback = ''): Response {
  const task = sporadicTarget(user, state);
  if (!task) return staleSelection(input, state);
  const zone = user.push_time_zone || 'UTC';
  let text = `${feedback ? feedback + ' ' : ''}${taskChoice(task, zone).speechLabel}.`, actions: ScreenAction[];
  if (state.sporadicView === 'history') {
    const history = state.sporadicHistory, current = readSporadicHistory(user.id, task.id);
    if (!history || history.taskId !== task.id || history.revision !== taskRevision(task) || JSON.stringify(history.entries) !== JSON.stringify(current)) return staleSelection(input, state);
    const page = history.entries.slice(history.offset, history.offset + 3), more = history.offset + 3 < history.entries.length;
    text += ` Recent recorded completions: ${page.length ? page.map((entry, index) => `${index + 1}. ${lastDoneLabel(entry.timestamp, zone).replace(/^last done/, 'Recorded')} at ${new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(entry.timestamp)}.`).join(' ') : 'not recorded yet.'}${more ? ' Say next for more history.' : ' That is the last history page.'}${history.offset > 0 ? ' Say previous for the last page.' : ''}${history.entries.length === 30 ? ' Showing at most thirty recent entries. Older history is available on the website.' : ''} Say repeat or back for this sporadic task.`;
    actions = [...(history.offset > 0 ? [{ label: 'Previous history page', action: 'previous' }] : []), ...(more ? [{ label: 'Next history page', action: 'next' }] : []), { label: 'Back to sporadic task', action: 'back' }, { label: 'Cancel', action: 'cancel' }];
  } else {
    text += ' Say mark this sporadic task done to record another completion, or read the recent history. I will ask before recording a completion. The task stays available for next time.';
    actions = [...noteControls(), { label: 'Mark done', action: 'sporadicDone' }, { label: 'Recent history', action: 'sporadicHistory' }, { label: 'Sporadic tasks', action: 'sporadicList' }, { label: 'Cancel', action: 'cancel' }];
  }
  show(input, text, actions); return say(input, text);
}
function prepareSporadicDone(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  clearDialogue(state);
  if (!task || !revision || taskRevision(task) !== revision || !task.is_sporadic || task.archived || task.is_long_term_goal) return staleSelection(input, state);
  state.selectedTask = { id: taskId, dueDate: task.due_date, revision };
  state.pendingAction = { kind: 'sporadicDone', id: randomUUID(), taskId, revision };
  state.confirmation = { actionId: state.pendingAction.id }; state.stage = 'sporadicConfirm';
  return renderSporadicConfirmation(input, user, state);
}
function renderSporadicConfirmation(input: HandlerInput, user: AlexaUser, state: State): Response {
  const task = sporadicTarget(user, state), action = state.pendingAction;
  if (!task || action?.kind !== 'sporadicDone' || state.confirmation?.actionId !== action.id || action.taskId !== task.id || action.revision !== taskRevision(task)) return staleSelection(input, state);
  const text = `Record another completion now for ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel}? This keeps the sporadic task available and uses TaskWhack's normal rewards and history. Existing Alexa reminders remain unchanged. Say yes to record it or no to cancel.`;
  show(input, text, [{ label: 'Record completion', action: 'confirm' }, { label: 'Cancel completion', action: 'reject' }]); return say(input, text);
}
function confirmSporadicDone(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (action?.kind !== 'sporadicDone' || state.confirmation?.actionId !== action.id || !sporadicTarget(user, state)) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  try {
    db.transaction(() => {
      const current = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = current?.id === user.id ? sporadicTarget(current, state) : undefined;
      if (!task || task.id !== action.taskId || taskRevision(task) !== action.revision) throw new TaskOperationError(409, 'Changed target');
      completeSporadicTask(user.id, task.id);
    })();
  } catch (error) {
    if (!(error instanceof TaskOperationError)) throw error;
    return staleSelection(input, state);
  }
  const task = accessibleTask(user.id, action.taskId);
  return task ? openSporadic(input, user, state, task.id, taskRevision(task), false,
    'Recorded the completion. The sporadic task is still available for next time. Existing Alexa reminders remain unchanged.') : staleSelection(input, state);
}

// A single phrase slot captures the title and optional trailing "for ... minutes".
// Never round, partially parse a number, or silently ignore a requested duration.
function canStart(task: AlexaTask | undefined): boolean {
  return !!task && task.status === 'not_started' && !task.archived && !task.is_sporadic && !task.is_long_term_goal;
}

function parseStartRequest(value: string): { title: string; minutes?: number } | undefined {
  const parts = value.trim().match(/^(.*?)\s+for\s+(.+?)\s+(minutes?|hours?|seconds?)$/i);
  if (!parts) return /\s+for\s+/i.test(value) ? undefined : { title: value.trim() };
  const words: Record<string, number> = { five: 5, ten: 10, fifteen: 15, sixty: 60, one: 1, an: 1, a: 1 };
  const amount = words[parts[2].toLowerCase()] ?? (/^\d+$/.test(parts[2]) ? Number(parts[2]) : NaN);
  const minutes = /^hour/i.test(parts[3]) ? amount * 60 : /^minute/i.test(parts[3]) ? amount : NaN;
  return parts[1].trim() && [5, 10, 15, 60].includes(minutes) ? { title: parts[1].trim(), minutes } : undefined;
}

function startStatus(task: AlexaTask): string {
  if (task.status !== 'started') return `Status: ${task.status === 'complete' ? 'complete' : 'not started'}.`;
  if (task.started_at == null || task.time_limit_expires_at == null) return 'Status: started, with no TaskWhack time limit.';
  const minutes = (task.time_limit_expires_at - task.started_at) / 60000;
  return `Status: started, with a ${minutes} minute TaskWhack time limit${task.time_limit_expires_at <= Date.now() ? ' that has expired' : ''}. This is not an audible Alexa timer.`;
}

function prepareStart(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string, minutes?: number): Response {
  const task = accessibleTask(user.id, taskId);
  clearDialogue(state);
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  if (task.is_sporadic || task.is_long_term_goal || task.archived || task.status === 'complete') {
    return say(input, 'Starting closed tasks, sporadic tasks or goals by Alexa is not available. Manage this item in TaskWhack. No task was changed.');
  }
  if (task.status === 'started') return listSubtasks(input, user, state, task.id, 'That task is already started. Its start time and limit were left unchanged.');
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision };
  state.pendingAction = { kind: 'startTask', id: randomUUID(), taskId, revision, minutes };
  state.confirmation = { actionId: state.pendingAction.id }; state.stage = 'startConfirm';
  return renderStart(input, user, state);
}

function renderStart(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (action?.kind !== 'startTask' || state.confirmation?.actionId !== action.id ||
      state.selectedTask?.id !== action.taskId || state.selectedTask.revision !== action.revision) return staleSelection(input, state);
  const task = accessibleTask(user.id, action.taskId);
  if (!task || taskRevision(task) !== action.revision) return staleSelection(input, state);
  const text = `Start ${taskChoice(task, user.push_time_zone || 'UTC').speechLabel} ${action.minutes ? 'with a ' + action.minutes + ' minute TaskWhack time limit' : 'without a time limit'}? Say yes to start or no to cancel. This does not set an audible Alexa timer.`;
  show(input, text, [{ label: 'Start task', action: 'confirm' }, { label: 'Cancel start', action: 'reject' }]);
  return say(input, text);
}

function confirmStart(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (action?.kind !== 'startTask' || state.confirmation?.actionId !== action.id ||
      state.selectedTask?.id !== action.taskId || state.selectedTask.revision !== action.revision) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  let already = false;
  try {
    db.transaction(() => {
      const linked = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = linked?.id === user.id ? accessibleTask(user.id, action.taskId) : undefined;
      if (!task || task.archived || task.status === 'complete' || task.is_sporadic || task.is_long_term_goal) throw new TaskOperationError(409, 'Unavailable target');
      // A concurrent start must not restart the clock or replace a persisted limit.
      if (task.status === 'started') { already = true; return; }
      if (taskRevision(task) !== action.revision) throw new TaskOperationError(409, 'Changed target');
      changeTaskStatus(user.id, task.id, { status: 'started', ...(action.minutes === undefined ? {} : { timeLimitMinutes: action.minutes }) });
    })();
  } catch (error) {
    if (!(error instanceof TaskOperationError)) throw error;
    return staleSelection(input, state);
  }
  return listSubtasks(input, user, state, action.taskId, already ? 'That task was already started. Its start time and limit were left unchanged.' : 'Started the task.');
}

function completionLimitation(task: AlexaTask): string | undefined {
  return task.is_sporadic ? 'Sporadic tasks need their own completion flow. Say list my sporadic tasks, open one, then say mark this sporadic task done.' :
    task.is_long_term_goal ? 'Goal completion is not available through Alexa yet. Use TaskWhack for this item.' : undefined;
}

function prepareCompletion(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string, subtaskId?: string, childRevision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  const limitation = completionLimitation(task);
  if (limitation) { clearDialogue(state); show(input, limitation); return say(input, limitation); }
  const child = subtaskId ? (readTaskSubtasks(user.id, task.id) as AlexaSubtask[]).find(s => s.id === subtaskId) : undefined;
  if (subtaskId && (!child || !childRevision || subtaskRevision(child) !== childRevision)) return staleSelection(input, state);
  if (child?.completed) return listSubtasks(input, user, state, task.id, 'That checklist item is already complete. No action was taken.');
  if (!subtaskId && task.status === 'complete') return listTasks(input, user, state, false, state.filters || defaultFilters(), 'That task is already complete. No action was taken.');
  const filters = state.filters;
  clearDialogue(state); state.filters = filters;
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision };
  if (child) state.selectedSubtask = { id: child.id, taskId: task.id, revision: childRevision };
  state.pendingAction = { kind: child ? 'completeSubtask' : 'completeTask', id: randomUUID(), taskId: task.id, revision,
    ...(child ? { subtaskId: child.id, subtaskRevision: childRevision } : {}) };
  state.confirmation = { actionId: state.pendingAction.id }; state.stage = 'completeConfirm';
  return renderCompletion(input, user, state);
}

function renderCompletion(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (!action || (action.kind !== 'completeTask' && action.kind !== 'completeSubtask')) return staleSelection(input, state);
  const task = accessibleTask(user.id, action.taskId);
  const child = task && action.subtaskId ? (readTaskSubtasks(user.id, task.id) as AlexaSubtask[]).find(s => s.id === action.subtaskId) : undefined;
  if (!task || taskRevision(task) !== action.revision || (action.kind === 'completeSubtask' && (!child || subtaskRevision(child) !== action.subtaskRevision))) return staleSelection(input, state);
  const context = `${task.title}, ${speechPreview(task.group_id ? (task.group_name || 'Unnamed') + ' group' : 'personal tasks', 120)}, ${speechPreview(task.type_name, 80)}`;
  const remaining = pendingSubtasks(user.id, task.id).length;
  const text = child ? `Complete checklist item ${child.title} in ${context}? This does not complete the parent task. Say yes to complete it or no to cancel.` :
    `Complete task ${context}?${remaining ? ' Its unfinished checklist items will stay unticked.' : ''} Say yes to complete it or no to cancel. Only opted-in reminder cancellations are queued; check reminder status separately.`;
  show(input, text, [{ label: child ? 'Complete checklist item' : 'Complete task', action: 'confirm' }, { label: 'Cancel completion', action: 'reject' }]);
  return say(input, text);
}

function confirmCompletion(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction;
  if (!action || (action.kind !== 'completeTask' && action.kind !== 'completeSubtask') || state.confirmation?.actionId !== action.id ||
      state.selectedTask?.id !== action.taskId || state.selectedTask.revision !== action.revision ||
      (action.kind === 'completeSubtask' && (!action.subtaskId || state.selectedSubtask?.id !== action.subtaskId || state.selectedSubtask.taskId !== action.taskId || state.selectedSubtask.revision !== action.subtaskRevision))) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  let outcome: { already: boolean; title: string; nextOccurrenceId: string | null };
  try {
    outcome = db.transaction(() => {
      const linked = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = linked?.id === user.id ? accessibleTask(user.id, action.taskId) : undefined;
      if (!task || completionLimitation(task)) throw new TaskOperationError(409, 'The target is unavailable.');
      const child = action.subtaskId ? (readTaskSubtasks(user.id, task.id) as AlexaSubtask[]).find(s => s.id === action.subtaskId) : undefined;
      if (action.kind === 'completeSubtask' && !child) throw new TaskOperationError(409, 'The child is unavailable.');
      // Another caller may already have completed this stable ID. Do not rewrite timestamps or rewards.
      if (action.kind === 'completeTask' ? task.status === 'complete' : !!child?.completed) return { already: true, title: '', nextOccurrenceId: null };
      if (taskRevision(task) !== action.revision || (child && subtaskRevision(child) !== action.subtaskRevision)) throw new TaskOperationError(409, 'The target changed.');
      if (action.kind === 'completeSubtask') {
        updateTaskSubtask(user.id, task.id, { completed: true }, child!.id);
        return { already: false, title: child!.title, nextOccurrenceId: null };
      }
      const result = changeTaskStatus(user.id, task.id, { status: 'complete' });
      return { already: false, title: task.title, nextOccurrenceId: result.nextOccurrenceId };
    })();
  } catch (error) {
    if (!(error instanceof TaskOperationError)) throw error;
    return staleSelection(input, state);
  }
  delete state.choices; delete state.backChoices;
  if (action.kind === 'completeSubtask') return listSubtasks(input, user, state, action.taskId, outcome.already ?
    'That checklist item was already complete. No action was taken.' : `Completed checklist item ${speechPreview(outcome.title)}. The parent was not marked complete.`);
  let text = outcome.already ? 'That task was already complete. No action was taken.' : `Completed task ${speechPreview(outcome.title)}.`;
  if (!outcome.already) {
    const next = outcome.nextOccurrenceId ? accessibleTask(user.id, outcome.nextOccurrenceId) : undefined;
    text += next ? ` The next occurrence was created, ${taskChoice(next, user.push_time_zone || 'UTC').speechLabel}.` :
      outcome.nextOccurrenceId ? ' The next occurrence was created.' : ' No new occurrence was created.';
    text += ' Opted-in reminder changes are queued separately. Say reminder status for the Amazon result; other reminders stay under your control in the Alexa app.';
  }
  return listTasks(input, user, state, false, state.filters || defaultFilters(), text);
}

function completeOrdinal(input: HandlerInput, user: AlexaUser, state: State, ordinal: string, kind: 'tasks' | 'subtasks'): Response {
  const list = state.choices, index = ordinalIndex(ordinal);
  const item = index === undefined || !list ? undefined : list.items.slice(list.offset, list.offset + SELECTION_PAGE_SIZE)[index];
  if (!list || list.kind !== kind || !item) return say(input, 'Choose a number from the current task or checklist page first.');
  if (!choiceAvailable(user, list, item)) return staleSelection(input, state);
  return list.kind === 'tasks' ? prepareCompletion(input, user, state, item.id, item.revision) : prepareCompletion(input, user, state, list.parent.id, list.parent.revision, item.id, item.revision);
}

function beginSubtask(input: HandlerInput, user: AlexaUser, state: State, taskId: string, revision?: string): Response {
  const task = accessibleTask(user.id, taskId);
  if (!task || !revision || taskRevision(task) !== revision) return staleSelection(input, state);
  if (readTaskSubtasks(user.id, task.id).length >= 50) return listSubtasks(input, user, state, task.id, 'This checklist already has 50 items. Remove an item in TaskWhack before adding another.');
  const back = state.choices?.kind === 'tasks' ? state.choices : state.backChoices, filters = state.filters;
  clearDialogue(state);
  state.backChoices = back; state.filters = filters;
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision };
  state.subtaskDraft = { taskId: task.id, revision };
  state.collection = { kind: 'subtask', taskId: task.id };
  state.stage = 'existingSubtaskTitle';
  return renderSubtaskDraft(input, user, state);
}

function renderSubtaskDraft(input: HandlerInput, user: AlexaUser, state: State, error = ''): Response {
  const draft = state.subtaskDraft;
  const task = draft && accessibleTask(user.id, draft.taskId);
  if (!draft || !task || taskRevision(task) !== draft.revision || state.selectedTask?.id !== task.id) return staleSelection(input, state);
  if (readTaskSubtasks(user.id, task.id).length >= 50) return listSubtasks(input, user, state, task.id, 'This checklist now has 50 items. The addition was not saved.');
  const context = `${task.title}, ${speechPreview(task.group_id ? (task.group_name || 'Unnamed') + ' group' : 'personal tasks', 120)}, ${speechPreview(task.type_name, 80)}${task.archived ? ', archived' : task.status === 'complete' ? ', complete' : ''}`;
  const text = draft.title ? `Add ${draft.title} to ${context}?${task.archived || task.status === 'complete' ? ' The parent will stay closed.' : ''} Say yes to add it, no to discard it, or subtask followed by a corrected title.` :
    `${error ? error + ' ' : ''}For ${context}, what is the subtask? Say subtask followed by its title, or cancel.`;
  show(input, text, draft.title ? [{ label: 'Add subtask', action: 'confirm' }, { label: 'Change title', action: 'changeSubtaskTitle' }, { label: 'Cancel addition', action: 'reject' }] :
    [{ label: 'Cancel addition', action: 'reject' }]);
  return say(input, text);
}

function captureExistingSubtask(input: HandlerInput, user: AlexaUser, state: State, value: string): Response {
  const draft = state.subtaskDraft!;
  delete state.pendingAction; delete state.confirmation; delete draft.title;
  const title = value.trim();
  if (!title || title.length > 255) {
    state.stage = 'existingSubtaskTitle';
    return renderSubtaskDraft(input, user, state, 'Use a non-empty subtask title of at most 255 characters.');
  }
  draft.title = title;
  state.stage = 'existingSubtaskConfirm';
  state.pendingAction = { kind: 'appendSubtask', id: randomUUID(), taskId: draft.taskId, revision: draft.revision, title };
  state.confirmation = { actionId: state.pendingAction.id };
  return renderSubtaskDraft(input, user, state);
}

function confirmExistingSubtask(input: HandlerInput, user: AlexaUser, state: State): Response {
  const action = state.pendingAction, draft = state.subtaskDraft;
  if (!draft || !draft.title || action?.kind !== 'appendSubtask' || state.confirmation?.actionId !== action.id ||
      action.taskId !== draft.taskId || action.revision !== draft.revision || action.title !== draft.title || state.selectedTask?.id !== draft.taskId) return staleSelection(input, state);
  delete state.pendingAction; delete state.confirmation;
  try {
    db.transaction(() => {
      const linked = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      const task = linked?.id === user.id ? accessibleTask(user.id, action.taskId) : undefined;
      if (!task || taskRevision(task) !== action.revision) throw new TaskOperationError(409, 'The parent has changed.');
      appendTaskSubtask(user.id, task.id, { title: action.title });
    })();
  } catch (error) {
    if (!(error instanceof TaskOperationError)) throw error;
    if (error.status !== 400) return staleSelection(input, state);
    return listSubtasks(input, user, state, action.taskId, 'The subtask was not added. The checklist must have fewer than 50 items.');
  }
  return listSubtasks(input, user, state, action.taskId, `Added ${speechPreview(action.title)}.`);
}

function confirmDraft(input: HandlerInput, state: State): Response {
  const d = state.draft!;
  state.stage = 'confirm';
  state.pendingAction = { kind: 'create', id: randomUUID() };
  state.confirmation = { actionId: state.pendingAction.id };
  const text = `Create ${d.title}, ${d.date ? 'due ' + d.date + ' in ' + d.timeZone : 'with no due date'}, ${d.interval ? 'repeating every ' + d.interval + ' ' + d.unit : 'without recurrence'}, with ${d.subtasks.length} subtasks${d.subtasks.length ? ', starting with ' + d.subtasks.slice(0, 3).join('; ') : ''}? Say yes to save, no to discard, or correct the name with called, the date with due, or the repeat rule with repeat every.`;
  show(input, text, [{ label: 'Create task', action: 'confirm' }, { label: 'Discard', action: 'reject' }]);
  return say(input, text);
}

function askSubtasks(input: HandlerInput, state: State): Response {
  state.stage = 'subtasks';
  return say(input, 'Would you like to add a subtask?');
}

async function deviceZone(input: HandlerInput, user: AlexaUser, apiFetch: typeof fetch): Promise<string> {
  const system = input.requestEnvelope.context.System;
  if (API_ENDPOINTS.has(system.apiEndpoint) && system.apiAccessToken && system.device?.deviceId) {
    try {
      const response = await apiFetch(`${system.apiEndpoint}/v2/devices/${encodeURIComponent(system.device.deviceId)}/settings/System.timeZone`, {
        headers: { Authorization: 'Bearer ' + system.apiAccessToken }, signal: AbortSignal.timeout(2500), redirect: 'error',
      });
      if (response.ok) {
        const zone = await response.json();
        if (typeof zone === 'string') { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone; }
      }
    } catch { /* use the account's explicitly displayed notification time zone */ }
  }
  const zone = user.push_time_zone || 'UTC';
  new Intl.DateTimeFormat('en', { timeZone: zone });
  return zone;
}

function renderReminderConfirmation(input: HandlerInput,user: AlexaUser,state: State): Response {
  const reminder=state.reminder, task=reminder && accessibleOutstandingTask(user.id,reminder.taskId);
  if (!reminder || !task || taskRevision(task)!==reminder.targetRevision || task.due_date!==reminder.dueDate ||
      reminder.timestamp<=Date.now() || state.pendingAction?.kind!=='reminder' || state.confirmation?.actionId!==state.pendingAction.id) return staleSelection(input,state);
  const date=dateInZone(reminder.timestamp,reminder.timeZone), time=new Intl.DateTimeFormat('en-GB',{timeZone:reminder.timeZone,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(reminder.timestamp);
  const group=task.group_id ? `${speechPreview(task.group_name || 'Unnamed',120)} group` : 'personal tasks';
  const text=`Set one Alexa reminder for ${task.title}, ${group}, ${speechPreview(task.type_name,80)}, on ${date} at ${time} in ${reminder.timeZone}? It is one occurrence. Say yes to set it, no to discard, or at followed by a corrected time. Synchronization requires a separate opt-in afterward.`;
  show(input,text,[{label:'Set reminder',action:'confirm'},{label:'Cancel reminder',action:'reject'}]);return say(input,text);
}

async function prepareReminder(input: HandlerInput, user: AlexaUser, state: State, task: AlexaTask, time: string, apiFetch: typeof fetch): Promise<Response> {
  delete state.reminder; delete state.pendingAction; delete state.confirmation; delete state.presentation;
  state.stage='reminderTime'; state.reminderTaskId=task.id;
  if (!task.due_date) return say(input, 'This task has no due date. Set one in TaskWhack first.');
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    state.stage = 'reminderTime'; state.reminderTaskId = task.id;
    return say(input, 'What time on the due date should I remind you? Say at nine A M, for example.');
  }
  const zone = await deviceZone(input, user, apiFetch);
  const currentTask = accessibleOutstandingTask(user.id, task.id);
  if (!resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken) ||
      !currentTask || taskRevision(currentTask) !== taskRevision(task)) {
    clearDialogue(state); return say(input, 'The account or task has changed. Please open Jahosi taskwhack again.', true);
  }
  const date = dateInZone(task.due_date, zone);
  let timestamp: number;
  try { timestamp = zonedTimestamp(date, time, zone); } catch (error) { return say(input, (error as Error).message); }
  if (timestamp <= Date.now()) return say(input, 'That due date and time have already passed. Change the due date in TaskWhack or choose a later time.');
  state.reminder = { taskId: task.id, timestamp, timeZone: zone, dueDate: task.due_date, targetRevision: taskRevision(task) };
  state.stage = 'reminderConfirm';
  state.selectedTask = { id: task.id, dueDate: task.due_date, revision: taskRevision(task) };
  state.pendingAction = { kind: 'reminder', id: randomUUID(), taskId: task.id, dueDate: task.due_date };
  state.confirmation = { actionId: state.pendingAction.id };
  return renderReminderConfirmation(input,user,state);
}

async function handle(input: HandlerInput, user: AlexaUser, state: State, apiFetch: typeof fetch): Promise<Response> {
  let req = input.requestEnvelope.request;
  if (req.type === 'LaunchRequest') return listTasks(input, user, state, false, state.filters || defaultFilters(), '', true);
  if (req.type === 'Alexa.Presentation.APL.UserEvent') {
    const args = req.arguments;
    const token = input.requestEnvelope.context['Alexa.Presentation.APL']?.token;
    if (!Array.isArray(args) || args.length !== 3 || args.some(a => typeof a !== 'string') ||
        !state.presentation || token !== state.presentation.token || req.token !== token || args[0] !== token ||
        !state.presentation.actions.includes(`${args[1]}:${args[2]}`)) {
      return say(input, 'That screen action is no longer available. Ask for your tasks again.');
    }
    const [, action, taskId] = args;
    if (action === 'filterSelect') return selectFilter(input, user, state, taskId);
    if (action === 'select' || action === 'selectSubtask') {
      if (!state.choices || (action === 'select') !== (state.choices.kind === 'tasks')) return staleSelection(input, state);
      return chooseItem(input, user, state, taskId, apiFetch);
    }
    const intents: Record<string, string> = { next: 'AMAZON.NextIntent', previous: 'AMAZON.PreviousIntent', back: 'BackIntent',
      cancel: 'AMAZON.CancelIntent', confirm: 'AMAZON.YesIntent', reject: 'AMAZON.NoIntent',
      filterToday: 'TodayTasksIntent', filterOverdue: 'OverdueTasksIntent', filterAll: 'AllTasksIntent',
      filterGroups: 'ChooseGroupsIntent', filterTypes: 'ChooseTypesIntent', filterPersonal: 'PersonalTasksIntent', filterClear: 'ClearFiltersIntent',
      addSubtask: 'AddSelectedSubtaskIntent', changeSubtaskTitle: 'ChangeSubtaskTitleIntent',
      reminderSync: 'SyncReminderIntent', reminderFuture: 'FutureReminderIntent', reminderStatus: 'ReminderStatusIntent', reminderCancel: 'CancelSelectedReminderIntent', goalChecklist: 'ReadGoalChecklistIntent', notes: 'ReadSelectedNotesIntent', addNote: 'AddSelectedNoteIntent', noteNext: 'ReadNextNoteIntent', noteChange: 'ReviseNoteIntent',
      dateChoose: 'ChangeSelectedDateIntent', dateTomorrow: 'MoveSelectedTomorrowIntent', dateRemove: 'RemoveSelectedDateIntent',
      deferToday: 'DeferFromTodayIntent', deferDue: 'DeferFromDueDateIntent', sporadicList: 'ListSporadicTasksIntent', sporadicDone: 'CompleteSelectedSporadicIntent', sporadicHistory: 'SelectedSporadicHistoryIntent',
      startTask: 'StartSelectedTaskIntent', completeTask: 'CompleteSelectedTaskIntent', completeSubtask: 'CompleteSelectedSubtaskIntent',
      helpMore: 'MoreHelpIntent', helpPrevious: 'AMAZON.PreviousIntent', helpResume: 'ResumeHelpIntent' };
    if (!intents[action] || taskId) return say(input, 'That screen action is not supported.');
    req = { ...req, type: 'IntentRequest', intent: { name: intents[action] }, dialogState: 'COMPLETED' } as IntentRequest;
  }
  if (req.type !== 'IntentRequest') return say(input, 'Ask for your tasks or say create a task.');
  const intent = (req as IntentRequest).intent, name = intent.name;
  const slot = (key: string) => intent.slots?.[key]?.value || '';
  if (name === 'WhatCanIDoIntent') return openGuide(input, state);
  if (name === 'HelpTopicIntent') return openGuide(input, state, helpTopicPage(slot('topic')));
  if (name === 'MoreHelpIntent') {
    if (!state.help) return openGuide(input, state);
    state.help.page = Math.min(HELP_PAGES.length - 1, state.help.page + 1);
    return renderGuide(input, state);
  }
  if (name === 'ResumeHelpIntent') return state.help ? resumeGuide(input, user, state) : contextualHelp(input, user, state);
  if (state.help) {
    if (name === 'BackIntent') return resumeGuide(input, user, state);
    if (name === 'AMAZON.NextIntent' || name === 'AMAZON.PreviousIntent') {
      state.help.page = Math.max(0, Math.min(HELP_PAGES.length - 1, state.help.page + (name === 'AMAZON.NextIntent' ? 1 : -1)));
      return renderGuide(input, state);
    }
    if (name === 'AMAZON.RepeatIntent' || name === 'AMAZON.HelpIntent') return renderGuide(input, state);
    if (['AMAZON.YesIntent', 'AMAZON.NoIntent', 'AMAZON.FallbackIntent'].includes(name)) return renderGuide(input, state, 'You are in the guide. Nothing has been changed. Say resume to return to your unfinished request, or try one of these examples.');
    if (!HELP_ACTION_INTENTS.has(name) && !['AMAZON.CancelIntent', 'AMAZON.StopIntent', 'AMAZON.NavigateHomeIntent'].includes(name)) return renderGuide(input, state);
    delete state.help;
    // The central command boundary below discards incompatible drafts even if
    // the new command fails. Valid corrections create a fresh confirmation.
  }
  // A different concrete command withdraws the old proposal even when the new
  // command cannot find a target. Keep only selection/navigation context.
  if (state.pendingAction && HELP_ACTION_INTENTS.has(name)) {
    const continuations: Record<string,string[]> = {
      appendNote: ['CaptureNoteIntent','ReviseNoteIntent'],
      appendSubtask: ['CaptureTextIntent','ChangeSubtaskTitleIntent'],
      changeDate: ['DueDateIntent','DeferFromTodayIntent','DeferFromDueDateIntent','ChangeSelectedDateIntent','MoveSelectedTomorrowIntent','RemoveSelectedDateIntent'],
      reminder: ['ReminderTimeIntent'],
      create: ['CaptureTextIntent','DueDateIntent','RecurrenceIntent'],
    };
    if (!continuations[state.pendingAction.kind]?.includes(name)) {
      const context = { selectedTask: state.selectedTask, selectedSubtask: state.selectedSubtask,
        choices: state.choices, backChoices: state.backChoices, filters: state.filters };
      clearDialogue(state); Object.assign(state,context);
    }
  }
  if (state.stage === 'confirm' && state.draft && ['CaptureTextIntent','DueDateIntent','RecurrenceIntent'].includes(name)) {
    const draft=state.draft;
    delete state.pendingAction; delete state.confirmation; delete state.presentation;
    if (name==='CaptureTextIntent') {
      const title=slot('title').trim();
      if (!title || title.length>255) { draft.title=''; state.stage='title'; return say(input,'The previous confirmation is discarded. Say called followed by a title of one to 255 characters, or cancel.'); }
      draft.title=title;
    } else if (name==='DueDateIntent') {
      draft.date=null;
      try { zonedTimestamp(slot('date'),'00:00',draft.timeZone); draft.date=slot('date'); }
      catch { state.stage='date'; return say(input,'The previous date confirmation is discarded. Say due followed by a specific day, or no for no due date.'); }
    } else {
      const interval=Number(slot('interval')), unit=({day:'days',week:'weeks',month:'months',year:'years'} as Record<string,string>)[slot('unit').toLowerCase().replace(/s$/,'')];
      draft.interval=null; draft.unit=null;
      if (!Number.isInteger(interval) || interval<1 || interval>365 || !unit) { state.stage='interval'; return say(input,'The previous repeat confirmation is discarded. Say repeat every followed by one to 365 days, weeks, months or years, or cancel.'); }
      draft.interval=interval; draft.unit=unit;
    }
    return confirmDraft(input,state);
  }
  const activeFilters = state.filters || (state.backChoices?.kind === 'tasks' ? state.backChoices.filters : undefined) || defaultFilters();
  if (['TodayTasksIntent', 'OverdueTasksIntent', 'AllTasksIntent', 'PersonalTasksIntent', 'ClearFiltersIntent'].includes(name)) {
    const filters: TaskFilters = name === 'ClearFiltersIntent' ? defaultFilters() : { ...activeFilters };
    if (name === 'TodayTasksIntent') filters.view = 'today';
    if (name === 'OverdueTasksIntent') filters.view = 'overdue';
    if (name === 'AllTasksIntent') filters.view = 'all';
    if (name === 'PersonalTasksIntent') filters.groupId = '__personal__';
    return listTasks(input, user, state, false, filters);
  }
  if (name === 'FilterTasksIntent') {
    const request = parseFilterExpression(slot('filters'), activeFilters);
    if (request) return startFilterRequest(input, user, state, request);
    clearDialogue(state); state.filters = activeFilters;
    return say(input, 'Say choose groups or choose task types to hear available options, what is overdue for late tasks, or clear the filters.');
  }
  if (name === 'ChooseGroupsIntent' || name === 'ChooseTypesIntent') {
    const kind = name === 'ChooseGroupsIntent' ? 'group' : 'type';
    clearDialogue(state); state.filters = activeFilters;
    state.filterPicker = { kind, items: filterOptions(user.id, kind), offset: 0, request: { filters: { ...activeFilters } } };
    return renderFilterPicker(input, user, state);
  }
  if (['AMAZON.CancelIntent', 'AMAZON.StopIntent', 'AMAZON.NavigateHomeIntent'].includes(name)) {
    clearDialogue(state);
    show(input, 'Goodbye.');
    return say(input, 'Goodbye.', true);
  }
  if (state.reminderManage && HELP_ACTION_INTENTS.has(name)) { delete state.reminderManage; delete state.stage; delete state.presentation; }
  if (name === 'ReminderStatusIntent') return showReminderStatus(input,user,state,0);
  if (name === 'CancelReminderIntent') return searchTasks(input,user,state,slot('taskName'),'cancelReminder',apiFetch);
  if (['SyncReminderIntent','FutureReminderIntent','CancelSelectedReminderIntent'].includes(name)) {
    const taskId=state.selectedTask?.id;
    return taskId ? prepareReminderMode(input,user,state,taskId,name==='SyncReminderIntent' ? 'sync' : name==='FutureReminderIntent' ? 'future' : 'cancel') : say(input,'Select a task with a tracked reminder first, or say cancel the reminder for followed by its task name.');
  }
  if (state.reminderManage && ['AMAZON.YesIntent','AMAZON.NoIntent','AMAZON.RepeatIntent'].includes(name)) {
    if (name==='AMAZON.RepeatIntent') return renderReminderMode(input,user,state);
    const change=state.reminderManage, task=accessibleTask(user.id,change.taskId), row=reminderForTask(user.id,change.taskId);
    if (!task || taskRevision(task)!==change.revision || !row || row.id!==change.linkId || row.version!==change.linkVersion) return staleSelection(input,state);
    clearDialogue(state);
    if (name==='AMAZON.NoIntent') return say(input,'Reminder change discarded.');
    state.selectedTask={id:task.id,dueDate:task.due_date,revision:taskRevision(task)};
    try { setReminderMode(user.id,task.id,change.mode); }
    catch { return say(input,'That reminder change could not be saved. Check reminder status and Alexa permissions; no success is confirmed.'); }
    return say(input,change.mode==='cancel' ? 'Cancellation requested. Check reminder status for Amazon confirmation; remove it in the Alexa app if permission was revoked.' : 'Synchronization preference saved. Check reminder status for Amazon results. Future occurrences still require opening Alexa to set a reminder.');
  }
  if (state.reminderStatusOffset !== undefined && ['AMAZON.NextIntent','AMAZON.PreviousIntent','AMAZON.RepeatIntent'].includes(name)) {
    const offset=state.reminderStatusOffset+(name==='AMAZON.NextIntent' ? 3 : name==='AMAZON.PreviousIntent' ? -3 : 0);
    return showReminderStatus(input,user,state,offset<0 || offset>=reminderStatus(user.id).reminders.length ? state.reminderStatusOffset : offset);
  }
  if (name === 'ListGoalsIntent') return listGoals(input, user, state);
  if (name === 'OpenGoalIntent') return searchTasks(input, user, state, slot('taskName'), 'goal', apiFetch);
  if (name === 'OpenOrdinalGoalIntent') {
    const list = state.choices, index = ordinalIndex(slot('ordinal'));
    if (list?.kind !== 'tasks' || list.purpose !== 'goal' || index === undefined || !list.items[list.offset + index] || index >= SELECTION_PAGE_SIZE) return say(input, 'Ask what are my long term goals first, then choose a number on that page.');
    return chooseItem(input, user, state, list.items[list.offset + index].id, apiFetch);
  }
  if (name === 'ReadGoalChecklistIntent') {
    const task = state.selectedTask && accessibleTask(user.id, state.selectedTask.id);
    if (!task?.is_long_term_goal || task.archived || taskRevision(task) !== state.selectedTask?.revision) return staleSelection(input, state);
    return listSubtasks(input, user, state, task.id);
  }
  if (state.goalView && ['AMAZON.NextIntent','AMAZON.PreviousIntent','AMAZON.RepeatIntent'].includes(name)) {
    if (name !== 'AMAZON.RepeatIntent') {
      const next = state.goalView.part + (name === 'AMAZON.NextIntent' ? 1 : -1);
      if (next < 0 || next >= state.goalView.total) return renderGoal(input, user, state, true);
      state.goalView.part = next;
    }
    return renderGoal(input, user, state);
  }
  if (name === 'ReadNotesIntent' || name === 'AddNoteIntent') return searchTasks(input, user, state, slot('taskName'), name === 'ReadNotesIntent' ? 'notes' : 'addNote', apiFetch);
  if (name === 'ReadSelectedNotesIntent' || name === 'AddSelectedNoteIntent') {
    const selected = state.selectedTask;
    if (!selected) { clearDialogue(state); return say(input, 'Open a task first, or say read the notes for followed by its name.'); }
    return name === 'ReadSelectedNotesIntent' ? openNotes(input, user, state, selected.id, selected.revision) : beginNote(input, user, state, selected.id, selected.revision);
  }
  if (name === 'CaptureNoteIntent' || name === 'ReviseNoteIntent') {
    if (!state.noteDraft) { clearDialogue(state); return say(input, 'Select a task first: say add a note to followed by the task name. No note was saved.'); }
    if (name === 'CaptureNoteIntent') return captureNote(input, user, state, slot('noteText'));
    delete state.noteDraft.text; delete state.pendingAction; delete state.confirmation; state.stage = 'noteText';
    return renderNoteDraft(input, user, state);
  }
  if (state.noteDraft) {
    if (name === 'AMAZON.YesIntent') return state.stage === 'noteConfirm' ? confirmNote(input, user, state) : renderNoteDraft(input, user, state);
    if (name === 'AMAZON.NoIntent') return returnFromNotes(input, user, state, 'Draft note discarded.');
    if (name === 'AMAZON.RepeatIntent') return renderNoteDraft(input, user, state);
    if (name === 'AMAZON.FallbackIntent') {
      delete state.noteDraft.text; delete state.pendingAction; delete state.confirmation; state.stage = 'noteText';
      return renderNoteDraft(input, user, state, 'I could not get that note. Nothing was saved.');
    }
  }
  if (name === 'ReadNextNoteIntent') {
    if (!state.notesView) { clearDialogue(state); return say(input, 'Read a task’s notes first: say read the notes for followed by its name.'); }
    return navigateNotes(input, user, state, 1, true);
  }
  if (state.notesView) {
    if (name === 'AMAZON.RepeatIntent') return renderNotes(input, user, state);
    if (name === 'AMAZON.NextIntent' || name === 'AMAZON.PreviousIntent') return navigateNotes(input, user, state, name === 'AMAZON.NextIntent' ? 1 : -1);
  }
  if (name === 'ListSporadicTasksIntent') return listSporadic(input, user, state);
  if (['OpenSporadicTaskIntent', 'LastSporadicDoneIntent', 'CompleteSporadicTaskIntent', 'SporadicHistoryIntent'].includes(name)) {
    return searchTasks(input, user, state, slot('taskName'), name === 'CompleteSporadicTaskIntent' ? 'sporadicDone' : name === 'SporadicHistoryIntent' ? 'sporadicHistory' : 'sporadic', apiFetch);
  }
  if (name === 'CompleteSelectedSporadicIntent' || name === 'SelectedSporadicHistoryIntent') {
    const selected = state.selectedTask;
    if (!selected) { clearDialogue(state); return say(input, 'Say list my sporadic tasks, then choose one first.'); }
    return name === 'CompleteSelectedSporadicIntent' ? prepareSporadicDone(input, user, state, selected.id, selected.revision) :
      openSporadic(input, user, state, selected.id, selected.revision, true);
  }
  if (name === 'MoveTaskIntent' || name === 'DeferTaskIntent' || name === 'RemoveDueDateIntent' || name === 'ChangeTaskDateIntent') {
    if (name === 'MoveTaskIntent') {
      const parts = slot('target').trim().match(/^(.*?)\s+to\s+([^]+)$/i);
      if (!parts || !parts[1].trim() || /\s+to\s+/i.test(parts[2])) {
        clearDialogue(state); return say(input, 'Open the task from your list, then say change this due date and give a specific day.');
      }
      return searchTasks(input, user, state, parts[1], 'changeDate', apiFetch, undefined, undefined, { kind: 'move', date: parts[2] });
    }
    if (name === 'DeferTaskIntent') {
      const parsed = parseDeferral(slot('target'));
      if (!parsed) { clearDialogue(state); return say(input, 'Use a whole number of days or weeks, up to 365 days. For example, say defer water plants by two days if that task exists. Or open the task and say change this due date.'); }
      return searchTasks(input, user, state, parsed.title, 'changeDate', apiFetch, undefined, undefined, parsed.request);
    }
    return searchTasks(input, user, state, slot('taskName'), 'changeDate', apiFetch, undefined, undefined,
      { kind: name === 'RemoveDueDateIntent' ? 'remove' : 'choose' });
  }
  if (['ChangeSelectedDateIntent', 'MoveSelectedTomorrowIntent', 'RemoveSelectedDateIntent'].includes(name)) {
    const selected = state.selectedTask;
    if (!selected) { clearDialogue(state); return say(input, 'Open a task first, then say change this due date.'); }
    return beginDateChange(input, user, state, selected.id, selected.revision, name === 'MoveSelectedTomorrowIntent' ?
      { kind: 'move', date: 'tomorrow' } : { kind: name === 'RemoveSelectedDateIntent' ? 'remove' : 'choose' });
  }
  if (state.dateDraft) {
    if (name === 'DueDateIntent') return proposeDueDay(input, user, state, slot('date'));
    if (name === 'DeferFromTodayIntent' || name === 'DeferFromDueDateIntent') {
      const task = dateTarget(user, state), draft = state.dateDraft;
      if (!task) return staleSelection(input, state);
      if (draft.request.kind !== 'defer') return renderDateChange(input, user, state);
      if (name === 'DeferFromDueDateIntent' && task.due_date == null) return say(input, 'This task has no due date. Say from today, or cancel.');
      const base = name === 'DeferFromTodayIntent' ? draft.day : dateInZone(task.due_date!, draft.zone);
      return proposeDueDay(input, user, state, addCalendarDays(base, draft.request.days));
    }
    if (name === 'AMAZON.YesIntent') return state.stage === 'dateConfirm' ? confirmDateChange(input, user, state) : renderDateChange(input, user, state);
    if (name === 'AMAZON.NoIntent') return back(input, user, state);
    if (name === 'AMAZON.RepeatIntent') return renderDateChange(input, user, state);
  }
  if (state.stage === 'sporadicConfirm') {
    if (name === 'AMAZON.YesIntent') return confirmSporadicDone(input, user, state);
    if (name === 'AMAZON.NoIntent') return state.selectedTask ? openSporadic(input, user, state, state.selectedTask.id, state.selectedTask.revision, false, 'Completion cancelled.') : staleSelection(input, state);
    if (name === 'AMAZON.RepeatIntent') return renderSporadicConfirmation(input, user, state);
  }
  if (state.sporadicView) {
    if (name === 'AMAZON.RepeatIntent') return renderSporadic(input, user, state);
    if (state.sporadicView === 'history' && (name === 'AMAZON.NextIntent' || name === 'AMAZON.PreviousIntent')) {
      const history = state.sporadicHistory!, next = history.offset + (name === 'AMAZON.NextIntent' ? 3 : -3);
      if (next < 0 || next >= history.entries.length) return renderSporadic(input, user, state, 'There is no further history page.');
      history.offset = next; return renderSporadic(input, user, state);
    }
  }
  if (['StartTaskIntent', 'StartOrdinalTaskIntent', 'StartSelectedTaskIntent'].includes(name)) {
    const list = state.choices, selected = state.selectedTask;
    const index = ordinalIndex(slot('ordinal'));
    const item = name === 'StartOrdinalTaskIntent' && list?.kind === 'tasks' && index !== undefined ?
      list.items.slice(list.offset, list.offset + SELECTION_PAGE_SIZE)[index] : undefined;
    const validItem = item && list && choiceAvailable(user, list, item);
    clearDialogue(state);
    if (name === 'StartTaskIntent') {
      const parsed = parseStartRequest(slot('taskName'));
      if (!parsed) return say(input, 'Choose a TaskWhack limit of 5, 10, 15 or 60 minutes, or ask to start the task without a limit. No task was changed. This is not an audible Alexa timer. If the task name contains for, open it from your list, then say start this task.');
      return searchTasks(input, user, state, parsed.title, 'startTask', apiFetch, undefined, parsed.minutes);
    }
    if (name === 'StartOrdinalTaskIntent') {
      if (!item) return say(input, 'Ask for your tasks first, then say start the first task using a number on that page.');
      return validItem ? prepareStart(input, user, state, item.id, item.revision) : staleSelection(input, state);
    }
    return selected ? prepareStart(input, user, state, selected.id, selected.revision) :
      say(input, 'Open a task first, then say start this task.');
  }
  if (state.stage === 'startConfirm') {
    if (name === 'AMAZON.YesIntent') return confirmStart(input, user, state);
    if (name === 'AMAZON.NoIntent') return back(input, user, state);
    if (name === 'AMAZON.RepeatIntent') return renderStart(input, user, state);
  }
  if (name === 'CompleteTaskIntent') return searchTasks(input, user, state, slot('taskName'), 'completeTask', apiFetch);
  if (name === 'CompleteSubtaskInTaskIntent') {
    const parts = slot('target').split(/\s+in\s+/i);
    if (parts.length !== 2 || parts.some(p => !p.trim())) {
      clearDialogue(state); return say(input, 'Open the parent task first, then say complete subtask followed by the checklist title.');
    }
    return searchTasks(input, user, state, parts[1].trim(), 'completeSubtaskParent', apiFetch, parts[0].trim());
  }
  if (name === 'CompleteSubtaskIntent') return searchSubtasks(input, user, state, slot('subtaskName'), apiFetch, true);
  if (name === 'CompleteOrdinalTaskIntent' || name === 'CompleteOrdinalSubtaskIntent') return completeOrdinal(input, user, state, slot('ordinal'), name === 'CompleteOrdinalTaskIntent' ? 'tasks' : 'subtasks');
  if (name === 'CompleteSelectedTaskIntent' || name === 'CompleteSelectedSubtaskIntent') {
    if (!state.selectedTask || (name === 'CompleteSelectedSubtaskIntent' && !state.selectedSubtask)) return say(input, 'Select the task or checklist item first, then ask to complete it.');
    return prepareCompletion(input, user, state, state.selectedTask.id, state.selectedTask.revision,
      name === 'CompleteSelectedSubtaskIntent' ? state.selectedSubtask?.id : undefined,
      name === 'CompleteSelectedSubtaskIntent' ? state.selectedSubtask?.revision : undefined);
  }
  if (state.stage === 'completeConfirm') {
    if (name === 'AMAZON.YesIntent') return confirmCompletion(input, user, state);
    if (name === 'AMAZON.NoIntent') return back(input, user, state);
    if (name === 'AMAZON.RepeatIntent') return renderCompletion(input, user, state);
  }
  if (name === 'AddSubtaskIntent') return searchTasks(input, user, state, slot('taskName'), 'addSubtask', apiFetch);
  if (name === 'AddSelectedSubtaskIntent') {
    if (!state.selectedTask) return say(input, 'Open a parent task first, or say add a subtask to followed by the task name.');
    return beginSubtask(input, user, state, state.selectedTask.id, state.selectedTask.revision);
  }
  if (state.subtaskDraft) {
    if (name === 'CaptureTextIntent') return captureExistingSubtask(input, user, state, slot('title'));
    if (name === 'ChangeSubtaskTitleIntent') {
      delete state.subtaskDraft.title; delete state.pendingAction; delete state.confirmation;
      state.stage = 'existingSubtaskTitle';
      return renderSubtaskDraft(input, user, state);
    }
    if (name === 'AMAZON.YesIntent') return state.stage === 'existingSubtaskConfirm' ? confirmExistingSubtask(input, user, state) : renderSubtaskDraft(input, user, state);
    if (name === 'AMAZON.NoIntent') return listSubtasks(input, user, state, state.subtaskDraft.taskId, 'Subtask addition discarded.');
    if (name === 'AMAZON.RepeatIntent') return renderSubtaskDraft(input, user, state);
  }
  if (name === 'AMAZON.HelpIntent') return contextualHelp(input, user, state);
  if (name === 'AMAZON.RepeatIntent') {
    if (state.stage==='reminderConfirm') return renderReminderConfirmation(input,user,state);
    if (state.stage === 'confirm' && state.draft) return confirmDraft(input, state);
    if (state.filterPicker) return renderFilterPicker(input, user, state);
    if (state.choices) {
      if (state.selectedSubtask) {
        const selected = state.choices.items.find(c => c.id === state.selectedSubtask!.id);
        return selected ? subtaskDetail(input, user, state, selected) : staleSelection(input, state);
      }
      return renderChoices(input, user, state);
    }
    const taskIds = state.selectedTask ? [state.selectedTask.id] : state.results?.taskIds || [];
    if (state.selectedTask?.revision) {
      const selected = accessibleOutstandingTask(user.id, state.selectedTask.id);
      if (!selected || taskRevision(selected) !== state.selectedTask.revision) return staleSelection(input, state);
    }
    if (taskIds.some(id => !accessibleOutstandingTask(user.id, id))) {
      clearDialogue(state); return say(input, 'Your tasks have changed. Ask for your tasks again.');
    }
    return say(input, state.lastSpeech || dialoguePrompt(state));
  }
  if (name === 'BackIntent') return back(input, user, state);
  if (name === 'ListTasksIntent') return listTasks(input, user, state, false);
  if (name === 'OpenTaskIntent' || name === 'ListSubtasksIntent' || name === 'SetReminderIntent') {
    return searchTasks(input, user, state, slot('taskName'), name === 'SetReminderIntent' ? 'reminder' :
      name === 'ListSubtasksIntent' ? 'subtasks' : 'open', apiFetch);
  }
  if (name === 'OpenSubtaskIntent') return searchSubtasks(input, user, state, slot('subtaskName'), apiFetch);
  if (name === 'SelectOrdinalIntent' || name === 'SelectContextIntent') {
    if (state.filterPicker) {
      const ordinal = ordinalIndex(slot('ordinal') || slot('choice'));
      const picker = state.filterPicker, page = picker.items.slice(picker.offset, picker.offset + SELECTION_PAGE_SIZE);
      const answer = normaliseName(slot('choice')).replace(/^the\s+/, '').replace(/\s+one$/, '');
      const matches = ordinal === undefined ? page.filter(o => [o.name, o.label].some(v => normaliseName(v) === answer)) : page[ordinal] ? [page[ordinal]] : [];
      return matches.length === 1 ? selectFilter(input, user, state, matches[0].id) : say(input, 'That filter choice is ambiguous or outside this page. Choose a number on this page.');
    }
    if (!state.choices || state.selectedSubtask) return say(input, 'Ask for your tasks or open a task before choosing an item.');
    const ordinal = ordinalIndex(slot('ordinal') || slot('choice'));
    const page = state.choices.items.slice(state.choices.offset, state.choices.offset + SELECTION_PAGE_SIZE);
    const matches = ordinal === undefined ? contextualChoices(state.choices, slot('choice')) : page[ordinal] ? [page[ordinal]] : [];
    if (matches.length !== 1) return say(input, 'That choice is ambiguous or outside this page. Choose a number on this page, a unique group or task type, or cancel.');
    return chooseItem(input, user, state, matches[0].id, apiFetch);
  }
  if (name === 'AMAZON.NextIntent') return state.choices || state.filterPicker ? pageChoices(input, user, state, 1) : listTasks(input, user, state, true);
  if (name === 'AMAZON.PreviousIntent') return pageChoices(input, user, state, -1);
  if (name === 'CreateTaskIntent') {
    clearDialogue(state);
    state.draft = { title: titleValue(slot('title')), date: null, timeZone: await deviceZone(input, user, apiFetch), interval: null, unit: null, subtasks: [] };
    state.stage = state.draft.title && state.draft.title.length <= 255 ? 'date' : 'title';
    return say(input, state.stage === 'title' ? 'What is the task called? Say called followed by the title.' : 'When is it due? Say due tomorrow or give a date, or say no for no due date.');
  }
  const yes = name === 'AMAZON.YesIntent', no = name === 'AMAZON.NoIntent';
  if (['reminderTime','reminderConfirm'].includes(state.stage || '') && name === 'ReminderTimeIntent') {
    const task = accessibleOutstandingTask(user.id, state.reminderTaskId || '');
    if (!task || taskRevision(task) !== state.selectedTask?.revision) return staleSelection(input, state);
    return prepareReminder(input, user, state, task, slot('time'), apiFetch);
  }
  if (state.stage === 'reminderConfirm' && (yes || no)) {
    const reminder = state.reminder!;
    if (no) { clearDialogue(state); show(input, 'Reminder cancelled.'); return say(input, 'Reminder cancelled.'); }
    if (state.pendingAction?.kind !== 'reminder' || state.confirmation?.actionId !== state.pendingAction.id) {
      clearDialogue(state); return say(input, 'Please request the reminder again.');
    }
    const task = accessibleOutstandingTask(user.id, reminder.taskId);
    if (!task || task.due_date !== reminder.dueDate || taskRevision(task) !== reminder.targetRevision || reminder.timestamp <= Date.now()) {
      clearDialogue(state);
      return say(input, 'The task or due date has changed. Please request the reminder again.');
    }
    const system = input.requestEnvelope.context.System;
    if (!API_ENDPOINTS.has(system.apiEndpoint) || !system.apiAccessToken) return say(input, 'Alexa reminders are unavailable on this request.');
    clearDialogue(state);
    const permission = system.user.permissions?.scopes?.[REMINDERS_PERMISSION]?.status;
    if (permission !== 'GRANTED' && !system.user.permissions?.consentToken) {
      input.responseBuilder.withAskForPermissionsConsentCard([REMINDERS_PERMISSION]);
      return say(input, 'Please allow reminders using the permission card in the Alexa app, then ask me to set the reminder again.', true);
    }
    try {
      state.lastReminderId = await createTrackedReminder(user.id,task.id,system.user.userId,system.apiEndpoint,reminder.timestamp,reminder.timeZone,req.locale || 'en-GB',system.apiAccessToken,apiFetch);
    } catch (error) {
      if (error instanceof Error && error.message==='permission_required') input.responseBuilder.withAskForPermissionsConsentCard([REMINDERS_PERMISSION]);
      return say(input,'I could not confirm a new reminder. Check reminder status and the Alexa app before requesting another; an uncertain create will not be retried automatically.');
    }
    state.selectedTask={id:task.id,dueDate:task.due_date,revision:taskRevision(task)};
    const text = `Your Alexa reminder for ${task.title} is set. It is one occurrence. Say keep this reminder in sync with the task to request synchronization, or reminder status to check setup. Future occurrences require a fresh Alexa interaction.`;
    show(input,text,[{label:'Keep in sync',action:'reminderSync'},{label:'Future occurrence preference',action:'reminderFuture'},{label:'Reminder status',action:'reminderStatus'},{label:'Cancel reminder',action:'reminderCancel'}]); return say(input,text);
  }
  const draft = state.draft;
  if (!draft) return say(input, state.choices ? 'Choose a number or an unambiguous context from this page, or say cancel.' :
    'Ask for your tasks, say create a task, or ask me to remind you about a task.');
  if (state.stage === 'title' && name === 'CaptureTextIntent') {
    const title = titleValue(slot('title'));
    if (!title || title.length > 255) return say(input, 'Use a title between one and 255 characters. Say called followed by the title.');
    draft.title = title; state.stage = 'date';
    return say(input, 'When is it due? Say due followed by a date, or no for no due date.');
  }
  if (state.stage === 'date' && (name === 'DueDateIntent' || no)) {
    if (no) draft.date=null;
    if (!no) {
      try { zonedTimestamp(slot('date'), '00:00', draft.timeZone); } catch { return say(input, 'Please give a specific day, such as due tomorrow or due January tenth.'); }
      draft.date = slot('date');
    }
    state.stage = 'repeat';
    return say(input, 'Should this task repeat?');
  }
  if (state.stage === 'repeat' && (yes || no)) {
    if (no) { draft.interval=null; draft.unit=null; return askSubtasks(input, state); }
    state.stage = 'interval';
    return say(input, 'How often? Say repeat every one day, two weeks, one month, or one year.');
  }
  if (state.stage === 'interval' && name === 'RecurrenceIntent') {
    const interval = Number(slot('interval'));
    const raw = slot('unit').toLowerCase().replace(/s$/, '');
    const unit = ({ day: 'days', week: 'weeks', month: 'months', year: 'years' } as Record<string, string>)[raw];
    if (!Number.isInteger(interval) || interval < 1 || interval > 365 || !unit) return say(input, 'Use a whole number from one to 365 days, weeks, months, or years.');
    draft.interval = interval; draft.unit = unit;
    return askSubtasks(input, state);
  }
  if (state.stage === 'subtasks' && (yes || no)) {
    if (no) return confirmDraft(input, state);
    state.stage = 'subtask';
    return say(input, 'Say subtask followed by its title.');
  }
  if (state.stage === 'subtask' && name === 'CaptureTextIntent') {
    const title = titleValue(slot('title'));
    if (!title || title.length > 255) return say(input, 'Use a subtask title between one and 255 characters.');
    draft.subtasks.push(title);
    if (draft.subtasks.length === 50) return confirmDraft(input, state);
    state.stage = 'subtasks';
    return say(input, `Added ${title}. Would you like another subtask?`);
  }
  if (state.stage === 'confirm' && (yes || no)) {
    if (no) { clearDialogue(state); show(input, 'Task discarded.'); return say(input, 'Task discarded.'); }
    if (state.pendingAction?.kind !== 'create' || state.confirmation?.actionId !== state.pendingAction.id) {
      clearDialogue(state); return say(input, 'Please create the task again.');
    }
    saveAlexaTask(user.id, draft);
    clearDialogue(state);
    const text = `Created ${draft.title} in your TaskWhack account. ${draft.date ? 'To set a due reminder, say remind me about ' + draft.title + '.' : ''}`;
    show(input, text); return say(input, text);
  }
  return say(input, 'Please answer the last question, or say cancel to discard this conversation.');
}

export function createAlexaSkill(skillId: string, apiFetch: typeof fetch = fetch) {
  if (!skillId) throw new Error('Alexa skill ID is required');
  return SkillBuilders.custom().withSkillId(skillId).addRequestHandlers({
    canHandle: () => true,
    async handle(input) {
      if (input.requestEnvelope.session) input.attributesManager.setSessionAttributes({});
      if (input.requestEnvelope.request.type === 'Alexa.Presentation.APL.RuntimeError') return {};
      const early=input.requestEnvelope.request as any;
      const system=input.requestEnvelope.context.System;
      if (['Reminders.ReminderDeleted','Reminders.ReminderUpdated','Reminders.ReminderStarted','AlexaSkillEvent.SkillDisabled','AlexaSkillEvent.SkillPermissionChanged'].includes(early.type)) {
        const amazonId=system.user?.userId || early.body?.userId;
        const mapped=db.prepare('SELECT DISTINCT user_id FROM alexa_reminder_links WHERE amazon_user_id=?').all(amazonId || '') as {user_id:string}[];
        if (mapped.length===1) {
          if (early.type.startsWith('Reminders.')) {
            let tokens=early.body?.alertTokens || (early.body?.alertToken ? [early.body.alertToken] : []);
            if (typeof tokens==='string') { try { tokens=JSON.parse(tokens); } catch { tokens=[]; } }
            if (Array.isArray(tokens) && tokens.every(t=>typeof t==='string')) reminderEvent(mapped[0].user_id,amazonId,early.type,tokens,Date.parse(early.timestamp));
          } else if (early.type==='AlexaSkillEvent.SkillDisabled' || !Array.isArray(early.body?.acceptedPermissions) || !early.body.acceptedPermissions.some((p: any)=>p.scope===REMINDERS_PERMISSION)) await disconnectAmazonReminders(mapped[0].user_id,apiFetch);
        }
        return {};
      }
      if (!input.requestEnvelope.session) return {};
      const user = resolveAlexaUser(system.user.accessToken);
      if (!user) {
        const request = input.requestEnvelope.request;
        const help = request.type === 'IntentRequest' && ['AMAZON.HelpIntent', 'WhatCanIDoIntent', 'HelpTopicIntent', 'MoreHelpIntent', 'ResumeHelpIntent'].includes(request.intent.name);
        const text = help ? 'I can help you find tasks, create tasks and work through checklists. Please link your TaskWhack account using the card in the Alexa app. After linking, say open Jahosi taskwhack, then what can I do for a guided introduction.' : 'Please link your TaskWhack account in the Alexa app.';
        return input.responseBuilder.speak(text).withLinkAccountCard().withShouldEndSession(true).getResponse();
      }
      const sessionId = input.requestEnvelope.session?.sessionId;
      if (!sessionId) return say(input, 'Please open Jahosi taskwhack again.', true);
      if (input.requestEnvelope.request.type === 'SessionEndedRequest') {
        db.prepare('DELETE FROM alexa_dialogues WHERE session_id = ? AND user_id = ?').run(sessionId, user.id);
        input.attributesManager.setSessionAttributes({});
        return {};
      }
      const requestId = input.requestEnvelope.request.requestId;
      const now = Date.now();
      db.prepare('DELETE FROM alexa_requests WHERE expires_at < ?').run(now);
      db.prepare('DELETE FROM alexa_dialogues WHERE expires_at < ?').run(now);
      const cached = db.prepare('SELECT user_id, result FROM alexa_requests WHERE request_id = ?').get(requestId) as { user_id: string; result: string | null } | undefined;
      if (cached) {
        if (cached.user_id !== user.id) return say(input, 'This request cannot be processed.', true);
        if (!cached.result) return say(input, 'This request is already being processed. Check TaskWhack or the Alexa app before trying again.', true);
        // Never replay old task data or restore a consumed confirmation from a retry.
        input.attributesManager.setSessionAttributes({});
        return say(input, 'That request has already been processed. Check TaskWhack or the Alexa app for the result.', true);
      }
      db.prepare('INSERT INTO alexa_requests (request_id, user_id, expires_at) VALUES (?, ?, ?)').run(requestId, user.id, now + 24 * 3600000);
      // The database owns dialogue state. Session attributes and screen arguments are untrusted.
      const existing = db.prepare('SELECT state, in_flight FROM alexa_dialogues WHERE session_id = ? AND user_id = ?')
        .get(sessionId, user.id) as { state: string; in_flight: string | null } | undefined;
      if (existing?.in_flight) return say(input, 'An action is still being processed. Check TaskWhack or the Alexa app before trying again.', true);
      const state: State = existing ? JSON.parse(existing.state) : newDialogue(user.id);
      const attributes = { taskwhack: state };
      input.attributesManager.setSessionAttributes(attributes);
      db.prepare(`INSERT INTO alexa_dialogues (session_id, user_id, state, expires_at, in_flight) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(session_id, user_id) DO UPDATE SET in_flight = excluded.in_flight`)
        .run(sessionId, user.id, JSON.stringify(state), now + 20 * 60000, requestId);
      let response: Response;
      try { response = await handle(input, user, state, apiFetch); }
      catch {
        console.error('[alexa] Request could not be completed');
        clearDialogue(state);
        response = say(input, 'I could not confirm that action. Check TaskWhack or the Alexa app before trying again.', true);
      }
      db.transaction(() => {
        if (response.shouldEndSession) {
          db.prepare('DELETE FROM alexa_dialogues WHERE session_id = ? AND user_id = ?').run(sessionId, user.id);
        } else {
          db.prepare('UPDATE alexa_dialogues SET state = ?, expires_at = ?, in_flight = NULL WHERE session_id = ? AND user_id = ?')
            .run(JSON.stringify(state), Date.now() + 20 * 60000, sessionId, user.id);
        }
        db.prepare('UPDATE alexa_requests SET result = ? WHERE request_id = ? AND user_id = ?')
          .run('processed', requestId, user.id);
      })();
      // Selection snapshots can be large and contain private task context. They stay server-side.
      input.attributesManager.setSessionAttributes({});
      return response;
    },
  }).create();
}
