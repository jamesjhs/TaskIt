const assert = require('node:assert/strict');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'group-membership-test-only';
const db = require('../server/dist/db').default;
const express = require('express');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  const now = Date.now();
  for (const id of ['admin', 'otherAdmin', 'friend', 'member', 'outsider']) {
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'unused', ?)")
      .run(id, id, id + '@example.test', now);
  }
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('g', 'Test Group', 'secret', 'admin', ?)").run(now);
  const addMember = (id, role = 'member') => db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES ('g', ?, ?, ?)").run(id, role, now);
  addMember('admin', 'admin'); addMember('member');
  db.prepare("INSERT INTO user_friends (user_id, friend_id, created_at) VALUES ('admin', 'friend', ?)").run(now);
  db.prepare("INSERT INTO user_friends (user_id, friend_id, created_at) VALUES ('friend', 'admin', ?)").run(now);
  const app = express();
  app.use(express.json());
  app.use('/groups', require('../server/dist/routes/groups').default);
  app.use('/users', require('../server/dist/routes/users').default);
  app.use('/friends', require('../server/dist/routes/friends').default);
  app.use('/tasks', require('../server/dist/routes/tasks').default);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  async function request(path, { user = 'admin', method = 'GET', body, status = 200 } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (user) headers.Authorization = 'Bearer ' + jwt.sign({ id: user, username: user, email: user + '@example.test', token_version: 0 }, process.env.JWT_SECRET);
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, path + ': ' + JSON.stringify(data));
    return data;
  }
  const invite = () => request('/groups/g/friend-invites', { method: 'POST', body: { username: 'friend' }, status: 201 });
  const respond = (id, action, extra = {}) => request('/groups/friend-invites/' + id + '/respond', {
    user: 'friend', method: 'POST', body: { action, xp_share: false }, ...extra,
  });
  const member = id => db.prepare("SELECT * FROM group_members WHERE group_id = 'g' AND user_id = ?").get(id);
  const state = id => db.prepare('SELECT status FROM group_friend_invites WHERE id = ?').get(id)?.status;
  await request('/groups/g/friend-invites', { user: null, method: 'POST', body: { username: 'friend' }, status: 401 });
  for (const user of ['member', 'outsider']) {
    await request('/groups/g/friend-invites', { user, method: 'POST', body: { username: 'friend' }, status: 403 });
    await request('/groups/g/members/admin', { user, method: 'DELETE', status: 403 });
  }
  for (const username of [null, {}, '', 'outsider', 'admin']) {
    await request('/groups/g/friend-invites', { method: 'POST', body: { username }, status: 400 });
  }
  await request('/groups/g/friend-invites', { method: 'POST', status: 400 });
  let i = await invite();
  await request('/groups/g/friend-invites', { method: 'POST', body: { username: 'friend' }, status: 409 });
  await respond(i.id, 'accept', { user: 'outsider', status: 404 });
  await respond(i.id, 'ignore', { status: 400 });
  await request('/groups/friend-invites/' + i.id + '/respond', { user: 'friend', method: 'POST', status: 400 });
  await respond(i.id, 'accept', { body: { action: 'accept', xp_share: 'false' }, status: 400 });
  // Invitations survive message caps and cannot be dismissed like ordinary alerts.
  for (let n = 0; n < 55; n++) db.prepare("INSERT INTO user_alerts (id, user_id, message, created_at) VALUES (?, 'friend', 'Message', ?)").run('alert-' + n, now + n);
  const alerts = await request('/users/me/alerts', { user: 'friend' });
  assert.equal(alerts.length, 51);
  assert.equal(alerts[0].invite_id, i.id);
  await request('/users/me/alerts/' + i.id + '/read', { user: 'friend', method: 'PATCH', status: 404 });
  assert.equal((await request('/users/me/alerts', { user: 'outsider' })).length, 0);
  await respond(i.id, 'refuse'); await respond(i.id, 'refuse');
  assert.equal(state(i.id), 'refused'); assert.equal(member('friend'), undefined);
  await respond(i.id, 'accept', { status: 410 });
  i = await invite();
  // A failed membership write must leave the invitation pending for retry.
  db.exec("CREATE TRIGGER fail_join BEFORE INSERT ON group_members WHEN NEW.user_id='friend' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  await respond(i.id, 'accept', { status: 500 });
  assert.equal(state(i.id), 'pending'); assert.equal(member('friend'), undefined);
  db.exec('DROP TRIGGER fail_join');
  await Promise.all([respond(i.id, 'accept'), respond(i.id, 'accept')]);
  assert.equal(member('friend').xp_share, 0); assert.equal(state(i.id), 'accepted');
  await request('/groups/g/friend-invites', { method: 'POST', body: { username: 'friend' }, status: 409 });
  await request('/groups/g/members/me', { user: 'friend', method: 'DELETE' });
  await respond(i.id, 'accept');
  assert.equal(member('friend'), undefined, 'Replaying an old accepted invite must not recreate membership');
  i = await invite();
  db.prepare('UPDATE group_friend_invites SET expires_at = ? WHERE id = ?').run(now - 1, i.id);
  await respond(i.id, 'accept', { status: 410 }); assert.equal(state(i.id), 'expired');
  i = await invite();
  await request('/users/admin/block', { user: 'friend', method: 'POST', body: {} });
  await respond(i.id, 'accept', { status: 410 }); assert.equal(state(i.id), 'cancelled');
  await request('/groups/g/friend-invites', { method: 'POST', body: { username: 'friend' }, status: 400 });
  await request('/users/admin/block', { user: 'friend', method: 'DELETE' });
  i = await invite();
  await request('/friends/friend', { method: 'DELETE' });
  await respond(i.id, 'accept', { status: 410 }); assert.equal(state(i.id), 'cancelled');
  db.prepare("INSERT INTO user_friends (user_id, friend_id, created_at) VALUES ('admin', 'friend', ?)").run(now);
  i = await invite();
  addMember('otherAdmin', 'admin');
  await request('/groups/g/members/admin/role', { user: 'otherAdmin', method: 'PATCH', body: { role: 'member' } });
  await respond(i.id, 'accept', { status: 410 }); assert.equal(state(i.id), 'cancelled');
  await request('/groups/g/members/admin/promote', { user: 'otherAdmin', method: 'POST', body: {} });
  await request('/groups/g/members/otherAdmin', { method: 'DELETE' });
  for (const path of ['/groups/g/members/me', '/groups/g/members/admin']) {
    await request(path, { method: 'DELETE', status: 409 });
  }
  await request('/groups/g/members/admin/demote', { method: 'POST', body: {}, status: 409 });
  await request('/groups/g/members/admin/role', { method: 'PATCH', body: { role: 'member' }, status: 409 });

  // Removing a creator revokes both creator and assignee access and preserves tasks.
  const type = db.prepare('SELECT id FROM task_types LIMIT 1').get().id;
  const addTask = (id, owner) => db.prepare(`INSERT INTO tasks (id, title, type_id, created_by, group_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'g', ?, ?)`).run(id, id, type, owner, now, now);
  addTask('shared', 'member');
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES ('shared', 'member')").run();
  db.exec("CREATE TRIGGER fail_remove BEFORE DELETE ON group_members WHEN OLD.user_id='member' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  await request('/groups/g/members/member', { method: 'DELETE', status: 500 });
  assert.equal(db.prepare("SELECT created_by FROM tasks WHERE id='shared'").get().created_by, 'member');
  assert.ok(member('member'));
  db.exec('DROP TRIGGER fail_remove');
  await request('/groups/g/members/member', { method: 'DELETE' });
  assert.equal(member('member'), undefined);
  assert.equal(db.prepare("SELECT created_by FROM tasks WHERE id='shared'").get().created_by, 'admin');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM task_assignees WHERE user_id='member'").get().n, 0);
  assert.equal((await request('/tasks', { user: 'member' })).length, 0);
  await request('/tasks/shared/notes', { user: 'member', status: 403 });
  await request('/tasks/shared/status', { user: 'member', method: 'PATCH', body: { status: 'complete' }, status: 403 });
  // Leaving as creator transfers group ownership to another admin.
  addMember('otherAdmin', 'admin');
  const leavingInvite = await invite();
  db.prepare("INSERT INTO group_invites (token, group_id, multi_use, created_by, expires_at, used, created_at) VALUES ('departing-link', 'g', 1, 'admin', ?, 0, ?)").run(now + 100000, now);
  await request('/groups/g/members/me', { method: 'DELETE' });
  assert.equal(db.prepare("SELECT created_by FROM groups WHERE id='g'").get().created_by, 'otherAdmin');
  assert.equal(state(leavingInvite.id), 'cancelled');
  await request('/groups/invite/departing-link/accept', { user: 'outsider', method: 'POST', body: {}, status: 410 });
  // Revoked multi-use links must not allow a removed inviter's link to work.
  db.prepare("INSERT INTO group_invites (token, group_id, multi_use, created_by, expires_at, used, created_at) VALUES ('revoked', 'g', 1, 'otherAdmin', ?, 1, ?)").run(now + 100000, now);
  await request('/groups/invite/revoked', { status: 410 });
  await request('/groups/invite/revoked/accept', { user: 'outsider', method: 'POST', body: {}, status: 410 });
  // Deleting a populated group also removes dependent task rows and invitations.
  db.prepare("INSERT INTO task_notes (id, task_id, user_id, note, created_at) VALUES ('note', 'shared', 'otherAdmin', 'Note', ?)").run(now);
  db.prepare("INSERT INTO task_subtasks (id, task_id, title, created_at) VALUES ('sub', 'shared', 'Sub', ?)").run(now);
  db.prepare("INSERT INTO task_history (id, task_id, user_id, action, timestamp) VALUES ('hist', 'shared', 'otherAdmin', 'test', ?)").run(now);
  db.prepare("INSERT INTO group_friend_invites (id, group_id, invited_user_id, created_by, created_at, expires_at) VALUES ('cleanup', 'g', 'friend', 'otherAdmin', ?, ?)").run(now, now + 10000);
  await request('/groups/g', { user: 'otherAdmin', method: 'DELETE' });
  assert.equal(state('cleanup'), undefined);
  assert.equal(db.prepare("SELECT id FROM tasks WHERE id='shared'").get(), undefined);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  console.log('Group invitation, authorization, lifecycle, rollback and task-access checks passed.');
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
