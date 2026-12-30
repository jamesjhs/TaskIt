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
  const { taskMatchesFilters, parseFilterExpression } = require('../server/dist/services/alexa-filters');
  const { zonedTimestamp } = require('../server/dist/services/alexa-tasks');
  const realNow = Date.now;
  let clock = Date.parse('2026-03-29T22:59:00Z'); Date.now = () => clock;
  try {
    for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
      (id, username, email, password_hash, created_at, push_time_zone) VALUES (?, ?, ?, 'unused', ?, 'Europe/London')`)
      .run(user, user, user + '@example.test', clock);
    access = issueAlexaTokens('owner', 0).access_token;
    const otherAccess = issueAlexaTokens('other', 0).access_token;
    const routine = db.prepare("SELECT id FROM task_types WHERE name = 'Routine' AND created_by IS NULL AND group_id IS NULL").get().id;
    for (const [id, name] of [['house', 'Household'], ['house2', 'Household'], ['secret', 'Secret']]) {
      db.prepare('INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(id, name, id + '-key', 'other', clock);
      if (id !== 'secret') db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, 'owner', ?)").run(id, clock);
    }
    for (const [id, name, group, creator] of [['work', 'Work', null, 'owner'], ['copy1', 'Special', null, 'owner'],
      ['copy2', 'Special', 'house', null], ['private-type', 'Private type', null, 'other']]) {
      db.prepare('INSERT INTO task_types (id, name, group_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(id, name, group, creator, clock);
    }
    function add(title, date, options = {}) {
      const id = task(title, options.other ? 'other' : 'owner', { date, timeZone: 'Europe/London' });
      if (options.group) db.prepare('UPDATE tasks SET group_id = ? WHERE id = ?').run(options.group, id);
      if (options.assigned) db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(id);
      if (options.type) db.prepare('UPDATE tasks SET type_id = ? WHERE id = ?').run(options.type, id);
      if (options.column) db.prepare(`UPDATE tasks SET ${options.column} = 1 WHERE id = ?`).run(id);
      return id;
    }
    const personal = add('Personal today', '2026-03-29');
    const grouped = add('Group today', '2026-03-29', { other: true, group: 'house', assigned: true });
    const late = add('Group overdue', '2026-03-28', { other: true, group: 'house', assigned: true });
    const typed = add('Work today', '2026-03-29', { group: 'house', type: 'work' });
    const otherGroup = add('Second household', '2026-03-29', { group: 'house2' });
    add('Future', '2026-03-30'); const noDate = add('No date', null);
    const sporadic = add('Sporadic today', '2026-03-29', { column: 'is_sporadic' });
    const goal = add('Goal today', '2026-03-29', { column: 'is_long_term_goal' });
    const privateTask = add('Private unassigned', '2026-03-29', { other: true, group: 'house' });
    add('Other personal', '2026-03-29', { other: true }); add('Archived', '2026-03-29', { column: 'archived' });
    const complete = add('Complete', '2026-03-29'); db.prepare("UPDATE tasks SET status = 'complete' WHERE id = ?").run(complete);
    const taskCount = db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
    let result = await invoke('ListTasksIntent', {}, { screen: true });
    let ids = attrs.taskwhack.choices.items.map(o => o.id);
    for (const id of [sporadic, goal, privateTask, complete]) assert(!ids.includes(id)); assert(ids.includes(noDate));
    assert.deepEqual(screen(result).datasources.taskwhack.actions.filter(a => a.action === 'select').map(a => a.taskId), ids.slice(0, 3));
    for (const action of ['filterToday', 'filterOverdue', 'filterAll', 'filterGroups', 'filterTypes', 'filterClear']) assert(screen(result).datasources.taskwhack.actions.some(a => a.action === action));
    result = await invoke('TodayTasksIntent', {}, { screen: true }); assert.match(speech(result), /Due today/); assert.doesNotMatch(speech(result), /Europe\/London/);
    assert.deepEqual(new Set(attrs.taskwhack.choices.items.map(o => o.id)), new Set([personal, grouped, typed, otherGroup]));
    await invoke('FilterTasksIntent', { filters: 'overdue Routine tasks in Household' });
    assert.equal(attrs.taskwhack.filterPicker.items.length, 2);
    result = await invoke('SelectOrdinalIntent', { ordinal: 'fourth' }); assert.match(speech(result), /outside/);
    const houseIndex = attrs.taskwhack.filterPicker.items.findIndex(o => o.id === 'house');
    await invoke('SelectOrdinalIntent', { ordinal: String(houseIndex + 1) });
    assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), [late]);
    assert.deepEqual(attrs.taskwhack.filters, { view: 'overdue', groupId: 'house', typeId: routine });
    await invoke('AllTasksIntent'); assert.deepEqual(new Set(attrs.taskwhack.choices.items.map(o => o.id)), new Set([late, grouped]));
    await invoke('TodayTasksIntent'); assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), [grouped]);
    await invoke('SelectOrdinalIntent', { ordinal: 'first' }); await invoke('BackIntent');
    assert.equal(attrs.taskwhack.filters.groupId, 'house'); assert.equal(attrs.taskwhack.filters.view, 'today');
    await invoke('PersonalTasksIntent'); assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), [personal]);
    await invoke('ClearFiltersIntent'); assert.deepEqual(attrs.taskwhack.filters, { view: 'all' });
    await invoke('FilterTasksIntent', { filters: 'my Work tasks' }); assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), [typed]);
    await invoke('ClearFiltersIntent'); await invoke('FilterTasksIntent', { filters: 'Special tasks' }); assert.equal(attrs.taskwhack.filterPicker.items.length, 2);
    result = await invoke('SelectContextIntent', { choice: 'Special' }); assert.match(speech(result), /ambiguous/);
    await invoke('SelectContextIntent', { choice: 'Special, personal type' }); assert.equal(attrs.taskwhack.filters.typeId, 'copy1');
    result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); assert.match(speech(result), /0 outstanding.*No tasks match/s);
    assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'filterClear'));
    await invoke('ClearFiltersIntent'); await invoke('ChooseTypesIntent'); assert(!attrs.taskwhack.filterPicker.items.some(o => o.id === 'private-type'));
    await invoke('ChooseGroupsIntent'); assert(!attrs.taskwhack.filterPicker.items.some(o => o.id === 'secret'));
    result = await invoke('FilterTasksIntent', { filters: 'tasks for Secret group' }); assert.match(speech(result), /could not find/); assert.equal(attrs.taskwhack.choices, undefined);
    assert.equal(parseFilterExpression('unsupported gibberish', { view: 'all' }), undefined);
    assert.deepEqual(parseFilterExpression('tasks for my household group', { view: 'today' }), { filters: { view: 'today' }, groupName: 'household' });
    // Touch and voice agree; old screens and inaccessible options cannot select IDs.
    result = await invoke('ClearFiltersIntent', {}, { screen: true }); const oldScreen = screen(result);
    await tap(oldScreen, 'filterToday'); const todayIds = attrs.taskwhack.choices.items.map(o => o.id);
    await invoke('ClearFiltersIntent'); await invoke('TodayTasksIntent'); assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), todayIds);
    result = await tap(oldScreen, 'select', late); assert.match(speech(result), /no longer available/); assert.equal(attrs.taskwhack.selectedTask, undefined);
    result = await invoke('ChooseGroupsIntent', {}, { screen: true }); result = await tap(screen(result), 'filterSelect', 'secret'); assert.match(speech(result), /no longer available/);
    result = await invoke('ChooseGroupsIntent', {}, { screen: true }); const pickerScreen = screen(result);
    db.prepare("DELETE FROM group_members WHERE group_id = 'house' AND user_id = 'owner'").run();
    result = await tap(pickerScreen, 'filterSelect', 'house'); assert.match(speech(result), /changed|no longer available/);
    db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(clock);
    fresh(); await invoke('TodayTasksIntent'); const stable = attrs.taskwhack.choices.items.map(o => o.id);
    const inserted = add('Inserted today', '2026-03-29'); await invoke('AMAZON.NextIntent'); assert.equal(attrs.taskwhack.choices.offset, 3);
    assert.deepEqual(attrs.taskwhack.choices.items.map(o => o.id), stable); assert(!attrs.taskwhack.choices.items.some(o => o.id === inserted));
    await invoke('AMAZON.PreviousIntent'); assert.equal(attrs.taskwhack.choices.offset, 0);
    result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
    result = await skill.invoke(touch(screen(result), 'filterToday', '', { access: otherAccess })); assert.match(speech(result), /no longer available/);
    clock = Date.parse('2026-03-29T23:01:00Z'); result = await invoke('SelectOrdinalIntent', { ordinal: 'first' }); assert.match(speech(result), /changed/);
    await invoke('TodayTasksIntent'); assert(!attrs.taskwhack.choices.items.some(o => o.id === personal));
    const template = { is_sporadic: 0, is_long_term_goal: 0, status: 'not_started', archived: 0, group_id: null, type_id: routine };
    for (const day of ['2026-03-29', '2026-10-25']) {
      const due = zonedTimestamp(day, '00:00', 'Europe/London'), noon = zonedTimestamp(day, '12:00', 'Europe/London');
      assert(taskMatchesFilters({ ...template, due_date: due }, { view: 'today' }, 'Europe/London', noon));
      assert(!taskMatchesFilters({ ...template, due_date: due }, { view: 'overdue' }, 'Europe/London', noon));
      assert(taskMatchesFilters({ ...template, due_date: due - 86400000 }, { view: 'overdue' }, 'Europe/London', noon));
    }
    for (const zone of ['America/Los_Angeles', 'Pacific/Auckland']) {
      const now = Date.parse('2026-03-29T00:30:00Z');
      assert(taskMatchesFilters({ ...template, due_date: now }, { view: 'today' }, zone, now));
      assert(!taskMatchesFilters({ ...template, due_date: now }, { view: 'overdue' }, zone, now));
      assert(!taskMatchesFilters({ ...template, due_date: null }, { view: 'today' }, zone, now));
    }
    await invoke('ClearFiltersIntent'); await invoke('TodayTasksIntent');
    db.prepare("UPDATE users SET push_time_zone = 'America/Los_Angeles' WHERE id = 'owner'").run();
    result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /changed/);
    db.prepare("UPDATE users SET push_time_zone = 'Europe/London' WHERE id = 'owner'").run();
    await invoke('FilterTasksIntent', { filters: 'my Work tasks' });
    db.prepare("UPDATE task_types SET archived = 1 WHERE id = 'work'").run();
    result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /changed/);
    await invoke('CreateTaskIntent', { title: 'Must never be saved' });
    await invoke('TodayTasksIntent'); await invoke('AMAZON.YesIntent');
    await invoke('AMAZON.CancelIntent'); await invoke('AMAZON.YesIntent');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, taskCount + 1); assert.equal(reminders.length, 0);
    console.log('Alexa filters: AND combinations, category separation, real/duplicate names, permissions, empty controls, stable paging, touch parity, stale screens, local midnight and DST passed.');
  } finally { Date.now = realNow; }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());


