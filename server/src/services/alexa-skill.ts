import { HandlerInput, SkillBuilders } from 'ask-sdk-core';
import { IntentRequest, Response } from 'ask-sdk-model';
import db from '../db';
import { AlexaUser, resolveAlexaUser } from './alexa-account-linking';
import { AlexaTask, TaskDraft, dateInZone, outstandingTasks, pendingSubtasks, saveAlexaTask, zonedTimestamp } from './alexa-tasks';

const REMINDERS_PERMISSION = 'alexa::alerts:reminders:skill:readwrite';
const API_ENDPOINTS = new Set(['https://api.amazonalexa.com', 'https://api.eu.amazonalexa.com', 'https://api.fe.amazonalexa.com']);
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const titleValue = (value: string) => value.trim().slice(0, 256);
type Stage = 'title' | 'date' | 'repeat' | 'interval' | 'subtasks' | 'subtask' | 'confirm' | 'reminderTime' | 'reminderConfirm';
interface State {
  userId?: string;
  stage?: Stage; draft?: TaskDraft; listOffset?: number; subtaskId?: string; subtaskOffset?: number;
  reminder?: { taskId: string; timestamp: number; timeZone: string; dueDate: number };
  reminderTaskId?: string;
}

function say(input: HandlerInput, text: string, end = false): Response {
  const speech = escape(text).length > 4000 ? text.slice(0, 500) + '. See the Alexa app for the rest. Say next for the next page.' : text;
  const builder = input.responseBuilder.speak(escape(speech)).withShouldEndSession(end);
  if (!end) builder.reprompt(escape('You can ask for your tasks, create a task, or say cancel.'));
  return builder.getResponse();
}

function show(input: HandlerInput, text: string): void {
  text = text.slice(0, 6000);
  if (escape(text).length > 2000) text = text.slice(0, 300) + '…';
  input.responseBuilder.withSimpleCard('TaskWhack', text);
  if (input.requestEnvelope.context.System.device?.supportedInterfaces?.['Alexa.Presentation.APL']) {
    input.responseBuilder.addDirective({ type: 'Alexa.Presentation.APL.RenderDocument', token: 'taskwhack-tasks',
      document: { type: 'APL', version: '1.8', theme: 'dark', mainTemplate: { items: [{ type: 'ScrollView',
        width: '100vw', height: '100vh', item: { type: 'Text', text: '${payload.taskwhack.text}', fontSize: '28dp', padding: '24dp' } }] } },
      datasources: { taskwhack: { text: escape(text) } },
    });
  }
}

function listTasks(input: HandlerInput, user: AlexaUser, state: State, next: boolean): Response {
  const tasks = outstandingTasks(user.id);
  const offset = next ? (state.listOffset || 0) + 3 : 0;
  state.listOffset = offset;
  delete state.subtaskId;
  if (!tasks.length) return say(input, 'You have no outstanding tasks.');
  const page = tasks.slice(offset, offset + 3);
  if (!page.length) return say(input, 'That was the last page. Ask for your tasks to start again.');
  const lines = page.map(task => {
    const subs = pendingSubtasks(task.id);
    const due = task.due_date ? ` Due ${dateInZone(task.due_date, user.push_time_zone || 'UTC')}.` : ' No due date.';
    const repeat = task.recur_interval ? ` Repeats every ${task.recur_interval} ${task.recur_unit}.` : '';
    const details = subs.length ? ` Outstanding subtasks: ${subs.slice(0, 3).map(s => s.title).join('; ')}.${subs.length > 3 ? ` Plus ${subs.length - 3} more. Ask for subtasks for ${task.title}.` : ''}` : '';
    return task.title + '.' + due + repeat + details;
  });
  const more = offset + 3 < tasks.length;
  const text = `You have ${tasks.length} outstanding tasks. ${lines.join(' ')} ${more ? 'Say next for more tasks.' : 'That is the last page.'}`;
  show(input, text);
  return say(input, text);
}

function findTask(user: AlexaUser, name: string): { task?: AlexaTask; error?: string } {
  const matches = outstandingTasks(user.id).filter(t => t.title.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  if (matches.length > 1) return { error: 'Several outstanding tasks have that name. Give them different names in TaskWhack first.' };
  if (!matches.length) return { error: 'I could not find an outstanding task with that exact name. Ask for your tasks and try again.' };
  return { task: matches[0] };
}

function listSubtasks(input: HandlerInput, user: AlexaUser, state: State, name: string, next = false): Response {
  const match = next ? { task: outstandingTasks(user.id).find(t => t.id === state.subtaskId) } : findTask(user, name);
  if (!match.task) return say(input, match.error || 'That task is no longer outstanding.');
  const task = match.task, subs = pendingSubtasks(task.id), offset = next ? (state.subtaskOffset || 0) + 5 : 0;
  state.subtaskId = task.id; state.subtaskOffset = offset;
  const page = subs.slice(offset, offset + 5);
  const text = `${task.title} has ${subs.length} outstanding subtasks. ${page.map(s => s.title).join('; ')}. ${offset + 5 < subs.length ? 'Say next for more subtasks.' : 'That is the last page.'}`;
  show(input, text);
  return say(input, text);
}

function confirmDraft(input: HandlerInput, state: State): Response {
  const d = state.draft!;
  state.stage = 'confirm';
  const text = `Create ${d.title}, ${d.date ? 'due ' + d.date + ' in ' + d.timeZone : 'with no due date'}, ${d.interval ? 'repeating every ' + d.interval + ' ' + d.unit : 'without recurrence'}, with ${d.subtasks.length} subtasks${d.subtasks.length ? ', starting with ' + d.subtasks.slice(0, 3).join('; ') : ''}? Say yes to save, or no to discard.`;
  show(input, text);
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

async function prepareReminder(input: HandlerInput, user: AlexaUser, state: State, task: AlexaTask, time: string, apiFetch: typeof fetch): Promise<Response> {
  if (!task.due_date) return say(input, 'This task has no due date. Set one in TaskWhack first.');
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    state.stage = 'reminderTime'; state.reminderTaskId = task.id;
    return say(input, 'What time on the due date should I remind you? Say at nine A M, for example.');
  }
  const zone = await deviceZone(input, user, apiFetch);
  const date = dateInZone(task.due_date, zone);
  let timestamp: number;
  try { timestamp = zonedTimestamp(date, time, zone); } catch (error) { return say(input, (error as Error).message); }
  if (timestamp <= Date.now()) return say(input, 'That due date and time have already passed. Change the due date in TaskWhack or choose a later time.');
  state.reminder = { taskId: task.id, timestamp, timeZone: zone, dueDate: task.due_date };
  state.stage = 'reminderConfirm';
  return say(input, `Set one Alexa reminder for ${task.title} on ${date} at ${time} in ${zone}? This reminder will not follow later task changes. Say yes to set it.`);
}

async function handle(input: HandlerInput, user: AlexaUser, state: State, apiFetch: typeof fetch): Promise<Response> {
  const req = input.requestEnvelope.request;
  if (req.type === 'LaunchRequest') return listTasks(input, user, state, false);
  if (req.type !== 'IntentRequest') return say(input, 'Ask for your tasks or say create a task.');
  const intent = (req as IntentRequest).intent, name = intent.name;
  const slot = (key: string) => intent.slots?.[key]?.value || '';
  if (['AMAZON.CancelIntent', 'AMAZON.StopIntent', 'AMAZON.NavigateHomeIntent'].includes(name)) {
    delete state.draft; delete state.stage; delete state.reminder;
    return say(input, 'Goodbye.', true);
  }
  if (name === 'AMAZON.HelpIntent') return say(input, 'Ask what tasks are outstanding, say create a task, ask for subtasks for a task name, or say remind me about followed by the exact task name.');
  if (name === 'ListTasksIntent') { delete state.stage; delete state.draft; return listTasks(input, user, state, false); }
  if (name === 'ListSubtasksIntent') return listSubtasks(input, user, state, slot('taskName'));
  if (name === 'AMAZON.NextIntent') return state.subtaskId ? listSubtasks(input, user, state, '', true) : listTasks(input, user, state, true);
  if (name === 'CreateTaskIntent') {
    state.draft = { title: titleValue(slot('title')), date: null, timeZone: await deviceZone(input, user, apiFetch), interval: null, unit: null, subtasks: [] };
    state.stage = state.draft.title && state.draft.title.length <= 255 ? 'date' : 'title';
    return say(input, state.stage === 'title' ? 'What is the task called? Say called followed by the title.' : 'When is it due? Say due tomorrow or give a date, or say no for no due date.');
  }
  if (name === 'SetReminderIntent') {
    const found = findTask(user, slot('taskName'));
    if (!found.task) return say(input, found.error!);
    delete state.draft;
    return prepareReminder(input, user, state, found.task, '', apiFetch);
  }
  const yes = name === 'AMAZON.YesIntent', no = name === 'AMAZON.NoIntent';
  if (state.stage === 'reminderTime' && name === 'ReminderTimeIntent') {
    const task = outstandingTasks(user.id).find(t => t.id === state.reminderTaskId);
    if (!task) return say(input, 'That task is no longer outstanding.');
    return prepareReminder(input, user, state, task, slot('time'), apiFetch);
  }
  if (state.stage === 'reminderConfirm' && (yes || no)) {
    const reminder = state.reminder!;
    if (no) { delete state.stage; delete state.reminder; return say(input, 'Reminder cancelled.'); }
    const task = outstandingTasks(user.id).find(t => t.id === reminder.taskId);
    if (!task || task.due_date !== reminder.dueDate || reminder.timestamp <= Date.now()) {
      delete state.stage; delete state.reminder;
      return say(input, 'The task or due date has changed. Please request the reminder again.');
    }
    const system = input.requestEnvelope.context.System;
    if (!API_ENDPOINTS.has(system.apiEndpoint) || !system.apiAccessToken) return say(input, 'Alexa reminders are unavailable on this request.');
    delete state.stage; delete state.reminder;
    const permission = system.user.permissions?.scopes?.[REMINDERS_PERMISSION]?.status;
    if (permission !== 'GRANTED' && !system.user.permissions?.consentToken) {
      input.responseBuilder.withAskForPermissionsConsentCard([REMINDERS_PERMISSION]);
      return say(input, 'Please allow reminders using the permission card in the Alexa app, then ask me to set the reminder again.', true);
    }
    const result = await apiFetch(system.apiEndpoint + '/v1/alerts/reminders', {
      method: 'POST', headers: { Authorization: 'Bearer ' + system.apiAccessToken, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3500), redirect: 'error',
      body: JSON.stringify({ requestTime: new Date().toISOString(),
        trigger: { type: 'SCHEDULED_ABSOLUTE', scheduledTime: new Date(reminder.timestamp).toISOString(), timeZoneId: reminder.timeZone },
        alertInfo: { spokenInfo: { content: [{ locale: req.locale || 'en-GB', text: `Your TaskWhack task ${task.title} is due.` }] } },
        pushNotification: { status: 'ENABLED' } }),
    });
    if (result.status === 401 || result.status === 403) {
      input.responseBuilder.withAskForPermissionsConsentCard([REMINDERS_PERMISSION]);
      return say(input, 'Please check reminder permissions in the Alexa app, then request the reminder again.');
    }
    if (!result.ok) return say(input, 'Alexa did not accept the reminder. Please check the Alexa app and try again.');
    return say(input, `Your Alexa reminder for ${task.title} is set. Manage or delete it in the Alexa app if your task changes.`);
  }
  const draft = state.draft;
  if (!draft) return say(input, 'Ask for your tasks, say create a task, or ask me to remind you about a task.');
  if (state.stage === 'title' && name === 'CaptureTextIntent') {
    const title = titleValue(slot('title'));
    if (!title || title.length > 255) return say(input, 'Use a title between one and 255 characters. Say called followed by the title.');
    draft.title = title; state.stage = 'date';
    return say(input, 'When is it due? Say due followed by a date, or no for no due date.');
  }
  if (state.stage === 'date' && (name === 'DueDateIntent' || no)) {
    if (!no) {
      try { zonedTimestamp(slot('date'), '00:00', draft.timeZone); } catch { return say(input, 'Please give a specific day, such as due tomorrow or due January tenth.'); }
      draft.date = slot('date');
    }
    state.stage = 'repeat';
    return say(input, 'Should this task repeat?');
  }
  if (state.stage === 'repeat' && (yes || no)) {
    if (no) return askSubtasks(input, state);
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
    if (no) { delete state.stage; delete state.draft; return say(input, 'Task discarded.'); }
    saveAlexaTask(user.id, draft);
    delete state.stage; delete state.draft;
    return say(input, `Created ${draft.title} in your TaskWhack account. ${draft.date ? 'To set a due reminder, say remind me about ' + draft.title + '.' : ''}`);
  }
  return say(input, 'Please answer the last question, or say cancel to discard this conversation.');
}

export function createAlexaSkill(skillId: string, apiFetch: typeof fetch = fetch) {
  if (!skillId) throw new Error('Alexa skill ID is required');
  return SkillBuilders.custom().withSkillId(skillId).addRequestHandlers({
    canHandle: () => true,
    async handle(input) {
      if (input.requestEnvelope.request.type === 'SessionEndedRequest') return {};
      const user = resolveAlexaUser(input.requestEnvelope.context.System.user.accessToken);
      if (!user) return input.responseBuilder.speak('Please link your TaskWhack account in the Alexa app.').withLinkAccountCard().withShouldEndSession(true).getResponse();
      const requestId = input.requestEnvelope.request.requestId;
      const now = Date.now();
      db.prepare('DELETE FROM alexa_requests WHERE expires_at < ?').run(now);
      const cached = db.prepare('SELECT user_id, result FROM alexa_requests WHERE request_id = ?').get(requestId) as { user_id: string; result: string | null } | undefined;
      if (cached) {
        if (cached.user_id !== user.id) return say(input, 'This request cannot be processed.', true);
        if (!cached.result) return say(input, 'This request is already being processed. Check TaskWhack or the Alexa app before trying again.', true);
        const result = JSON.parse(cached.result);
        input.attributesManager.setSessionAttributes(result.attributes);
        return result.response;
      }
      db.prepare('INSERT INTO alexa_requests (request_id, user_id, expires_at) VALUES (?, ?, ?)').run(requestId, user.id, now + 24 * 3600000);
      const attributes = input.attributesManager.getSessionAttributes();
      const state: State = attributes.taskwhack?.userId === user.id ? attributes.taskwhack : { userId: user.id };
      attributes.taskwhack = state;
      let response: Response;
      try { response = await handle(input, user, state, apiFetch); }
      catch {
        console.error('[alexa] Request could not be completed');
        response = say(input, 'I could not confirm that action. Check TaskWhack or the Alexa app before trying again.', true);
      }
      input.attributesManager.setSessionAttributes(attributes);
      db.prepare('UPDATE alexa_requests SET result = ? WHERE request_id = ? AND user_id = ?')
        .run(JSON.stringify({ response, attributes }), requestId, user.id);
      return response;
    },
  }).create();
}
