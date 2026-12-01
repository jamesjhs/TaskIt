const assert = require('node:assert/strict');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'task-transitions-test-only';
const db = require('../server/dist/db').default;
const loot = require('../server/dist/services/gamification');
const express = require('express');
const jwt = require('jsonwebtoken');
let server;
const originalRandom = Math.random;

async function main() {
  const now = Date.now();
  for (const id of ['owner', 'assignee', 'outsider']) {
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)")
      .run(id, id, id + '@example.test', now);
  }
  const type = db.prepare('SELECT id FROM task_types LIMIT 1').get().id;
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('group', 'Group', 'key', 'owner', ?)").run(now);
  for (const id of ['owner', 'assignee']) {
    db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES ('group', ?, 'member', ?)").run(id, now);
  }
  db.prepare("INSERT INTO item_categories (id, name, created_at) VALUES ('review', 'Review', ?)").run(now);
  db.prepare("INSERT INTO collectibles (id, name, category_id, rarity, created_at) VALUES ('review', 'Review', 'review', 'common', ?)").run(now);
  Math.random = () => 0;
  const app = express();
  app.use(express.json());
  app.use('/tasks', require('../server/dist/routes/tasks').default);
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  async function request(id, suffix, body, { user = 'owner', method = 'PATCH', status = 200 } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/tasks/${id}${suffix}`, {
      method, headers: { Authorization: 'Bearer ' + jwt.sign({ id: user, token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  function add(id, recurring = true) {
    db.prepare(`INSERT INTO tasks (id, title, type_id, created_by, group_id, created_at, updated_at,
      due_date, recur_interval, recur_unit, xp_multiplier, notify_7day, notify_popup_1day)
      VALUES (?, ?, ?, 'owner', 'group', ?, ?, ?, ?, ?, 3, 0, 1)`)
      .run(id, id, type, now - 60000, now, now + 86400000, recurring ? 1 : null, recurring ? 'days' : null);
    db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'assignee')").run(id);
    db.prepare("INSERT INTO task_subtasks (id, task_id, title, completed, xp_claimed, sort_order, created_at) VALUES (?, ?, 'Subtask', 1, 1, 2, ?)")
      .run(id + '-sub', id, now);
  }
  const row = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  const successors = title => db.prepare('SELECT * FROM tasks WHERE title = ? AND id != ?').all(title, title);
  const xp = () => db.prepare('SELECT COALESCE(SUM(xp), 0) AS n FROM user_skills').get().n;

  // Both entry points must produce the same complete state and only one successor.
  for (const endpoint of ['', '/status']) {
    const id = endpoint ? 'status' : 'edit';
    add(id);
    await request(id, endpoint, { status: 'complete' }, { user: 'outsider', status: 403 });
    const before = xp();
    await request(id, endpoint, { status: 'complete' }, { user: 'assignee' });
    const completed = row(id);
    assert.equal(completed.archived, 1);
    assert.equal(completed.completed_by, 'assignee');
    assert.equal(completed.xp_claimed, 1);
    assert.equal(xp() - before, 150);
    const next = successors(id)[0];
    assert.equal(next.xp_multiplier, 3);
    assert.equal(next.notify_7day, 0);
    assert.equal(next.notify_popup_1day, 1);
    assert.equal(next.status, 'not_started');
    assert.equal(next.xp_claimed, 0);
    assert.equal(next.recurrence_spawned, 0);
    assert.equal(db.prepare('SELECT user_id FROM task_assignees WHERE task_id = ?').get(next.id).user_id, 'assignee');
    const sub = db.prepare('SELECT completed, xp_claimed, sort_order FROM task_subtasks WHERE task_id = ?').get(next.id);
    assert.deepEqual(sub, { completed: 0, xp_claimed: 0, sort_order: 2 });
    const after = xp();
    await Promise.all(Array.from({ length: 3 }, () => request(id, endpoint, { status: 'complete' })));
    await request(id, '/status', { status: 'complete', timeLimitMinutes: null });
    assert.equal(row(id).completed_at, completed.completed_at);
    assert.equal(xp(), after);
    assert.equal(successors(id).length, 1);
    await request(id, '/status', { status: 'not_started' });
    await request(id, '/status', { status: 'complete' });
    await request(id, '/archive', {}); // unarchive
    await request(id, '/archive', {}); // archive again
    assert.equal(successors(id).length, 1);
    await request(id, '', undefined, { method: 'DELETE', status: 204 });
    assert.equal(successors(id).length, 1, 'Deleting a completed occurrence must not spawn again');
  }

  for (const action of ['archive', 'delete']) {
    add(action);
    await request(action, action === 'archive' ? '/archive' : '', action === 'archive' ? {} : undefined,
      { method: action === 'archive' ? 'PATCH' : 'DELETE', status: action === 'archive' ? 200 : 204 });
    assert.equal(successors(action).length, 1);
    assert.equal(successors(action)[0].xp_multiplier, 3);
  }

  // Failed successor writes must restore all edits, assignments, status and rewards.
  add('insert-failure');
  const original = row('insert-failure');
  db.exec("CREATE TRIGGER fail_successor BEFORE INSERT ON tasks WHEN NEW.title='Changed' BEGIN SELECT RAISE(ABORT, 'test insert failure'); END");
  await request('insert-failure', '', { title: 'Changed', assigneeIds: [], status: 'complete' }, { status: 500 });
  assert.deepEqual(row('insert-failure'), original);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_assignees WHERE task_id = ?').get(original.id).n, 1);
  db.exec('DROP TRIGGER fail_successor');

  // Fail after XP and loot have been generated; neither may survive a rollback.
  loot.claimPendingDrop('owner');
  loot.claimPendingDrop('assignee');
  add('reward-failure');
  const beforeFailure = xp();
  db.exec("CREATE TRIGGER fail_claim BEFORE UPDATE OF xp_claimed ON tasks WHEN NEW.id='reward-failure' BEGIN SELECT RAISE(ABORT, 'test claim failure'); END");
  await request('reward-failure', '/status', { status: 'complete' }, { status: 500 });
  assert.equal(row('reward-failure').status, 'not_started');
  assert.equal(row('reward-failure').archived, 0);
  assert.equal(row('reward-failure').xp_claimed, 0);
  assert.equal(successors('reward-failure').length, 0);
  assert.equal(xp(), beforeFailure);
  assert.equal(loot.getPendingDrop('owner'), null);
  db.exec('DROP TRIGGER fail_claim');
  await request('reward-failure', '/status', { status: 'complete' });
  assert.equal(successors('reward-failure').length, 1);
  assert.equal(xp() - beforeFailure, 150);
  assert.ok(loot.getPendingDrop('owner'));

  // Saving other fields must not clear an active timer or restamp completion.
  add('timer', false);
  await request('timer', '/status', { status: 'started', timeLimitMinutes: 5 });
  const started = row('timer');
  await request('timer', '', { status: 'started', title: 'Edited timer' });
  assert.equal(row('timer').time_limit_expires_at, started.time_limit_expires_at);
  await request('timer', '', { status: 'complete' });
  assert.equal(row('timer').archived, 1);
  assert.equal(row('timer').time_limit_expires_at, null);

  // A claim belongs to the subtask, regardless of toggling or which assignee ticks it.
  add('subtasks', false);
  db.prepare('UPDATE task_subtasks SET completed = 0, xp_claimed = 0 WHERE id = ?').run('subtasks-sub');
  const beforeSubtask = xp();
  assert.equal((await request('subtasks', '/subtasks/subtasks-sub', { completed: true })).awardedXp, 5);
  await request('subtasks', '/subtasks/subtasks-sub', { completed: false });
  assert.equal((await request('subtasks', '/subtasks/subtasks-sub', { completed: true }, { user: 'assignee' })).awardedXp, 0);
  assert.equal(xp() - beforeSubtask, 5);
  console.log('Task transitions: endpoint parity, retries, recurrence copies, rollback, loot recovery, timers, access and subtask claims passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  Math.random = originalRandom;
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
});
