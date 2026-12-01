const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'task-completion-test-only';
const db = require('../server/dist/db').default;
const express = require('express');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES ('owner', 'owner', 'owner@example.test', 'unused', ?)").run(Date.now());
  const type = db.prepare('SELECT id FROM task_types LIMIT 1').get().id;
  const app = express();
  app.use(express.json());
  app.use('/api/tasks', require('../server/dist/routes/tasks').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET);
  let fail = false;
  let failCompletion = false;
  const writes = [];
  async function api(method, url, body) {
    if (fail) throw new Error('Test request failure');
    if (failCompletion && url.endsWith('/status')) throw new Error('Test completion failure');
    if (method !== 'GET') writes.push({ method, url });
    const response = await fetch(origin + '/api' + url, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data;
  }
  const source = await api('POST', '/tasks', { title: 'A task & its subtasks', typeId: type });
  const sub = await api('POST', `/tasks/${source.id}/subtasks`, { title: 'Already finished' });
  await api('POST', `/tasks/${source.id}/subtasks`, { title: 'Still to do' });
  await api('PATCH', `/tasks/${source.id}/subtasks/${sub.id}`, { completed: true });
  db.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run(Date.now() - 60000, source.id);
  const original = db.prepare('SELECT * FROM tasks WHERE id = ?').get(source.id);

  const nodes = new Map();
  function node() {
    const classes = new Set(['hidden']);
    return { value: '', checked: false, disabled: false, innerHTML: '', textContent: '', dataset: {},
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name) },
      appendChild() {}, setAttribute(name, value) { this[name] = value; }, focus() {},
      querySelector: () => ({ focus() {} }),
    };
  }
  const get = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  let closed = false;
  const notices = [];
  const context = vm.createContext({
    console, api, currentDetailTask: original, taskTypes: [{ id: type, name: 'Type' }], groups: [],
    document: { getElementById: get, createElement: node }, history: { state: {} }, currentAppPage: 'tasks',
    tasksMap: new Map(), gamificationEnabled: false, toast: text => notices.push(text),
    escHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    closeDetailModalAndReplaceHistory() { closed = true; context.currentDetailTask = null; },
    writeAppHistory() {}, applyUserNotificationDefaults() {}, updateTaskMode() {},
    loadTasks() {}, loadLongTermGoals() {}, openDetail(task) { context.currentDetailTask = task; context.hideTaskCompleteWarning(); },
  });
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/\r\n/g, '\n');
  const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  vm.runInContext(extract('function openTaskModalWithMode(mode)', 'function closeTaskModal('), context);
  vm.runInContext(extract('let _pendingSubtasks = [];', '// Load and render subtasks'), context);
  vm.runInContext(extract('let _completionChoiceInFlight = false;', 'function editCurrentTask()'), context);
  const run = code => vm.runInContext(code, context);

  writes.length = 0;
  await run('quickStatus("complete")');
  assert.equal(get('taskCompleteWarning').classList.contains('hidden'), false);
  assert.equal(writes.length, 0, 'Showing the warning must not complete the task');
  run('hideTaskCompleteWarning()');
  assert.equal(get('taskCompleteWarning').classList.contains('hidden'), true);
  assert.equal(writes.length, 0, 'Cancel must not save anything');

  const popupButtons = ['taskCompleteOk', 'taskCompleteCopy', 'taskCompleteCancel'].map(get);
  get('taskCompleteWarning').querySelectorAll = () => popupButtons.filter(button => !button.disabled);
  popupButtons.forEach(button => { button.focus = () => { context.document.activeElement = button; }; });
  context.document.activeElement = get('taskCompleteWarning');
  context.handleTaskCompletionKeydown({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(context.document.activeElement, get('taskCompleteCancel'));
  context.handleTaskCompletionKeydown({ key: 'Tab', shiftKey: false, preventDefault() {} });
  assert.equal(context.document.activeElement, get('taskCompleteOk'));
  await run('quickStatus("complete")');
  context.handleTaskCompletionKeydown({ key: 'Escape', preventDefault() {} });
  assert.equal(get('taskCompleteWarning').classList.contains('hidden'), true);
  assert.equal(writes.length, 0, 'Escape dismisses the popup without saving');

  await run('quickStatus("complete")');
  fail = true;
  await run('copyCurrentTaskToNew()');
  assert.equal(closed, false, 'Failed copies keep the original open');
  assert.equal(get('taskCompleteCopy').disabled, false);
  fail = false;
  failCompletion = true;
  await run('copyCurrentTaskToNew()');
  assert.equal(closed, false, 'A failed completion must not open a copy');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(source.id).status, original.status);
  failCompletion = false;
  await run('copyCurrentTaskToNew()');
  assert.equal(closed, true);
  assert.equal(writes.length, 1, 'Copy must complete the original through the status endpoint');
  assert.equal(writes[0].url, `/tasks/${source.id}/status`);
  assert.equal(get('taskEditId').value, '');
  assert.equal(get('taskTitle').value, original.title);
  assert.equal(get('taskStatus').value, 'not_started');
  assert.equal(get('taskSporadic').checked, false);
  assert.equal(get('taskLongTermGoal').checked, false);
  assert.equal(get('taskRecurEnabled').checked, false);
  assert.ok(get('taskDueDate').value, 'Normal date selection is available');
  const pending = JSON.parse(run('JSON.stringify(_pendingSubtasks)'));
  assert.deepEqual(pending.map(s => s.title), ['Already finished', 'Still to do']);
  assert.ok(pending.every(s => !s.id), 'Copied subtasks must be new records');
  const due = Date.now() + 86400000;
  const copy = await api('POST', '/tasks', { title: get('taskTitle').value, typeId: get('taskType').value,
    dueDate: due, recurInterval: 2, recurUnit: 'weeks' });
  context.copyId = copy.id;
  await run('createPendingSubtasks(copyId)');
  const saved = db.prepare('SELECT * FROM tasks WHERE id = ?').get(copy.id);
  assert.equal(saved.status, 'not_started');
  assert.equal(saved.due_date, due);
  assert.equal(saved.recur_interval, 2);
  assert.equal(saved.recur_unit, 'weeks');
  const copiedSubs = await api('GET', `/tasks/${copy.id}/subtasks`);
  assert.equal(copiedSubs.length, 2);
  assert.ok(copiedSubs.every(s => s.completed === 0 && !s.completed_at && !s.completed_by));
  const completedOriginal = db.prepare('SELECT * FROM tasks WHERE id = ?').get(source.id);
  assert.equal(completedOriginal.status, 'complete');
  assert.equal(completedOriginal.completed_by, 'owner');
  assert.ok(completedOriginal.completed_at);
  assert.ok(db.prepare("SELECT SUM(xp) AS xp FROM user_skills WHERE user_id = 'owner'").get().xp > 0);

  context.currentDetailTask = saved;
  await run('quickStatus("complete")');
  fail = true;
  await run('confirmTaskCompletion()');
  assert.equal(get('taskCompleteWarning').classList.contains('hidden'), false);
  fail = false;
  await run('confirmTaskCompletion()');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(copy.id).status, 'complete');

  const recurring = await api('POST', '/tasks', { title: 'Recurring source', typeId: type,
    dueDate: due, recurInterval: 1, recurUnit: 'weeks' });
  context.currentDetailTask = recurring;
  const before = db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count;
  await run('copyCurrentTaskToNew()');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(recurring.id).status, 'complete');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count, before + 1,
    'Copying must retain the regular next-occurrence behavior for recurring tasks');
  assert.equal(get('taskEditId').value, '');
  assert.equal(get('taskTitle').value, 'Recurring source');
  console.log('Completion popup, OK/Cancel, copy draft, fresh subtasks, and date/recurrence checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
