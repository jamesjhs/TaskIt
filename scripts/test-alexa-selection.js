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
  return { ok: true, status: 201, json: async () => ({ alertToken: 'mock-alert-' + reminders.length }) };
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
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
    (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)`).run(user, user, user + '@example.test', Date.now());
  db.prepare("UPDATE users SET push_time_zone = 'Europe/London'").run();
  access = issueAlexaTokens('owner', 0).access_token;
  const otherAccess = issueAlexaTokens('other', 0).access_token;
  const own = task('Pay bills', 'owner', { subtasks: ['Receipt', 'Receipt', 'Receipt copy', 'Fourth item'] });
  task('Pay bills annually');
  let result = await invoke('OpenTaskIntent', { taskName: '  PAY   BILLS  ' });
  assert.equal(attrs.taskwhack.selectedTask.id, own, 'A unique normalised exact match wins over partial matches');
  assert.equal(result.response.directives, undefined, 'Voice-only selection does not require APL');
  assert.match(speech(result), /outstanding subtasks/);
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'house-key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES ('house', 'owner', 'member', ?)").run(Date.now());
  db.prepare("INSERT INTO task_types (id, name, created_at) VALUES ('work-type', 'Work', ?)").run(Date.now());
  const shared = task('Pay bills', 'other');
  db.prepare("UPDATE tasks SET group_id = 'house', type_id = 'work-type' WHERE id = ?").run(shared);
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(shared);
  const privateDuplicate = task('Pay bills', 'other');
  db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(privateDuplicate);
  const before = db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  result = await invoke('OpenTaskIntent', { taskName: 'pay bills' }, { screen: true });
  assert.equal(attrs.taskwhack.choices.items.length, 2);
  assert(!attrs.taskwhack.choices.items.some(c => c.id === privateDuplicate), 'Membership alone cannot expose an unassigned task');
  assert.match(speech(result), /personal/); assert.match(speech(result), /Household group/); assert.match(speech(result), /Work/);
  assert.match(speech(result), /1\./); assert.match(speech(result), /2\./);
  const render = screen(result);
  const ids = attrs.taskwhack.choices.items.map(c => c.id);
  const rowIds = render.datasources.taskwhack.actions.filter(a => a.action === 'select').map(a => a.taskId);
  assert.deepEqual(rowIds, ids, 'Screen and speech expose the same ordered candidates');
  result = await invoke('SelectOrdinalIntent', { ordinal: '0' }); assert.match(speech(result), /outside this page/);
  result = await invoke('SelectOrdinalIntent', { ordinal: 'fourth' }); assert.match(speech(result), /outside this page/);
  result = await invoke('SelectContextIntent', { choice: 'task' }); assert.match(speech(result), /ambiguous/);
  await invoke('SelectContextIntent', { choice: 'the household one' });
  assert.equal(attrs.taskwhack.selectedTask.id, shared);
  const voiceDetail = speech(await invoke('AMAZON.RepeatIntent'));
  result = await invoke('OpenTaskIntent', { taskName: 'pay bills' }, { screen: true });
  result = await tap(screen(result), 'select', shared);
  assert.equal(speech(result), voiceDetail, 'Context and touch select the same record through the same read operation');
  await invoke('BackIntent'); assert.deepEqual(attrs.taskwhack.choices.items.map(c => c.id), ids);
  await invoke('SelectContextIntent', { choice: 'work' }); assert.equal(attrs.taskwhack.selectedTask.id, shared);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, before, 'Selection has no task business effect');

  // A single approximate read/write match is shown for selection, never silently committed.
  result = await invoke('OpenTaskIntent', { taskName: 'bills annually' });
  assert.equal(attrs.taskwhack.selectedTask, undefined); assert.equal(attrs.taskwhack.choices.items.length, 1);
  await invoke('SelectOrdinalIntent', { ordinal: 'first' }); assert.equal(attrs.taskwhack.selectedTask.id,
    db.prepare("SELECT id FROM tasks WHERE title = 'Pay bills annually'").get().id);

  // Paging numbers are local to the current page; later inserts never reorder saved IDs.
  for (let i = 1; i <= 7; i++) task('Page sample ' + i, 'owner', { date: `2099-02-0${i}` });
  await invoke('OpenTaskIntent', { taskName: 'Page sample' });
  const pageIds = attrs.taskwhack.choices.items.map(c => c.id);
  task('Page sample new earliest', 'owner', { date: '2098-01-01' });
  result = await invoke('AMAZON.NextIntent'); assert.match(speech(result), /1\. Page sample 4/);
  assert.deepEqual(attrs.taskwhack.choices.items.map(c => c.id), pageIds);
  await invoke('SelectOrdinalIntent', { ordinal: '1st' }); assert.equal(attrs.taskwhack.selectedTask.id, pageIds[3]);
  await invoke('BackIntent'); assert.equal(attrs.taskwhack.choices.offset, 3);
  await invoke('AMAZON.PreviousIntent'); assert.equal(attrs.taskwhack.choices.offset, 0);
  result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /1\. Page sample 1/);

  // Stale tasks fail identically for voice and touch; no replacement match is searched.
  for (const change of ['due', 'title', 'complete', 'delete']) {
    fresh(); const id = task('Stale ' + change);
    result = await invoke('OpenTaskIntent', { taskName: 'Stale ' + change.slice(0, 2) });
    // Use the browse list for whole-phrase conservative matching rather than fragments.
    result = await invoke('ListTasksIntent', {}, { screen: true });
    while (!attrs.taskwhack.choices.items.slice(attrs.taskwhack.choices.offset, attrs.taskwhack.choices.offset + 3).some(c => c.id === id)) {
      result = await invoke('AMAZON.NextIntent', {}, { screen: true });
    }
    const staleRender = screen(result);
    if (change === 'due') db.prepare('UPDATE tasks SET due_date = due_date + 86400000 WHERE id = ?').run(id);
    if (change === 'title') db.prepare("UPDATE tasks SET title = 'Renamed' WHERE id = ?").run(id);
    if (change === 'complete') db.prepare("UPDATE tasks SET status = 'complete', archived = 1 WHERE id = ?").run(id);
    if (change === 'delete') db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    result = await tap(staleRender, 'select', id); assert.match(speech(result), /changed|no longer available/);
    assert.equal(attrs.taskwhack.selectedTask, undefined);
  }
  fresh(); await invoke('SetReminderIntent', { taskName: 'Pay bills' });
  db.prepare("DELETE FROM task_assignees WHERE task_id = ? AND user_id = 'owner'").run(shared);
  result = await invoke('SelectContextIntent', { choice: 'household' }); assert.match(speech(result), /changed|no longer available/);
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(shared);
  await invoke('SetReminderIntent', { taskName: 'Pay bills' });
  db.prepare("DELETE FROM group_members WHERE group_id = 'house' AND user_id = 'owner'").run();
  result = await invoke('SelectContextIntent', { choice: 'household' }); assert.match(speech(result), /changed|no longer available/);
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());

  // Duplicate subtasks are resolved only within the selected parent and use stable IDs.
  fresh(); await invoke('OpenTaskIntent', { taskName: 'Pay bills' });
  await invoke('SelectContextIntent', { choice: 'personal' });
  result = await invoke('OpenSubtaskIntent', { subtaskName: 'receipt' }, { screen: true });
  const subIds = attrs.taskwhack.choices.items.map(c => c.id);
  assert.equal(subIds.length, 2);
  assert.match(speech(result), /checklist item 1/); assert.match(speech(result), /checklist item 2/);
  await invoke('SelectOrdinalIntent', { ordinal: 'second' }); assert.equal(attrs.taskwhack.selectedSubtask.id, subIds[1]);
  await invoke('BackIntent'); result = await tap(screen(await invoke('AMAZON.RepeatIntent', {}, { screen: true })), 'selectSubtask', subIds[0]);
  assert.equal(attrs.taskwhack.selectedSubtask.id, subIds[0]);
  await invoke('BackIntent'); result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
  const subRender = screen(result);
  db.prepare('UPDATE task_subtasks SET completed = 1 WHERE id = ?').run(subIds[0]);
  result = await tap(subRender, 'selectSubtask', subIds[0]); assert.match(speech(result), /changed|no longer available/);
  await invoke('ListSubtasksIntent', { taskName: 'Pay bills annually' });
  const differentParent = attrs.taskwhack.selectedTask.id;
  result = await tap(subRender, 'selectSubtask', subIds[1]); assert.match(speech(result), /no longer available/);
  assert.equal(attrs.taskwhack.selectedTask.id, differentParent);

  // The original reminder action survives disambiguation, but still needs its normal confirmation.
  fresh(); await invoke('SetReminderIntent', { taskName: 'Pay bills' });
  assert.equal(attrs.taskwhack.choices.purpose, 'reminder');
  await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 0);
  result = await invoke('SelectContextIntent', { choice: 'household' }); assert.match(speech(result), /What time/);
  assert.equal(attrs.taskwhack.reminderTaskId, shared);
  await invoke('ReminderTimeIntent', { time: '09:00' }); assert.equal(reminders.length, 0);
  const crossAccount = envelope('AMAZON.YesIntent', {}, { access: otherAccess });
  await skill.invoke(crossAccount); assert.equal(reminders.length, 0);
  result = await invoke('AMAZON.YesIntent', {}, { screen: true }); assert.match(speech(result), /reminder.*is set/);
  assert.equal(reminders.length, 1);
  await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 1);
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('AMAZON.CancelIntent');
  await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 1);
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'household' });
  await invoke('ReminderTimeIntent', { time: '09:00' });
  db.prepare('UPDATE tasks SET due_date = due_date + 86400000 WHERE id = ?').run(shared);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed/); assert.equal(reminders.length, 1);
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'household' });
  await invoke('ReminderTimeIntent', { time: '09:00' });
  db.prepare('UPDATE tasks SET due_date = due_date + 86400000 WHERE id = ?').run(shared);
  result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /changed/);
  await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 1);
  // Starting a subtask read cannot leave a prior reminder confirmation armed.
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  await invoke('ReminderTimeIntent', { time: '09:00' });
  await invoke('OpenSubtaskIntent', { subtaskName: 'Receipt' }); await invoke('AMAZON.YesIntent');
  assert.equal(reminders.length, 1);

  // Forged attributes, cross-account screens and expired sessions are not selection authority.
  fresh(); result = await invoke('OpenTaskIntent', { taskName: 'Pay bills' }, { screen: true });
  const secureRender = screen(result);
  const forged = touch(secureRender, 'select', privateDuplicate);
  forged.session.attributes.taskwhack.choices.items[0].id = privateDuplicate;
  await skill.invoke(forged); assert.equal(reminders.length, 1);
  const wrongAccount = touch(secureRender, 'select', own, { access: otherAccess });
  result = await skill.invoke(wrongAccount); assert.match(speech(result), /no longer available/);
  const wrongSession = touch(secureRender, 'select', own, { sessionId: randomUUID() });
  result = await skill.invoke(wrongSession); assert.match(speech(result), /no longer available/);
  db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
  result = await invoke('SelectOrdinalIntent', { ordinal: 'second' }); assert.match(speech(result), /before choosing/);

  // Duplicate group names remain ambiguous; actual task type and kind can disambiguate.
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house-two', 'Household', 'other-house-key', 'owner', ?)").run(Date.now());
  const groupOne = task('Same context'); const groupTwo = task('Same context');
  db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(groupOne);
  db.prepare("UPDATE tasks SET group_id = 'house-two', type_id = 'work-type' WHERE id = ?").run(groupTwo);
  fresh(); await invoke('OpenTaskIntent', { taskName: 'Same context' });
  result = await invoke('SelectContextIntent', { choice: 'household' }); assert.match(speech(result), /ambiguous/);
  await invoke('SelectContextIntent', { choice: 'work' }); assert.equal(attrs.taskwhack.selectedTask.id, groupTwo);
  const sporadic = task('Category duplicate'); const goal = task('Category duplicate');
  db.prepare('UPDATE tasks SET is_sporadic = 1 WHERE id = ?').run(sporadic);
  db.prepare('UPDATE tasks SET is_long_term_goal = 1 WHERE id = ?').run(goal);
  await invoke('OpenTaskIntent', { taskName: 'Category duplicate' });
  await invoke('SelectContextIntent', { choice: 'sporadic' }); assert.equal(attrs.taskwhack.selectedTask.id, sporadic);
  await invoke('OpenTaskIntent', { taskName: 'Category duplicate' });
  await invoke('SelectContextIntent', { choice: 'long term goal' }); assert.equal(attrs.taskwhack.selectedTask.id, goal);

  // Parent changes and child deletion invalidate a named subtask selection too.
  db.prepare('UPDATE task_subtasks SET completed = 0 WHERE task_id = ?').run(own);
  await invoke('OpenTaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  await invoke('OpenSubtaskIntent', { subtaskName: 'Receipt' });
  db.prepare('UPDATE tasks SET due_date = due_date + 86400000 WHERE id = ?').run(own);
  result = await invoke('SelectOrdinalIntent', { ordinal: 'first' }); assert.match(speech(result), /changed|no longer available/);
  await invoke('OpenTaskIntent', { taskName: 'Pay bills' }); await invoke('SelectContextIntent', { choice: 'personal' });
  await invoke('OpenSubtaskIntent', { subtaskName: 'Receipt copy' });
  const child = attrs.taskwhack.selectedSubtask.id;
  db.prepare('DELETE FROM task_subtasks WHERE id = ?').run(child);
  result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /changed|no longer available/);

  // Every item remains audible even with long markup-like names; screen text stays escaped.
  fresh(); const markup = '<&'.repeat(120);
  for (let i = 0; i < 3; i++) task(markup);
  result = await invoke('OpenTaskIntent', { taskName: markup }, { screen: true });
  assert.match(speech(result), /1\./); assert.match(speech(result), /2\./); assert.match(speech(result), /3\./);
  assert.doesNotMatch(speech(result), /See the Alexa app/); assert(speech(result).length < 4000);
  assert.match(screen(result).datasources.taskwhack.actions[0].label, /&lt;&amp;/);
  for (let i = 0; i < 31; i++) task('Many identical tasks');
  result = await invoke('OpenTaskIntent', { taskName: 'Many identical tasks' });
  assert.equal(attrs.taskwhack.choices.items.length, 30); assert.match(speech(result), /first thirty/);
  assert.deepEqual(result.sessionAttributes || {}, {}, 'Private result snapshots stay in the database, not outbound session attributes');
  console.log('Alexa selection: exact/partial names, context, stable pages, stale access/records, duplicate subtasks, voice/touch parity, confirmation binding, isolation, cancellation and payload bounds passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());
