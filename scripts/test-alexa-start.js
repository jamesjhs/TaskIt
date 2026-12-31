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

let server;
async function main() {
  const { changeTaskStatus } = require('../server/dist/services/task-operations');
  const { HELP_EXAMPLES } = require('../server/dist/services/alexa-help');
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
    (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)`).run(user, user, user + '@example.test', Date.now());
  db.prepare("UPDATE users SET push_time_zone = 'Europe/London'").run();
  access = issueAlexaTokens('owner', 0).access_token;
  const otherAccess = issueAlexaTokens('other', 0).access_token;
  const express = require('express'), jwt = require('jsonwebtoken');
  const app = express(); app.use(express.json()); app.use('/tasks', require('../server/dist/routes/tasks').default);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  async function webStart(id, minutes) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/tasks/${id}/status`, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'started', ...(minutes === undefined ? {} : { timeLimitMinutes: minutes }) }) });
    assert.equal(response.status, 200); return response.json();
  }
  const row = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  const snapshot = id => [row(id).started_at, row(id).time_limit_expires_at, row(id).updated_at];
  for (const locale of ['en-GB', 'en-US']) {
    const intents = require(`../alexa/skill-package/interactionModels/custom/${locale}.json`).interactionModel.languageModel.intents;
    for (const key of ['start', 'startSelected', 'startTimed']) {
      const example = HELP_EXAMPLES[key], intent = intents.find(i => i.name === example.intent);
      assert(intent.samples.some(sample => sample.replace(/\{(\w+)\}/g, (_, slot) => example.slots?.[slot] || '') === example.spoken));
    }
  }
  // Every advertised start example follows help -> command -> confirmation -> real effect.
  for (const key of ['start', 'startSelected', 'startTimed']) {
    fresh(); const id = task(key === 'startTimed' ? 'pay bills' : 'Help ' + key);
    await invoke('OpenTaskIntent', { taskName: row(id).title });
    if (key === 'start') {
      await invoke('ListTasksIntent');
      // Stable page: choose the matching ordinal rather than assuming sort order.
      const index = attrs.taskwhack.choices.items.findIndex(c => c.id === id);
      assert.equal(index, 0);
    }
    let result = await invoke('HelpTopicIntent', { topic: 'starting tasks' }, { screen: true });
    assert.match(speech(result), /start the first task/);
    const example = HELP_EXAMPLES[key]; result = await invoke(example.intent, example.slots, { screen: true });
    assert.match(speech(result), /Say yes to start/); assert.equal(row(id).status, 'not_started');
    await invoke('AMAZON.HelpIntent'); result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
    assert.match(speech(result), /Start .*Help|Start .*pay bills/);
    const event = envelope('AMAZON.YesIntent'); result = await skill.invoke(event); attrs = storedAttributes();
    assert.match(speech(result), /Started the task/); assert.equal(row(id).status, 'started');
    assert.equal(row(id).time_limit_expires_at == null ? null : row(id).time_limit_expires_at - row(id).started_at, key === 'startTimed' ? 900000 : null);
    const before = snapshot(id); await skill.invoke(event); await invoke('AMAZON.YesIntent'); assert.deepEqual(snapshot(id), before);
  }
  // Shared operation parity, optional limits, retries, repeated starts and actual persisted display.
  for (const minutes of [undefined, 5, 10, 15, 60]) {
    fresh(); const id = task('Limit ' + minutes), webId = task('Web ' + minutes);
    await webStart(webId, minutes);
    let result = await invoke('StartTaskIntent', { taskName: row(id).title + (minutes === undefined ? '' : ' for ' + minutes + ' minutes') }, { screen: true });
    assert.equal(row(id).status, 'not_started'); result = await tap(screen(result), 'confirm');
    const delta = r => r.time_limit_expires_at == null ? null : r.time_limit_expires_at - r.started_at;
    assert.equal(delta(row(id)), delta(row(webId))); assert.equal(row(id).status, 'started');
    assert.equal(row(id).archived, 0); assert.equal(row(id).xp_claimed, 0); assert.equal(row(id).recurrence_spawned, 0);
    const before = snapshot(id); await invoke('StartTaskIntent', { taskName: row(id).title + ' for 60 minutes' });
    await invoke('AMAZON.YesIntent'); assert.deepEqual(snapshot(id), before);
    assert.match(speech(result), minutes ? new RegExp(minutes + ' minute TaskWhack') : /no TaskWhack time limit/);
  }
  fresh(); const touchId = task('Touch start'); let result = await invoke('OpenTaskIntent', { taskName: 'Touch start' }, { screen: true });
  assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'startTask'));
  result = await tap(screen(result), 'startTask'); const confirmScreen = screen(result);
  if (process.env.ALEXA_START_PREVIEWS === '1') {
    const fs = require('node:fs'); fs.mkdirSync('outputs/alexa-prompt05', { recursive: true });
    fs.writeFileSync('outputs/alexa-prompt05/start-confirmation.json', JSON.stringify(confirmScreen, null, 2) + '\n');
  }
  assert.equal(row(touchId).status, 'not_started'); result = await tap(confirmScreen, 'confirm');
  if (process.env.ALEXA_START_PREVIEWS === '1') require('node:fs').writeFileSync('outputs/alexa-prompt05/started-detail.json', JSON.stringify(screen(result), null, 2) + '\n');
  const touchBefore = snapshot(touchId); await tap(confirmScreen, 'confirm'); assert.deepEqual(snapshot(touchId), touchBefore);
  // Invalid durations never round or start the unsuffixed task; old confirmations are discarded.
  const invalid = task('Invalid limit');
  for (const duration of ['seven minutes', '5.5 minutes', '50 minutes', 'fifteen seconds', 'two hours', '15junk minutes', 'a while']) {
    await invoke('StartTaskIntent', { taskName: 'Invalid limit' });
    result = await invoke('StartTaskIntent', { taskName: 'Invalid limit for ' + duration });
    assert.match(speech(result), /5, 10, 15 or 60/); await invoke('AMAZON.YesIntent'); assert.equal(row(invalid).status, 'not_started');
  }
  for (const exit of ['AMAZON.NoIntent', 'BackIntent', 'AMAZON.CancelIntent', 'CreateTaskIntent', 'ClearFiltersIntent', 'CompleteSelectedSubtaskIntent']) {
    fresh(); await invoke('StartTaskIntent', { taskName: 'Invalid limit' }); await invoke(exit); await invoke('AMAZON.YesIntent'); assert.equal(row(invalid).status, 'not_started');
  }
  // A failed transaction never produces a successful-action summary or a partial start.
  const failed = task('Failed start'); await invoke('StartTaskIntent', { taskName: 'Failed start for five minutes' });
  db.exec(`CREATE TRIGGER reject_start BEFORE UPDATE ON tasks WHEN OLD.id = '${failed}' BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /could not confirm/); assert.equal(row(failed).status, 'not_started'); assert.equal(row(failed).started_at, null);
  db.exec('DROP TRIGGER reject_start');
  // Guide barriers and resume revalidation, stale screens and different-account delivery.
  await invoke('StartTaskIntent', { taskName: 'Invalid limit' }); result = await invoke('WhatCanIDoIntent', {}, { screen: true });
  await invoke('AMAZON.YesIntent'); assert.equal(row(invalid).status, 'not_started');
  result = await invoke('ResumeHelpIntent', {}, { screen: true }); assert.match(speech(result), /Start .*Invalid limit/);
  const secure = screen(result);
  await skill.invoke(touch(secure, 'confirm', '', { access: otherAccess })); assert.equal(row(invalid).status, 'not_started');
  await skill.invoke(touch(secure, 'confirm', invalid)); assert.equal(row(invalid).status, 'not_started');
  await invoke('WhatCanIDoIntent'); db.prepare("UPDATE tasks SET title = 'Changed' WHERE id = ?").run(invalid);
  result = await invoke('ResumeHelpIntent'); assert.match(speech(result), /changed|no longer/); await tap(secure, 'confirm'); assert.equal(row(invalid).status, 'not_started');
  for (const change of ['due_date', 'archived', 'delete', 'time_limit_expires_at']) {
    fresh(); const id = task('Stale ' + change); await invoke('StartTaskIntent', { taskName: row(id).title });
    if (change === 'delete') db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    else db.prepare(`UPDATE tasks SET ${change} = COALESCE(${change}, 0) + 1 WHERE id = ?`).run(id);
    result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/);
    if (row(id)) assert.equal(row(id).status, 'not_started');
  }
  // Concurrent web start keeps its own chosen time limit.
  const race = task('Concurrent start'); await invoke('StartTaskIntent', { taskName: 'Concurrent start for five minutes' });
  changeTaskStatus('owner', race, { status: 'started', timeLimitMinutes: 15 }); const raceBefore = snapshot(race);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /already started/); assert.deepEqual(snapshot(race), raceBefore);
  // Duplicate names retain start purpose and limit through the exact same voice/touch selector.
  const first = task('Duplicate'), second = task('Duplicate');
  await invoke('StartTaskIntent', { taskName: 'Duplicate for ten minutes' }); assert.equal(attrs.taskwhack.choices.purpose, 'startTask');
  const chosen = attrs.taskwhack.choices.items[1].id; await invoke('SelectOrdinalIntent', { ordinal: 'second' }); await invoke('AMAZON.YesIntent');
  assert.equal(row(chosen).status, 'started'); assert.equal(row(chosen).time_limit_expires_at - row(chosen).started_at, 600000);
  assert.equal(row(chosen === first ? second : first).status, 'not_started');
  // Start ordinal is relative to the current page and stays bound to its stable ID.
  fresh(); await invoke('ListTasksIntent'); await invoke('AMAZON.NextIntent');
  const pageId = attrs.taskwhack.choices.items[attrs.taskwhack.choices.offset].id;
  const pageBefore = snapshot(pageId);
  await invoke('StartOrdinalTaskIntent', { ordinal: 'first' });
  assert.deepEqual(snapshot(pageId), pageBefore); await invoke('AMAZON.YesIntent'); assert.equal(row(pageId).status, 'started');
  // Markup and a reserved-word title remain usable through selected-task start.
  const markup = task('<b>Look for bills & receipts</b>');
  await invoke('OpenTaskIntent', { taskName: row(markup).title });
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /start this task/);
  result = await invoke('StartSelectedTaskIntent', {}, { screen: true });
  assert.match(speech(result), /&lt;b&gt;/); assert.doesNotMatch(speech(result), /<b>/);
  result = await tap(screen(result), 'confirm'); assert.equal(row(markup).status, 'started');
  // One hour is exactly the existing 60 minute limit, never a repeating alarm.
  const hourly = task('Hourly start'); await invoke('StartTaskIntent', { taskName: 'Hourly start for one hour' }); await invoke('AMAZON.YesIntent');
  assert.equal(row(hourly).time_limit_expires_at - row(hourly).started_at, 3600000);
  db.prepare('UPDATE tasks SET time_limit_expires_at = time_limit_expires_at - 7200000, started_at = started_at - 7200000 WHERE id = ?').run(hourly);
  result = await invoke('OpenTaskIntent', { taskName: 'Hourly start' }); assert.match(speech(result), /60 minute.*expired/);
  // Session expiry and account revocation cannot resume or commit a suspended start.
  const expiry = task('Expired interaction'); await invoke('StartTaskIntent', { taskName: 'Expired interaction' }); await invoke('WhatCanIDoIntent');
  db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
  await invoke('ResumeHelpIntent'); await invoke('AMAZON.YesIntent'); assert.equal(row(expiry).status, 'not_started');
  const privateId = task('Private', 'other'); result = await invoke('StartTaskIntent', { taskName: 'Private' }); await invoke('AMAZON.YesIntent'); assert.equal(row(privateId).status, 'not_started');
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());
  db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(privateId);
  await invoke('StartTaskIntent', { taskName: 'Private' }); await invoke('AMAZON.YesIntent'); assert.equal(row(privateId).status, 'not_started');
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(privateId);
  await invoke('StartTaskIntent', { taskName: 'Private' }); db.prepare("DELETE FROM group_members WHERE user_id = 'owner'").run();
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(row(privateId).status, 'not_started');
  for (const flag of ['archived', 'is_sporadic', 'is_long_term_goal']) {
    const id = task('Unsupported ' + flag); db.prepare(`UPDATE tasks SET ${flag} = 1 WHERE id = ?`).run(id);
    result = await invoke('StartTaskIntent', { taskName: row(id).title }); assert.match(speech(result), /not available/); await invoke('AMAZON.YesIntent'); assert.equal(row(id).status, 'not_started');
  }
  const done = task('Completed'); changeTaskStatus('owner', done, { status: 'complete' });
  result = await invoke('StartTaskIntent', { taskName: 'Completed' }); assert.match(speech(result), /not available/); assert.equal(row(done).status, 'complete');
  fresh(); await invoke('StartSelectedTaskIntent'); await invoke('StartOrdinalTaskIntent', { ordinal: 'fourth' }); assert(!attrs.taskwhack.pendingAction);
  await invoke('StartTaskIntent', { taskName: 'Expired interaction' });
  db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = 'owner'").run();
  await invoke('AMAZON.YesIntent'); assert.equal(row(expiry).status, 'not_started');
  assert.equal(reminders.length, 0);
  console.log('Alexa start: help paths, limits, shared-operation parity, touch, confirmation, retries, stale state and isolation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
