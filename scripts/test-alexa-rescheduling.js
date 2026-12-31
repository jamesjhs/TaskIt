const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'selection-test-only';
const db = require('../server/dist/db').default;
const { createAlexaSkill } = require('../server/dist/services/alexa-skill');
const { issueAlexaTokens } = require('../server/dist/services/alexa-account-linking');
const { saveAlexaTask } = require('../server/dist/services/alexa-tasks');
const appId = 'amzn1.ask.skill.selection-test';
let attrs = {}, sessionId = randomUUID(), access;
const reminders = [];
const skill = createAlexaSkill(appId, async (url, options) => {
  if (url.endsWith('/settings/System.timeZone')) return { ok: true, json: async () => 'Europe/London' };
  reminders.push(JSON.parse(options.body));
  return { ok: true, status: 201 };
});
const draft = { date: '2099-01-10', timeZone: 'Europe/London', interval: null, unit: null, subtasks: [] };
const task = (title, user = 'owner', extra = {}) => saveAlexaTask(user, { ...draft, title, ...extra });
const speech = result => result.response.outputSpeech?.ssml || '';
const screen = result => result.response.directives?.find(d => d.type === 'Alexa.Presentation.APL.RenderDocument');
function envelope(name, slots = {}, options = {}) {
  const user = { userId: 'amazon-test', accessToken: options.access || access,
    permissions: { scopes: { 'alexa::alerts:reminders:skill:readwrite': { status: 'GRANTED' } } } };
  return { version: '1.0', session: { new: false, sessionId: options.sessionId || sessionId,
    application: { applicationId: appId }, user, attributes: structuredClone(attrs) },
    context: { System: { application: { applicationId: appId }, user,
      device: { deviceId: 'test-device', supportedInterfaces: options.screen ? { 'Alexa.Presentation.APL': {} } : {} },
      apiEndpoint: 'https://api.eu.amazonalexa.com', apiAccessToken: 'mock-api-token' } },
    request: { type: 'IntentRequest', requestId: options.requestId || randomUUID(), locale: 'en-GB',
      timestamp: new Date().toISOString(), intent: { name,
        slots: Object.fromEntries(Object.entries(slots).map(([name, value]) => [name, { name, value }])) } } };
}
function storedAttributes() {
  const row = db.prepare("SELECT state FROM alexa_dialogues WHERE session_id = ? AND user_id = 'owner'").get(sessionId);
  return { taskwhack: row ? JSON.parse(row.state) : {} };
}
async function invoke(name, slots, options) {
  const result = await skill.invoke(envelope(name, slots, options)); attrs = storedAttributes(); return result;
}
function touch(render, action, id = '', options = {}) {
  const e = envelope('unused', {}, { ...options, screen: true });
  e.context['Alexa.Presentation.APL'] = { token: render.token };
  e.request = { type: 'Alexa.Presentation.APL.UserEvent', token: render.token,
    arguments: [render.token, action, id], requestId: options.requestId || randomUUID(),
    locale: 'en-GB', timestamp: new Date().toISOString() };
  return e;
}
async function tap(render, action, id = '') {
  const result = await skill.invoke(touch(render, action, id)); attrs = storedAttributes(); return result;
}
function fresh() { sessionId = randomUUID(); attrs = {}; }

function writePreview(name, result) {
  if (process.env.ALEXA_EXTENDED_PREVIEWS !== '1') return;
  const fs = require('node:fs'); fs.mkdirSync('outputs/alexa-prompts06-07', { recursive: true });
  fs.writeFileSync('outputs/alexa-prompts06-07/' + name + '.json', JSON.stringify(screen(result), null, 2) + '\n');
}
let server;
async function main() {
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at, push_time_zone)
    VALUES (?, ?, ?, 'unused', ?, 'Europe/London')`).run(user, user, user + '@example.test', Date.now());
  access = issueAlexaTokens('owner', 0).access_token;
  const otherAccess = issueAlexaTokens('other', 0).access_token;
  const row = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  const express = require('express'), jwt = require('jsonwebtoken');
  const app = express(); app.use(express.json()); app.use('/tasks', require('../server/dist/routes/tasks').default);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  async function web(path, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/tasks/${path}`, { method,
      headers: { Authorization: 'Bearer ' + jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.equal(response.status, 200); return response.json();
  }

  const { dueOnDay, exactDue, addCalendarDays, resolveMoveDay } = require('../server/dist/services/alexa-rescheduling');
  const { zonedTimestamp, dateInZone } = require('../server/dist/services/alexa-tasks');
  const { HELP_EXAMPLES } = require('../server/dist/services/alexa-help');
  const noteCount = id => db.prepare('SELECT COUNT(*) n FROM task_notes WHERE task_id = ?').get(id).n;
  const original = zonedTimestamp('2099-01-10', '14:25:30', 'Europe/London') + 123;
  const targetDay = '2099-02-15';
  // Actual web endpoint, voice and touch produce the same due date/audit effect.
  for (const mode of ['web', 'voice', 'touch']) {
    fresh(); const id = task('Move ' + mode, 'owner', { interval: 1, unit: 'weeks', subtasks: ['Retain item'] });
    db.prepare('UPDATE tasks SET due_date = ?, original_due_date = ? WHERE id = ?').run(original, original, id);
    const before = row(id), proposed = dueOnDay(original, targetDay, 'Europe/London');
    if (mode === 'web') await web(id + '/defer', 'PATCH', { dueDate: proposed });
    else {
      let result = await invoke('OpenTaskIntent', { taskName: before.title }, { screen: true });
      result = mode === 'touch' ? await tap(screen(result), 'dateChoose') : await invoke('ChangeSelectedDateIntent');
      assert.match(speech(result), /specific day/);
      result = await invoke('DueDateIntent', { date: targetDay }, { screen: true });
      assert.match(speech(result), /2099-01-10 at 14:25:30/); assert.match(speech(result), /2099-02-15 at 14:25:30/);
      if (mode === 'touch') writePreview('date-confirmation-preview-input', result);
      assert.match(speech(result), /Europe\/London/); assert.match(speech(result), /reminders are queued separately/);
      assert.equal(row(id).due_date, original); assert.equal(noteCount(id), 0);
      const event = mode === 'touch' ? touch(screen(result), 'confirm') : envelope('AMAZON.YesIntent');
      result = await skill.invoke(event); attrs = storedAttributes(); assert.match(speech(result), /Due date updated/);
      if (mode === 'touch') writePreview('date-detail-preview-input', result);
      await skill.invoke(event); await invoke('AMAZON.YesIntent');
    }
    const after = row(id); assert.equal(after.due_date, proposed); assert.equal(after.original_due_date, original);
    for (const key of ['recur_interval', 'recur_unit', 'status', 'archived', 'xp_claimed', 'recurrence_spawned', 'notify_email', 'notify_1day']) assert.equal(after[key], before[key]);
    assert.equal(noteCount(id), 1); assert.equal(db.prepare('SELECT COUNT(*) n FROM task_subtasks WHERE task_id = ?').get(id).n, 1);
    const note = db.prepare('SELECT note FROM task_notes WHERE task_id = ?').get(id).note;
    assert.match(note, /System: Deadline deferred from 2099-01-10 to 2099-02-15/);
  }
  // Forward paths for all newly advertised date examples, including explicit base selection.
  fresh(); const bills = task('pay bills'), plants = task('water plants'), week = task('plan the week');
  await invoke('HelpTopicIntent', { topic: 'due dates' });
  let e = HELP_EXAMPLES.moveDate; let result = await invoke(e.intent, e.slots); assert.equal(row(bills).due_date, zonedTimestamp('2099-01-10', '00:00', 'Europe/London'));
  await invoke('AMAZON.YesIntent'); assert.equal(dateInZone(row(bills).due_date, 'Europe/London'), resolveMoveDay('friday', 'Europe/London'));
  const plantsBefore = row(plants).due_date;
  await invoke('HelpTopicIntent', { topic: 'rescheduling' }); e = HELP_EXAMPLES.deferDate; result = await invoke(e.intent, e.slots, { screen: true });
  assert.match(speech(result), /Count from today or its existing due date/); assert.equal(row(plants).due_date, plantsBefore);
  e = HELP_EXAMPLES.deferDue; result = await invoke(e.intent); assert.match(speech(result), /2099-01-12/);
  await invoke('AMAZON.YesIntent'); assert.equal(dateInZone(row(plants).due_date, 'Europe/London'), '2099-01-12');
  await invoke(HELP_EXAMPLES.deferDate.intent, HELP_EXAMPLES.deferDate.slots); await invoke(HELP_EXAMPLES.deferToday.intent); await invoke('AMAZON.YesIntent');
  assert.equal(dateInZone(row(plants).due_date, 'Europe/London'), addCalendarDays(dateInZone(Date.now(), 'Europe/London'), 2));
  await invoke('HelpTopicIntent', { topic: 'due dates' }); e = HELP_EXAMPLES.removeDate; result = await invoke(e.intent, e.slots, { screen: true });
  assert.notEqual(row(week).due_date, null); assert.match(speech(result), /to no due date/); await tap(screen(result), 'confirm'); assert.equal(row(week).due_date, null);
  const removedNotes = noteCount(week); await invoke(e.intent, e.slots); result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /already set/); assert.equal(noteCount(week), removedNotes);
  await invoke('OpenTaskIntent', { taskName: 'plan the week' }); await invoke('HelpTopicIntent', { topic: 'due dates' });
  await invoke(HELP_EXAMPLES.changeDate.intent); await invoke(HELP_EXAMPLES.due.intent, { date: targetDay }); await invoke('AMAZON.YesIntent');
  assert.equal(dateInZone(row(week).due_date, 'Europe/London'), targetDay);
  // Voice or touch Tomorrow is a confirmed local day change, with refreshed detail and filtered Back list.
  const todayId = task('Today membership', 'owner', { date: dateInZone(Date.now(), 'Europe/London') });
  result = await invoke('TodayTasksIntent', {}, { screen: true }); await tap(screen(result), 'select', todayId);
  result = await invoke('MoveSelectedTomorrowIntent', {}, { screen: true }); const todayBefore = row(todayId).due_date;
  assert.equal(row(todayId).due_date, todayBefore); await tap(screen(result), 'confirm');
  result = await invoke('BackIntent'); assert(!attrs.taskwhack.choices.items.some(c => c.id === todayId));
  assert.equal(attrs.taskwhack.filters.view, 'today');
  const noDate = task('No due date', 'owner', { date: null }); await invoke('DeferTaskIntent', { target: 'No due date by two days' });
  result = await invoke('DeferFromDueDateIntent'); assert.match(speech(result), /has no due date.*from today/); assert.equal(row(noDate).due_date, null);
  await invoke('DeferFromTodayIntent'); await invoke('AMAZON.YesIntent'); assert.notEqual(row(noDate).due_date, null);
  // Ambiguous dates and invalid intervals write nothing, discard old confirmations and have a working recovery.
  const invalid = task('Invalid date');
  for (const date of ['2099-W02', '2099-02-30', '', '2099-02', '2099-01-10T12:00']) {
    await invoke('ChangeTaskDateIntent', { taskName: 'Invalid date' }); result = await invoke('DueDateIntent', { date });
    assert.match(speech(result), /valid specific day/); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(invalid), 0);
  }
  for (const target of ['Invalid date by 0 days', 'Invalid date by 1.5 days', 'Invalid date by 366 days', 'Invalid date by -2 days']) {
    await invoke('RemoveDueDateIntent', { taskName: 'Invalid date' }); result = await invoke('DeferTaskIntent', { target }); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(invalid), 0);
  }
  await invoke('MoveTaskIntent', { target: 'Invalid date to next week' }); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(invalid), 0);
  // No, Back, Cancel, ordinary creation/filter/action changes leave the date untouched.
  for (const exit of ['AMAZON.NoIntent', 'BackIntent', 'AMAZON.CancelIntent', 'CreateTaskIntent', 'ClearFiltersIntent', 'CompleteSelectedSubtaskIntent']) {
    fresh(); await invoke('RemoveDueDateIntent', { taskName: 'Invalid date' }); await invoke(exit); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(invalid), 0);
  }
  // Help is a barrier; Resume and Repeat reconstruct exact dates, fresh controls and revisions.
  result = await invoke('RemoveDueDateIntent', { taskName: 'Invalid date' }, { screen: true }); const secure = screen(result);
  await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); await invoke('AMAZON.NoIntent'); assert.equal(noteCount(invalid), 0);
  result = await invoke('ResumeHelpIntent', {}, { screen: true }); assert.match(speech(result), /2099-01-10.*no due date/);
  await skill.invoke(touch(secure, 'confirm')); assert.equal(noteCount(invalid), 0);
  await skill.invoke(touch(screen(result), 'confirm', '', { access: otherAccess })); assert.equal(noteCount(invalid), 0);
  await skill.invoke(touch(screen(result), 'confirm', invalid)); assert.equal(noteCount(invalid), 0);
  await invoke('AMAZON.HelpIntent'); result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /Change .*Invalid date/);
  db.prepare('UPDATE tasks SET due_date = due_date + 1000 WHERE id = ?').run(invalid);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(noteCount(invalid), 0);
  // Duplicate names retain the original date action through voice/touch choices.
  const d1 = task('Duplicate date'), d2 = task('Duplicate date'); await invoke('MoveTaskIntent', { target: 'Duplicate date to tomorrow' }, { screen: true });
  const chosen = attrs.taskwhack.choices.items[1].id;
  result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); result = await tap(screen(result), 'select', chosen);
  assert.equal(noteCount(chosen), 0); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(chosen), 1); assert.equal(noteCount(chosen === d1 ? d2 : d1), 0);
  // Time-zone or local-day changes invalidate a held proposal; session expiry/account revocation do too.
  for (const mutation of ['zone', 'day', 'expiry', 'archive', 'category', 'delete']) {
    fresh(); const id = task('Stale ' + mutation); await invoke('RemoveDueDateIntent', { taskName: row(id).title });
    if (mutation === 'zone') db.prepare("UPDATE users SET push_time_zone = 'America/New_York' WHERE id = 'owner'").run();
    if (mutation === 'day') { const state = attrs.taskwhack; state.dateDraft.day = '2000-01-01'; db.prepare('UPDATE alexa_dialogues SET state = ? WHERE session_id = ?').run(JSON.stringify(state), sessionId); }
    if (mutation === 'expiry') db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
    if (mutation === 'archive') db.prepare('UPDATE tasks SET archived = 1 WHERE id = ?').run(id);
    if (mutation === 'category') db.prepare('UPDATE tasks SET is_sporadic = 1 WHERE id = ?').run(id);
    if (mutation === 'delete') { db.prepare('DELETE FROM tasks WHERE id = ?').run(id); }
    await invoke('AMAZON.YesIntent'); assert.equal(noteCount(id), 0);
    db.prepare("UPDATE users SET push_time_zone = 'Europe/London' WHERE id = 'owner'").run();
  }
  const privateId = task('Private date', 'other'); await invoke('RemoveDueDateIntent', { taskName: 'Private date' }); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(privateId), 0);
  // Exact wall-clock preservation across DST; gaps reject; folds use the established earlier occurrence.
  const beforeDst = zonedTimestamp('2027-03-27', '09:15:30', 'Europe/London') + 456;
  const afterDst = dueOnDay(beforeDst, '2027-03-29', 'Europe/London'); assert.equal(afterDst - beforeDst, 47 * 3600000); assert.equal(afterDst % 1000, 456);
  const midnight = dueOnDay(zonedTimestamp('2027-03-27', '00:00', 'Europe/London'), '2027-03-29', 'Europe/London'); assert.match(exactDue(midnight, 'Europe/London'), /00:00:00/);
  const gap = task('Clock gap'); db.prepare('UPDATE tasks SET due_date = ? WHERE id = ?').run(zonedTimestamp('2027-03-27', '01:30', 'Europe/London'), gap);
  await invoke('ChangeTaskDateIntent', { taskName: 'Clock gap' }); result = await invoke('DueDateIntent', { date: '2027-03-28' }); assert.match(speech(result), /does not exist/); await invoke('AMAZON.YesIntent'); assert.equal(noteCount(gap), 0);
  assert.equal(new Date(dueOnDay(zonedTimestamp('2027-10-30', '01:30', 'Europe/London'), '2027-10-31', 'Europe/London')).toISOString(), '2027-10-31T00:30:00.000Z');
  const rollback = task('Rollback date'); await invoke('RemoveDueDateIntent', { taskName: 'Rollback date' }); const rollbackBefore = row(rollback).due_date;
  db.exec("CREATE TRIGGER fail_date_note BEFORE INSERT ON task_notes BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /could not confirm/); assert.equal(row(rollback).due_date, rollbackBefore); db.exec('DROP TRIGGER fail_date_note');
  const revoked = task('Revoked date'); await invoke('RemoveDueDateIntent', { taskName: 'Revoked date' }); db.prepare("UPDATE users SET token_version = 1 WHERE id = 'owner'").run();
  await invoke('AMAZON.YesIntent'); assert.equal(noteCount(revoked), 0);
  assert.equal(reminders.length, 0);
  console.log('Alexa rescheduling: web/voice/touch parity, confirmed moves/removal, deferral bases, help, time preservation/DST, retries, filters, stale state and isolation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
