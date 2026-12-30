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
  const { changeTaskStatus, updateTaskSubtask } = require('../server/dist/services/task-operations');
  const express = require('express'), jwt = require('jsonwebtoken');
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
    (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)`).run(user, user, user + '@example.test', Date.now());
  db.prepare("UPDATE users SET push_time_zone = 'Europe/London'").run();
  access = issueAlexaTokens('owner', 0).access_token; const otherAccess = issueAlexaTokens('other', 0).access_token;
  const row = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  const children = id => db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY sort_order').all(id);
  const xp = () => db.prepare('SELECT COALESCE(SUM(xp), 0) n FROM user_skills').get().n;
  const successors = id => db.prepare('SELECT * FROM tasks WHERE title = ? AND id != ?').all(row(id).title, id);
  function add(title, options = {}) {
    const id = task(title, 'owner', { interval: 1, unit: 'weeks', subtasks: ['Receipt', 'Receipt', 'Last item'], ...options });
    db.prepare('UPDATE tasks SET created_at = created_at - 60000, notify_7day = 0, notify_popup_1day = 1 WHERE id = ?').run(id); return id;
  }
  const app = express(); app.use(express.json()); app.use('/tasks', require('../server/dist/routes/tasks').default);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  async function web(id, childId) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/tasks/${id}/${childId ? 'subtasks/' + childId : 'status'}`, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
      body: JSON.stringify(childId ? { completed: true } : { status: 'complete' }) });
    assert.equal(response.status, 200); return response.json();
  }
  // Web, voice and touch use the same transition and produce equivalent effects.
  for (const mode of ['web', 'voice', 'touch']) {
    fresh(); const id = add('Completion ' + mode), before = xp(); let result;
    if (mode === 'web') await web(id);
    else {
      result = await invoke('CompleteTaskIntent', { taskName: 'Completion ' + mode }, { screen: mode === 'touch' });
      assert.equal(row(id).status, 'not_started'); assert.equal(successors(id).length, 0); assert.equal(xp(), before);
      assert.match(speech(result), /stay unticked/);
      const event = mode === 'touch' ? touch(screen(result), 'confirm') : envelope('AMAZON.YesIntent');
      result = await skill.invoke(event); attrs = storedAttributes();
      assert.match(speech(result), /next occurrence was created/); assert.match(speech(result), /due in/); assert.doesNotMatch(speech(result), /Europe\/London/);
      await skill.invoke(event); await invoke('AMAZON.YesIntent');
    }
    assert.equal(row(id).status, 'complete'); assert.equal(row(id).archived, 1); assert.equal(row(id).completed_by, 'owner');
    assert.equal(row(id).xp_claimed, 1); assert.equal(xp() - before, 50); assert.equal(successors(id).length, 1);
    const next = successors(id)[0]; assert.equal(next.status, 'not_started'); assert.equal(next.notify_7day, 0); assert.equal(next.notify_popup_1day, 1);
    assert.equal(children(next.id).length, 3); assert(children(next.id).every(s => !s.completed && !s.xp_claimed));
    const completedAt = row(id).completed_at, awarded = xp();
    await invoke('CompleteTaskIntent', { taskName: 'Completion ' + mode }); await invoke('AMAZON.YesIntent');
    assert.equal(row(id).completed_at, completedAt); assert.equal(xp(), awarded); assert.equal(successors(id).length, 1);
  }
  const ordinary = add('Ordinary no recurrence', { interval: null, unit: null });
  await invoke('CompleteTaskIntent', { taskName: 'Ordinary no recurrence' });
  let result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /No new occurrence/); assert.equal(row(ordinary).status, 'complete');
  // Subtask completion starts the parent, awards only once and never auto-completes the parent.
  for (const mode of ['web', 'voice', 'touch']) {
    fresh(); const id = add('Checklist ' + mode), subs = children(id), before = xp();
    if (mode === 'web') await web(id, subs[0].id);
    else {
      await invoke('OpenTaskIntent', { taskName: 'Checklist ' + mode });
      if (mode === 'voice') {
        await invoke('CompleteSubtaskIntent', { subtaskName: 'Receipt' });
        assert.equal(attrs.taskwhack.choices.purpose, 'completeSubtask');
        await invoke('SelectOrdinalIntent', { ordinal: 'first' });
      } else {
        result = await invoke('OpenSubtaskIntent', { subtaskName: 'Receipt' }, { screen: true });
        result = await tap(screen(result), 'selectSubtask', subs[0].id);
        result = await tap(screen(result), 'completeSubtask');
      }
      assert(!children(id)[0].completed); assert.equal(xp(), before);
      result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
      const confirmation = screen(result); result = await tap(confirmation, 'confirm'); await tap(confirmation, 'confirm');
      assert.match(speech(result), /parent was not marked complete/);
    }
    assert.equal(children(id)[0].completed, 1); assert.equal(children(id)[0].completed_by, 'owner'); assert.equal(xp() - before, 5);
    assert.equal(row(id).status, 'started'); assert.equal(successors(id).length, 0);
    for (const s of children(id).slice(1)) updateTaskSubtask('owner', id, { completed: true }, s.id);
    assert.equal(row(id).status, 'started'); assert.equal(successors(id).length, 0);
    const priorXp = xp(), timestamp = children(id)[0].completed_at;
    await invoke('OpenTaskIntent', { taskName: 'Checklist ' + mode });
    result = await invoke('CompleteSubtaskIntent', { subtaskName: 'Receipt' });
    await invoke('SelectOrdinalIntent', { ordinal: 'first' }); await invoke('AMAZON.YesIntent');
    assert.equal(xp(), priorXp); assert.equal(children(id)[0].completed_at, timestamp);
  }
  // A named child is bound to its disambiguated parent; membership alone never grants access.
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());
  const own = add('Pay bills'), shared = task('Pay bills', 'other', { subtasks: ['Save receipts'] }), privateId = task('Pay bills', 'other');
  for (const id of [shared, privateId]) db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(id);
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(shared);
  await invoke('CompleteSubtaskInTaskIntent', { target: 'Save receipts in Pay bills' }); assert.equal(attrs.taskwhack.choices.items.length, 2);
  await invoke('SelectContextIntent', { choice: 'household' }); await invoke('AMAZON.YesIntent');
  assert.equal(children(shared)[0].completed, 1); assert.equal(row(shared).status, 'started'); assert.equal(row(own).status, 'not_started');
  // Cancel/back/filter changes and forged or cross-account screens cannot perform a completion.
  await invoke('CompleteTaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); const secure = screen(result);
  const forged = touch(secure, 'confirm', privateId); forged.session.attributes.taskwhack.pendingAction.taskId = privateId;
  await skill.invoke(forged); await skill.invoke(touch(secure, 'confirm', '', { access: otherAccess }));
  await skill.invoke(touch(secure, 'confirm', '', { sessionId: randomUUID() })); assert.equal(row(privateId).status, 'not_started'); assert.equal(row(own).status, 'not_started');
  await invoke('AMAZON.NoIntent'); await invoke('AMAZON.YesIntent'); assert.equal(row(own).status, 'not_started');
  for (const exit of ['BackIntent', 'AMAZON.CancelIntent', 'TodayTasksIntent', 'CreateTaskIntent']) {
    fresh(); await invoke('CompleteTaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
    await invoke(exit); await invoke('AMAZON.YesIntent'); assert.equal(row(own).status, 'not_started');
  }
  // A concurrent web completion is an idempotent no-op for the old Alexa confirmation.
  const race = add('Concurrent web'); await invoke('CompleteTaskIntent', { taskName: 'Concurrent web' }); await web(race);
  const raceXp = xp(), raceTime = row(race).completed_at;
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /already complete/);
  assert.equal(xp(), raceXp); assert.equal(row(race).completed_at, raceTime); assert.equal(successors(race).length, 1);
  const childRace = add('Concurrent child'); await invoke('CompleteSubtaskInTaskIntent', { target: 'Last item in Concurrent child' });
  const childId = children(childRace)[2].id; await web(childRace, childId); const childXp = xp(), childTime = children(childRace)[2].completed_at;
  await invoke('AMAZON.YesIntent'); assert.equal(xp(), childXp); assert.equal(children(childRace)[2].completed_at, childTime);
  // Stale status/due/title/assignment/deletion and parent-bound child IDs fail safely.
  for (const change of ['due_date', 'status', 'title', 'recur_interval', 'archived', 'delete']) {
    const id = add('Stale ' + change); await invoke('CompleteTaskIntent', { taskName: 'Stale ' + change });
    if (change === 'delete') { db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(id); db.prepare('DELETE FROM tasks WHERE id = ?').run(id); }
    else if (change === 'status') changeTaskStatus('owner', id, { status: 'started' });
    else if (change === 'title') db.prepare("UPDATE tasks SET title = 'Changed title' WHERE id = ?").run(id);
    else if (change === 'recur_interval') db.prepare('UPDATE tasks SET recur_interval = 2 WHERE id = ?').run(id);
    else if (change === 'archived') db.prepare('UPDATE tasks SET archived = 1 WHERE id = ?').run(id);
    else db.prepare('UPDATE tasks SET due_date = due_date + 1 WHERE id = ?').run(id);
    result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/);
    if (change !== 'delete') assert.notEqual(row(id).status, 'complete');
  }
  await invoke('CompleteTaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'household' });
  db.prepare("DELETE FROM task_assignees WHERE task_id = ? AND user_id = 'owner'").run(shared);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(row(shared).status, 'started');
  const staleChild = add('Stale checklist'); await invoke('CompleteSubtaskInTaskIntent', { target: 'Last item in Stale checklist' });
  db.prepare("UPDATE task_subtasks SET title = 'Renamed child' WHERE id = ?").run(children(staleChild)[2].id);
  await invoke('AMAZON.YesIntent'); assert.equal(children(staleChild)[2].completed, 0);
  for (const flag of ['is_sporadic', 'is_long_term_goal']) {
    const id = add('Dedicated ' + flag); db.prepare(`UPDATE tasks SET ${flag} = 1 WHERE id = ?`).run(id);
    result = await invoke('CompleteTaskIntent', { taskName: 'Dedicated ' + flag }); assert.match(speech(result), /not available|own completion/);
    await invoke('AMAZON.YesIntent'); assert.equal(row(id).status, 'not_started'); assert.equal(successors(id).length, 0);
  }
  // Ordinals resolve only against the stable current page, and still require confirmation.
  fresh(); await invoke('ListTasksIntent'); const selected = attrs.taskwhack.choices.items[1];
  result = await invoke('CompleteOrdinalTaskIntent', { ordinal: 'second' });
  assert.equal(attrs.taskwhack.pendingAction.taskId, selected.id); assert.notEqual(row(selected.id).status, 'complete');
  await invoke('AMAZON.NoIntent'); result = await invoke('CompleteOrdinalTaskIntent', { ordinal: 'fourth' }); assert.match(speech(result), /current/);
  const competing = add('Concurrent Alexa'); const confirmations = [];
  for (let i = 0; i < 2; i++) { fresh(); await invoke('CompleteTaskIntent', { taskName: 'Concurrent Alexa' }); confirmations.push(envelope('AMAZON.YesIntent')); }
  const beforeRace = xp(); await Promise.all(confirmations.map(e => skill.invoke(e)));
  assert.equal(successors(competing).length, 1); assert.equal(xp() - beforeRace, 50);
  const timed = add('Timed complete'); changeTaskStatus('owner', timed, { status: 'started', timeLimitMinutes: 5 });
  await invoke('CompleteTaskIntent', { taskName: 'Timed complete' }); const beforeTimed = xp(); await invoke('AMAZON.YesIntent'); assert.equal(xp() - beforeTimed, 100);
  const failure = add('Rollback completion'); await invoke('CompleteTaskIntent', { taskName: 'Rollback completion' });
  const beforeFailure = xp();
  db.exec(`CREATE TRIGGER completion_failure BEFORE UPDATE OF xp_claimed ON tasks WHEN NEW.id = '${failure}' BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /could not confirm/);
  assert.equal(row(failure).status, 'not_started'); assert.equal(successors(failure).length, 0); assert.equal(xp(), beforeFailure);
  db.exec('DROP TRIGGER completion_failure'); await invoke('AMAZON.YesIntent'); assert.equal(row(failure).status, 'not_started');
  const markup = add('<&'.repeat(120), { subtasks: ['<&'.repeat(120)] });
  await invoke('OpenTaskIntent', { taskName: '<&'.repeat(120) });
  result = await invoke('CompleteSubtaskIntent', { subtaskName: '<&'.repeat(120) }, { screen: true });
  assert.match(speech(result), /&lt;&amp;/); assert(speech(result).length < 4000);
  assert.match(screen(result).datasources.taskwhack.text, /&lt;&amp;/); await invoke('AMAZON.NoIntent'); assert.equal(children(markup)[0].completed, 0);
  await invoke('CompleteTaskIntent', { taskName: 'Rollback completion' });
  db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
  await invoke('AMAZON.YesIntent'); assert.equal(row(failure).status, 'not_started');
  await invoke('CompleteTaskIntent', { taskName: 'Rollback completion' }); db.prepare("DELETE FROM alexa_oauth_grants WHERE user_id = 'owner'").run();
  await invoke('AMAZON.YesIntent'); assert.equal(row(failure).status, 'not_started');
  assert.equal(reminders.length, 0);
  console.log('Alexa completion: real web/voice/touch parity, rewards/recurrence, confirmation, parent/child isolation, retries, stale targets, concurrent web completion, cancellation, ordinal pages and dedicated-category limits passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });


