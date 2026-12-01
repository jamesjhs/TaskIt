const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'two-factor-test-only';
const db = require('../server/dist/db').default;
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  // Avoid sending real mail from this isolated test database.
  db.prepare('UPDATE smtp_settings SET enabled = 0').run();
  const password = 'test-password-123';
  for (const id of ['alice', 'bob']) {
    db.prepare('INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, id, `${id}@example.test`, bcrypt.hashSync(password, 4), Date.now());
  }
  const app = express();
  app.use(express.json());
  app.use('/auth', require('../server/dist/routes/auth').default);
  app.use('/users', require('../server/dist/routes/users').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = jwt.sign({ id: 'alice', token_version: 0 }, process.env.JWT_SECRET);
  async function request(path, method = 'GET', body, token = session, status = 200) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const login = (pass = password, status = 200) => request('/auth/login', 'POST', {
    email: 'alice@example.test', password: pass,
  }, null, status);
  const preference = () => db.prepare('SELECT two_factor_enabled FROM users WHERE id = ?').get('alice').two_factor_enabled;

  assert.deepEqual(await request('/users/me/two-factor'), { enabled: true });
  await request('/users/me/two-factor', 'PATCH', { enabled: false, currentPassword: password }, null, 401);
  await request('/users/me/two-factor', 'PATCH', { enabled: 'false', currentPassword: password }, session, 400);
  await request('/users/me/two-factor', 'PATCH', { enabled: false, currentPassword: 'wrong' }, session, 403);
  assert.equal(preference(), 1);
  const first = await login();
  assert.equal(first.status, 'otp_required');
  assert.equal(first.token, undefined);
  await request('/users/me/two-factor', 'PATCH', { enabled: false, currentPassword: password, userId: 'bob' });
  assert.equal(preference(), 0);
  assert.equal(db.prepare('SELECT two_factor_enabled FROM users WHERE id = ?').get('bob').two_factor_enabled, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM otp_tokens WHERE user_id = ?').get('alice').n, 0);
  await request('/auth/verify-otp', 'POST', { sessionId: first.sessionId, code: '123456' }, null, 400);
  await login('wrong', 401);
  const signedIn = await login();
  assert.equal(jwt.verify(signedIn.token, process.env.JWT_SECRET).id, 'alice');
  assert.equal(signedIn.user.email, 'alice@example.test');
  assert.ok(signedIn.expiresAt > Date.now());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM otp_tokens WHERE user_id = ?').get('alice').n, 0);
  assert.deepEqual(await request('/users/me/two-factor', 'GET', undefined, signedIn.token), { enabled: false });
  db.prepare('UPDATE users SET email_verified = 0 WHERE id = ?').run('alice');
  await login(password, 403);
  db.prepare('UPDATE users SET email_verified = 1, locked_until = ? WHERE id = ?').run(Date.now() + 60000, 'alice');
  await login(password, 423);
  db.prepare('UPDATE users SET locked_until = NULL WHERE id = ?').run('alice');
  await request('/users/me/two-factor', 'PATCH', { enabled: true, currentPassword: password });
  const challenge = await login();
  assert.equal(challenge.status, 'otp_required');
  db.prepare('UPDATE otp_tokens SET code = ? WHERE id = ?')
    .run(createHash('sha256').update('123456').digest('hex'), challenge.sessionId);
  const incorrect = await request('/auth/verify-otp', 'POST', { sessionId: challenge.sessionId, code: '000000' }, null, 401);
  assert.equal(incorrect.error, 'Incorrect verification code');
  const verified = await request('/auth/verify-otp', 'POST', { sessionId: challenge.sessionId, code: '123456' }, null);
  assert.equal(jwt.verify(verified.token, process.env.JWT_SECRET).id, 'alice');
  console.log('Two-factor preference, password login, OTP login, and account guards passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
