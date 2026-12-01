const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'reminder-default-test-only';
const db = require('../server/dist/db').default;
const express = require('express');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  for (const id of ['owner', 'other']) {
    db.prepare('INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, id, `${id}@example.test`, 'unused', Date.now());
  }
  db.prepare("UPDATE users SET push_notifications_enabled = 1, push_reminder_time = '11:15', push_time_zone = 'Europe/London' WHERE id = 'owner'").run();
  const app = express(); app.use(express.json());
  app.use('/api/tasks', require('../server/dist/routes/tasks').default);
  app.use('/api/users', require('../server/dist/routes/users').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const token = jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let failTask = false, failPreferences = false, writes = 0, closes = 0;
  const notices = [];
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', checked: false, disabled: false, textContent: '',
      classList: { contains: () => id === 'taskXpMultiplierRow' } });
    return nodes.get(id);
  };
  const context = vm.createContext({ document: { getElementById: get, querySelectorAll: () => [] },
    toast: message => notices.push(message), resetSubtaskPanel() {}, createPendingSubtasks() {}, createAndDeleteSubtasks() {},
    closeTaskModalAndReplaceHistory() { closes++; }, loadTasks() {}, loadSporadicTasks() {}, loadLongTermGoals() {},
    api: async (method, url, body) => {
      if (failTask && method === 'POST' && url === '/tasks') throw new Error('Task save failed');
      if (method === 'PATCH' && url.endsWith('/notification-preferences')) {
        writes++; if (failPreferences) throw new Error('Preference save failed');
      }
      const response = await fetch(base + url, { method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(data));
      return data;
    },
  });
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  vm.runInContext(extract('async function saveTaskReminderDefaults(body)', '// ========== Task Detail'), context);
  vm.runInContext(extract('async function applyUserNotificationDefaults()', '// ========== Task Recurrence'), context);
  get('taskTitle').value = 'Reminder task';
  get('taskType').value = db.prepare("SELECT id FROM task_types WHERE name = 'Routine' AND created_by IS NULL AND group_id IS NULL").get().id;
  get('taskDueDate').value = '2027-01-07';
  const prefs = id => JSON.parse(db.prepare('SELECT notification_preferences FROM users WHERE id = ?').get(id).notification_preferences);
  const before = prefs('owner');
  const submit = () => context.handleTaskSubmit({ preventDefault() {} });

  get('notifyEmail7day').checked = true;
  get('notifyPopupOnday').checked = true;
  await submit();
  assert.equal(writes, 0, 'Unchecked must not change defaults');
  assert.deepEqual(prefs('owner'), before);

  get('saveTaskReminderDefaults').checked = true;
  await submit();
  const selected = { email: { notify_7day: true, notify_1day: false, notify_onday: false },
    popup: { notify_7day: false, notify_1day: false, notify_onday: true } };
  assert.equal(writes, 1);
  assert.deepEqual(prefs('owner'), selected);
  assert.deepEqual(prefs('other'), before, 'Defaults belong only to the signed-in user');
  assert.deepEqual(db.prepare("SELECT push_notifications_enabled, push_reminder_time, push_time_zone FROM users WHERE id = 'owner'").get(),
    { push_notifications_enabled: 1, push_reminder_time: '11:15', push_time_zone: 'Europe/London' });
  get('notifyEmail7day').checked = false;
  get('notifyPopupOnday').checked = false;
  await context.applyUserNotificationDefaults();
  assert.equal(get('notifyEmail7day').checked, true);
  assert.equal(get('notifyPopupOnday').checked, true, 'Subsequent new forms inherit the saved choices');

  get('notifyEmail7day').checked = false;
  failTask = true;
  await submit();
  assert.equal(writes, 1, 'A failed task save must not change defaults');
  assert.deepEqual(prefs('owner'), selected);
  failTask = false;
  failPreferences = true;
  const taskCount = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  const beforeClose = closes;
  await submit();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, taskCount + 1);
  assert.equal(closes, beforeClose + 1, 'A defaults failure must not leave a saved task open for duplicate submission');
  assert.ok(notices.some(message => message.includes('Task saved, but reminder defaults could not be saved')));
  assert.deepEqual(prefs('owner'), selected);

  failPreferences = false;
  get('taskEditId').value = db.prepare('SELECT id FROM tasks LIMIT 1').get().id;
  get('taskStatus').value = 'not_started';
  const beforeEdit = writes;
  await submit();
  assert.equal(writes, beforeEdit, 'Editing an existing task must not replace new-task defaults');
  console.log('Task reminder defaults: opt-in, persistence, next form, user isolation, push settings, failures, and edits passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close(); db.close();
});
