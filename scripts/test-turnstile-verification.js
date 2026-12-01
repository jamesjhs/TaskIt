const assert = require('node:assert/strict');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'captcha-verification-test-only';
process.env.BASE_URL = 'http://localhost:3000';
process.env.TURNSTILE_SITE_KEY = 'environment-site-key';
process.env.TURNSTILE_SECRET_KEY = 'environment-secret-that-must-not-be-used';
const db = require('../server/dist/db').default;
const express = require('express');
const mail = require('../server/dist/services/mail');
const originalFetch = global.fetch;
let server;

async function main() {
  let emails = 0, calls = 0, expectedSecret = 'saved-secret';
  let validation = { success: true }, networkFailure = false;
  mail.sendMagicLink = async () => { emails++; };
  db.prepare('UPDATE turnstile_settings SET site_key = ?, secret_key = ?, enabled = 1 WHERE id = 1')
    .run('saved-site-key', expectedSecret);
  global.fetch = async (url, options) => {
    if (url !== 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return originalFetch(url, options);
    calls++;
    const body = JSON.parse(options.body);
    assert.equal(body.secret, expectedSecret, 'Use the secret paired with the saved site key, not the environment seed');
    assert.ok(body.response);
    assert.ok(options.signal);
    if (networkFailure) throw new Error('Test Cloudflare outage');
    return { ok: true, json: async () => validation };
  };
  const app = express(); app.use(express.json());
  app.use('/api/auth', require('../server/dist/routes/auth').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  let counter = 0;
  async function register(token, status) {
    const username = 'captcha-user-' + (++counter);
    const response = await originalFetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email: `${username}@example.test`, password: 'test-password-123', turnstileToken: token }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    const row = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    assert.equal(!!row, status === 201, 'Rejected CAPTCHA must not create an account');
    assert.ok(!JSON.stringify(data).includes(expectedSecret), 'Never return the secret');
    return data;
  }
  const settings = await (await originalFetch(base + '/turnstile')).json();
  assert.deepEqual(settings, { enabled: true, site_key: 'saved-site-key' });
  await register('valid-token', 201);
  assert.equal(emails, 1);
  expectedSecret = 'updated-secret';
  db.prepare('UPDATE turnstile_settings SET secret_key = ? WHERE id = 1').run(expectedSecret);
  await register('another-valid-token', 201);
  const beforeMissing = calls;
  await register('', 400);
  await register({ invalid: 'type' }, 400);
  await register('x'.repeat(2049), 400);
  assert.equal(calls, beforeMissing);
  validation = { success: false, 'error-codes': ['timeout-or-duplicate'] };
  assert.match((await register('expired-token', 400)).error, /expired or was already used/);
  validation = { success: false, 'error-codes': ['invalid-input-secret'] };
  await register('token', 503);
  networkFailure = true;
  await register('token', 503);
  networkFailure = false;
  db.prepare("UPDATE turnstile_settings SET secret_key = '' WHERE id = 1").run();
  const beforeIncomplete = calls;
  await register('token', 503);
  assert.equal(calls, beforeIncomplete, 'Missing saved secrets must fail closed');
  db.prepare('UPDATE turnstile_settings SET enabled = 0 WHERE id = 1').run();
  await register('', 201);
  assert.equal(calls, beforeIncomplete, 'Explicitly disabled CAPTCHA needs no verification');
  assert.equal(emails, 3);
  console.log('Turnstile verification: saved key pair, key updates, token validation, expired tokens, outages, and disabled CAPTCHA passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.fetch = originalFetch;
  if (server) server.close(); db.close();
});
