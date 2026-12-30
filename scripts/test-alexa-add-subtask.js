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

async function main() {
  const { appendTaskSubtask } = require('../server/dist/services/task-operations');
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
    (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)`).run(user, user, user + '@example.test', Date.now());
  db.prepare("UPDATE users SET push_time_zone = 'Europe/London'").run();
  access = issueAlexaTokens('owner', 0).access_token;
  const otherAccess = issueAlexaTokens('other', 0).access_token;
  const parent = task('Pay bills', 'owner', { interval: 2, unit: 'weeks', subtasks: ['Existing one', 'Existing two'] });
  const getParent = () => db.prepare('SELECT * FROM tasks WHERE id = ?').get(parent);
  const children = id => db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY sort_order, id').all(id);
  const originalParent = getParent(), originals = children(parent), initialTasks = db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  let result = await invoke('AddSubtaskIntent', { taskName: 'Pay bills' });
  assert.equal(attrs.taskwhack.stage, 'existingSubtaskTitle');
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /Say subtask/);
  await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 2);
  result = await invoke('CaptureTextIntent', { title: 'Save the receipts' }, { screen: true });
  assert.match(speech(result), /Add Save the receipts to Pay bills/); assert.equal(children(parent).length, 2);
  assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'confirm'));
  result = await invoke('CaptureTextIntent', { title: 'Corrected receipt title' }, { screen: true });
  const confirmRequest = envelope('AMAZON.YesIntent');
  result = await skill.invoke(confirmRequest); attrs = storedAttributes();
  assert.match(speech(result), /Added Corrected receipt title/); assert.match(speech(result), /3 outstanding subtasks/);
  assert.match(speech(result), /47 checklist spaces/);
  assert.equal(children(parent).length, 3); assert.equal(children(parent)[2].title, 'Corrected receipt title');
  assert.deepEqual(children(parent).slice(0, 2), originals); assert.deepEqual(getParent(), originalParent);
  await skill.invoke(confirmRequest); await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, initialTasks);
  // The same parent is retained for another addition, cancellation and title corrections.
  result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
  result = await tap(screen(result), 'addSubtask'); assert.equal(attrs.taskwhack.subtaskDraft.taskId, parent);
  await invoke('CaptureTextIntent', { title: 'Discard this' }); await invoke('AMAZON.NoIntent');
  assert.equal(attrs.taskwhack.selectedTask.id, parent); assert.equal(children(parent).length, 3);
  await invoke('AddSelectedSubtaskIntent'); await invoke('CaptureTextIntent', { title: 'Old title' });
  result = await invoke('ChangeSubtaskTitleIntent'); assert.equal(attrs.taskwhack.confirmation, undefined);
  await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 3);
  await invoke('CaptureTextIntent', { title: '   ' }); assert.equal(attrs.taskwhack.pendingAction, undefined);
  await invoke('CaptureTextIntent', { title: 'x'.repeat(256) }); await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 3);
  result = await invoke('CaptureTextIntent', { title: '<&'.repeat(127) + '<' }, { screen: true });
  assert.match(speech(result), /&lt;&amp;/); assert(speech(result).length < 4000);
  const confirmedScreen = screen(result);
  assert.match(confirmedScreen.datasources.taskwhack.text, /&lt;&amp;/);
  result = await tap(confirmedScreen, 'confirm'); assert.equal(children(parent).length, 4);
  await tap(confirmedScreen, 'confirm'); assert.equal(children(parent).length, 4);
  await invoke('AddSelectedSubtaskIntent'); await invoke('CaptureTextIntent', { title: 'Cancel draft' });
  await invoke('BackIntent'); await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 4);
  await invoke('AddSelectedSubtaskIntent'); await invoke('CaptureTextIntent', { title: 'Cancel entire session' });
  await invoke('AMAZON.CancelIntent'); await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 4);
  // Duplicate parent resolution retains the append action, excluding private unassigned tasks.
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());
  const groupParent = task('Pay bills', 'other'), privateParent = task('Pay bills', 'other');
  for (const id of [groupParent, privateParent]) db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(id);
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(groupParent);
  await invoke('AddSubtaskIntent', { taskName: 'Pay bills' }); assert.equal(attrs.taskwhack.choices.purpose, 'addSubtask');
  assert.equal(attrs.taskwhack.choices.items.length, 2);
  await invoke('SelectContextIntent', { choice: 'household' }); await invoke('CaptureTextIntent', { title: 'Group child' });
  await invoke('AMAZON.YesIntent'); assert.equal(children(groupParent).length, 1); assert.equal(children(privateParent).length, 0);
  // Confirmation is bound to its linked account, interaction, parent and unchanged revision.
  await invoke('AddSelectedSubtaskIntent'); result = await invoke('CaptureTextIntent', { title: 'Must not cross accounts' }, { screen: true });
  const secure = screen(result), forged = touch(secure, 'confirm');
  forged.session.attributes.taskwhack.subtaskDraft.taskId = privateParent;
  forged.request.arguments[2] = privateParent;
  await skill.invoke(forged); assert.equal(children(privateParent).length, 0);
  await skill.invoke(touch(secure, 'confirm', '', { access: otherAccess }));
  await skill.invoke(touch(secure, 'confirm', '', { sessionId: randomUUID() })); assert.equal(children(groupParent).length, 1);
  db.prepare("DELETE FROM task_assignees WHERE task_id = ? AND user_id = 'owner'").run(groupParent);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(children(groupParent).length, 1);
  for (const change of ['due_date', 'status', 'archived', 'delete']) {
    fresh(); const id = task('Stale parent ' + change);
    await invoke('AddSubtaskIntent', { taskName: 'Stale parent ' + change }); await invoke('CaptureTextIntent', { title: 'Stale child' });
    if (change === 'delete') db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    else if (change === 'status') db.prepare("UPDATE tasks SET status = 'complete' WHERE id = ?").run(id);
    else db.prepare(`UPDATE tasks SET ${change} = ${change} + 1 WHERE id = ?`).run(id);
    result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(children(id).length, 0);
  }
  // Web-compatible closed parents stay closed, with due date/recurrence/history untouched.
  for (const column of ['status', 'archived']) {
    const id = task('Closed parent ' + column);
    if (column === 'status') db.prepare("UPDATE tasks SET status = 'complete' WHERE id = ?").run(id);
    else db.prepare('UPDATE tasks SET archived = 1 WHERE id = ?').run(id);
    const before = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    await invoke('AddSubtaskIntent', { taskName: 'Closed parent ' + column });
    result = await invoke('CaptureTextIntent', { title: 'Closed child' }); assert.match(speech(result), /stay closed/);
    await invoke('AMAZON.YesIntent'); assert.equal(children(id).length, 1);
    assert.deepEqual(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id), before);
  }
  // Shared append uses the largest position after deletions and enforces the total cap.
  db.prepare('UPDATE task_subtasks SET sort_order = 100 WHERE id = ?').run(originals[1].id);
  const appended = appendTaskSubtask('owner', parent, { title: 'After gap' }); assert.equal(appended.sort_order, 101);
  const limited = task('Capacity parent', 'owner', { subtasks: Array.from({ length: 49 }, (_, i) => 'Item ' + i) });
  const confirmations = [];
  for (let i = 0; i < 2; i++) {
    fresh(); await invoke('AddSubtaskIntent', { taskName: 'Capacity parent' }); await invoke('CaptureTextIntent', { title: 'Concurrent ' + i });
    confirmations.push(envelope('AMAZON.YesIntent'));
  }
  await Promise.all(confirmations.map(e => skill.invoke(e))); assert.equal(children(limited).length, 50);
  assert.throws(() => appendTaskSubtask('owner', limited, { title: 'Overflow' }), /50/);
  result = await invoke('AddSubtaskIntent', { taskName: 'Capacity parent' }); assert.match(speech(result), /50 items/);
  await invoke('AMAZON.YesIntent'); assert.equal(children(limited).length, 50);
  fresh(); await invoke('AddSubtaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  await invoke('CaptureTextIntent', { title: 'Expires' });
  db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
  await invoke('AMAZON.YesIntent'); assert(!children(parent).some(s => s.title === 'Expires'));
  await invoke('AddSubtaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  await invoke('CaptureTextIntent', { title: 'Revoked' });
  db.prepare("DELETE FROM alexa_oauth_grants WHERE user_id = 'owner'").run();
  await invoke('AMAZON.YesIntent'); assert(!children(parent).some(s => s.title === 'Revoked'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM task_history').get().n, 0); assert.equal(reminders.length, 0);
  console.log('Alexa append subtask: selection, correction, voice/touch confirmation, retries, isolation, stale parents, cancellation, closed parents, preserved fields, append ordering and concurrent capacity passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());


