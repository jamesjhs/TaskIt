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

  const { HELP_EXAMPLES } = require('../server/dist/services/alexa-help');
  const { lastDoneLabel } = require('../server/dist/services/alexa-rescheduling');
  const make = (title, owner = 'owner') => { const id = task(title, owner, { date: null }); db.prepare('UPDATE tasks SET is_sporadic = 1 WHERE id = ?').run(id); return id; };
  const history = id => db.prepare("SELECT * FROM task_history WHERE task_id = ? AND action = 'completed_sporadic' ORDER BY timestamp DESC, id DESC").all(id);
  const xp = () => db.prepare('SELECT COALESCE(SUM(xp), 0) n FROM user_skills').get().n;
  // Empty lists and histories have no fake completion date or impossible paging controls.
  let result = await invoke('ListSporadicTasksIntent', {}, { screen: true }); assert.match(speech(result), /No sporadic tasks.*website/);
  assert(!screen(result).datasources.taskwhack.actions.some(a => ['next', 'previous'].includes(a.action)));
  const ordinary = task('clean the filter'), own = make('clean the filter');
  await invoke('HelpTopicIntent', { topic: 'sporadic tasks' }); result = await invoke(HELP_EXAMPLES.sporadicList.intent, {}, { screen: true });
  assert.match(speech(result), /sporadic task.*last done not recorded yet/); assert.equal(attrs.taskwhack.choices.items.length, 1); assert.equal(attrs.taskwhack.choices.items[0].id, own);
  writePreview('sporadic-list-preview-input', result);
  result = await tap(screen(result), 'select', own); writePreview('sporadic-detail-preview-input', result); assert.match(speech(result), /mark this sporadic task done/);
  await invoke('HelpTopicIntent', { topic: 'sporadic history' }); let e = HELP_EXAMPLES.sporadicLast; result = await invoke(e.intent, e.slots); assert.match(speech(result), /not recorded yet/); assert.equal(history(own).length, 0);
  e = HELP_EXAMPLES.sporadicHistory; result = await invoke(e.intent, e.slots, { screen: true }); assert.match(speech(result), /Recent recorded completions: not recorded yet/);
  assert(!screen(result).datasources.taskwhack.actions.some(a => a.action === 'next'));
  // Every taught completion path leads to the correct stable sporadic ID, with no write before yes.
  const beforeXp = xp(); await invoke('HelpTopicIntent', { topic: 'completion' }); e = HELP_EXAMPLES.sporadicDone;
  result = await invoke(e.intent, e.slots, { screen: true }); assert.match(speech(result), /Record another completion now/); assert.equal(history(own).length, 0);
  await invoke('AMAZON.HelpIntent'); result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); assert.match(speech(result), /Record another completion now/); writePreview('sporadic-confirmation-preview-input', result);
  const event = touch(screen(result), 'confirm'); result = await skill.invoke(event); attrs = storedAttributes();
  assert.match(speech(result), /Recorded the completion/); assert.equal(history(own).length, 1); assert.equal(xp() - beforeXp, 50); assert.equal(row(own).status, 'not_started'); assert.equal(row(own).archived, 0);
  assert.equal(row(own).last_completed_at, history(own)[0].timestamp); assert.equal(row(ordinary).status, 'not_started'); assert.equal(history(ordinary).length, 0);
  const savedTimestamp = row(own).last_completed_at, savedXp = xp(); await skill.invoke(event); await invoke('AMAZON.YesIntent'); assert.equal(history(own).length, 1); assert.equal(row(own).last_completed_at, savedTimestamp); assert.equal(xp(), savedXp);
  // A genuinely new Mark done + confirmation records a second event and reward, even in the same millisecond.
  await invoke('OpenSporadicTaskIntent', { taskName: 'clean the filter' }); await invoke('HelpTopicIntent', { topic: 'completion' });
  await invoke(HELP_EXAMPLES.sporadicSelected.intent); assert.equal(history(own).length, 1); await invoke('AMAZON.YesIntent'); assert.equal(history(own).length, 2); assert.equal(xp() - savedXp, 50);
  await invoke('OpenSporadicTaskIntent', { taskName: 'clean the filter' }); result = await invoke(HELP_EXAMPLES.selectedHistory.intent); assert.match(speech(result), /last done today/);
  assert.equal(history(own).length, 2);
  // Actual web endpoint and voice/touch use the same repeatable history/reward operation.
  for (const mode of ['web', 'voice', 'touch']) {
    fresh(); const id = make('Sporadic parity ' + mode), before = xp();
    if (mode === 'web') await web(id + '/complete-sporadic', 'PUT', {});
    else {
      result = await invoke('OpenSporadicTaskIntent', { taskName: row(id).title }, { screen: true });
      result = mode === 'touch' ? await tap(screen(result), 'sporadicDone') : await invoke('CompleteSelectedSporadicIntent');
      assert.equal(history(id).length, 0); await invoke('AMAZON.YesIntent');
    }
    assert.equal(history(id).length, 1); assert.equal(xp() - before, 50); assert.equal(row(id).status, 'not_started'); assert.equal(row(id).archived, 0); assert.equal(row(id).recurrence_spawned, 0);
    assert.equal(row(id).completed_by, 'owner');
  }
  // Event count is part of the revision even when clock timestamps do not advance.
  const frozen = make('Same millisecond'), realNow = Date.now, frozenNow = realNow();
  Date.now = () => frozenNow;
  try {
    await invoke('CompleteSporadicTaskIntent', { taskName: 'Same millisecond' }); const oldSession = sessionId;
    fresh(); await invoke('CompleteSporadicTaskIntent', { taskName: 'Same millisecond' }); await invoke('AMAZON.YesIntent');
    sessionId = oldSession; await invoke('AMAZON.YesIntent'); assert.equal(history(frozen).length, 1);
    await invoke('CompleteSporadicTaskIntent', { taskName: 'Same millisecond' }); await invoke('AMAZON.YesIntent');
    assert.equal(history(frozen).length, 2); assert.equal(history(frozen)[0].timestamp, history(frozen)[1].timestamp);
  } finally { Date.now = realNow; }
  // Website and Alexa share list membership and last-done ordering; ordinary tasks remain separate.
  const webList = await web('sporadic'); await invoke('ListSporadicTasksIntent'); assert.deepEqual(attrs.taskwhack.choices.items.map(c => c.id), webList.map(t => t.id));
  await invoke('ListTasksIntent'); assert(!attrs.taskwhack.choices.items.some(c => c.id === own));
  // Paged history uses stable event snapshots, no deletion or backdate actions, and validates changes.
  const paged = make('Paged history');
  for (let i = 0; i < 8; i++) await web(paged + '/complete-sporadic', 'PUT', {});
  result = await invoke('SporadicHistoryIntent', { taskName: 'Paged history' }, { screen: true }); assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'next'));
  writePreview('sporadic-history-preview-input', result);
  const firstPage = attrs.taskwhack.sporadicHistory.entries.slice(0, 3).map(h => h.id);
  await invoke('AMAZON.NextIntent'); assert.equal(attrs.taskwhack.sporadicHistory.offset, 3);
  await invoke('AMAZON.PreviousIntent'); assert.deepEqual(attrs.taskwhack.sporadicHistory.entries.slice(0, 3).map(h => h.id), firstPage);
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /Say next/); assert.doesNotMatch(speech(result), /Say previous/);
  await invoke('BackIntent'); assert.equal(attrs.taskwhack.sporadicView, 'detail');
  // Duplicate titles disambiguate only within sporadic tasks and retain completion/history intent.
  const duplicate1 = make('Duplicate sporadic'), duplicate2 = make('Duplicate sporadic'); task('Duplicate sporadic');
  await invoke('CompleteSporadicTaskIntent', { taskName: 'Duplicate sporadic' }); assert.equal(attrs.taskwhack.choices.items.length, 2);
  const chosen = attrs.taskwhack.choices.items[1].id; await invoke('SelectOrdinalIntent', { ordinal: 'second' }); await invoke('AMAZON.YesIntent'); assert.equal(history(chosen).length, 1); assert.equal(history(chosen === duplicate1 ? duplicate2 : duplicate1).length, 0);
  result = await invoke('CompleteTaskIntent', { taskName: 'clean the filter' });
  await invoke('SelectContextIntent', { choice: 'sporadic' }); result = await invoke('AMAZON.YesIntent'); assert.equal(history(own).length, 2); assert.equal(row(own).archived, 0);
  // Cancellation, guide barriers, stale/foreign screens and changed/revoked records cannot record another completion.
  const safe = make('Safe sporadic');
  for (const exit of ['AMAZON.NoIntent', 'BackIntent', 'AMAZON.CancelIntent', 'CreateTaskIntent', 'ClearFiltersIntent', 'CompleteSelectedSubtaskIntent', 'DueDateIntent', 'DeferFromTodayIntent']) {
    await invoke('CompleteSporadicTaskIntent', { taskName: 'Safe sporadic' }); await invoke(exit); await invoke('AMAZON.YesIntent'); assert.equal(history(safe).length, 0);
  }
  result = await invoke('CompleteSporadicTaskIntent', { taskName: 'Safe sporadic' }, { screen: true }); const secure = screen(result);
  await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); assert.equal(history(safe).length, 0);
  result = await invoke('ResumeHelpIntent', {}, { screen: true }); assert.match(speech(result), /Record another completion now/);
  await skill.invoke(touch(secure, 'confirm')); await skill.invoke(touch(screen(result), 'confirm', safe)); await skill.invoke(touch(screen(result), 'confirm', '', { access: otherAccess })); assert.equal(history(safe).length, 0);
  await invoke('AMAZON.YesIntent'); assert.equal(history(safe).length, 1);
  // Two confirmations against one revision cannot both reward; a new confirmed action remains allowed later.
  fresh(); await invoke('CompleteSporadicTaskIntent', { taskName: 'Safe sporadic' }); const firstSession = sessionId;
  fresh(); await invoke('CompleteSporadicTaskIntent', { taskName: 'Safe sporadic' }); await invoke('AMAZON.YesIntent'); const rewardAfter = xp();
  sessionId = firstSession; result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(history(safe).length, 2); assert.equal(xp(), rewardAfter);
  for (const change of ['rename', 'archive', 'category', 'history', 'delete', 'expiry']) {
    fresh(); const id = make('Stale sporadic ' + change); await invoke('CompleteSporadicTaskIntent', { taskName: row(id).title });
    if (change === 'rename') db.prepare("UPDATE tasks SET title = 'Changed' WHERE id = ?").run(id);
    if (change === 'archive') db.prepare('UPDATE tasks SET archived = 1 WHERE id = ?').run(id);
    if (change === 'category') db.prepare('UPDATE tasks SET is_sporadic = 0 WHERE id = ?').run(id);
    if (change === 'history') db.prepare("INSERT INTO task_history (id, task_id, user_id, action, timestamp) VALUES (?, ?, 'owner', 'completed_sporadic', ?)").run(randomUUID(), id, Date.now());
    if (change === 'delete') db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (change === 'expiry') db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
    const before = history(id).length; await invoke('AMAZON.YesIntent'); assert.equal(history(id).length, before);
  }
  const privateId = make('Private sporadic', 'other');
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());
  db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(privateId);
  await invoke('SporadicHistoryIntent', { taskName: 'Private sporadic' }); await invoke('CompleteSporadicTaskIntent', { taskName: 'Private sporadic' }); await invoke('AMAZON.YesIntent'); assert.equal(history(privateId).length, 0);
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(privateId);
  await invoke('CompleteSporadicTaskIntent', { taskName: 'Private sporadic' }); db.prepare("DELETE FROM group_members WHERE user_id = 'owner'").run();
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(history(privateId).length, 0);
  // Local calendar labels correctly span DST, midnight and future imported last-done values.
  assert.equal(lastDoneLabel(null, 'Europe/London'), 'last done not recorded yet');
  assert.equal(lastDoneLabel(Date.parse('2027-03-28T00:30Z'), 'Europe/London', Date.parse('2027-03-28T23:30Z')), 'last done 1 day ago');
  assert.equal(lastDoneLabel(Date.parse('2027-10-31T00:30Z'), 'Europe/London', Date.parse('2027-10-31T01:30Z')), 'last done today');
  assert.match(lastDoneLabel(Date.now() + 2 * 86400000, 'Europe/London'), /future day/);
  const markup = make('<b>Clean & rinse</b>'); result = await invoke('CompleteSporadicTaskIntent', { taskName: row(markup).title }, { screen: true }); assert.match(speech(result), /&lt;b&gt;/); assert.doesNotMatch(speech(result), /<b>/);
  const rollback = make('Rollback sporadic'); await invoke('CompleteSporadicTaskIntent', { taskName: row(rollback).title });
  db.exec("CREATE TRIGGER fail_sporadic_history BEFORE INSERT ON task_history BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /could not confirm/); assert.equal(row(rollback).last_completed_at, null); db.exec('DROP TRIGGER fail_sporadic_history');
  const revoked = make('Revoked sporadic'); await invoke('CompleteSporadicTaskIntent', { taskName: row(revoked).title }); db.prepare("UPDATE users SET token_version = 1 WHERE id = 'owner'").run(); await invoke('AMAZON.YesIntent'); assert.equal(history(revoked).length, 0);
  assert.equal(reminders.length, 0);
  console.log('Alexa sporadic: shared web list/history/rewards, repeated genuine completion, retries, voice/touch, paging, category separation, guide barriers, stale records and access isolation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
