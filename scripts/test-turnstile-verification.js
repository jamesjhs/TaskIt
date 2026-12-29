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
const jwt = require('jsonwebtoken');
let server;

async function main() {
  let emails = 0, calls = 0, expectedSecret = 'saved-secret';
  let validation = { success: true, action: 'auth', hostname: '127.0.0.1' }, networkFailure = false;
  mail.sendMagicLink = async () => { emails++; };
  const seeded = db.prepare('SELECT site_key, secret_key, enabled FROM turnstile_settings WHERE id = 1').get();
  assert.equal(seeded.site_key, process.env.TURNSTILE_SITE_KEY);
  assert.equal(seeded.secret_key, process.env.TURNSTILE_SECRET_KEY);
  assert.equal(seeded.enabled, 1);
  db.prepare('INSERT INTO users (id, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('turnstile-admin', 'turnstile-admin', 'admin@example.test', 'unused', 'admin', Date.now());
  global.fetch = async (url, options) => {
    if (url !== 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return originalFetch(url, options);
    calls++;
    const body = Object.fromEntries(new URLSearchParams(options.body));
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(body.secret, expectedSecret, 'Use the secret paired with the saved site key, not the environment seed');
    assert.ok(body.response);
    assert.ok(options.signal);
    if (networkFailure) throw new Error('Test Cloudflare outage');
    return { ok: true, json: async () => validation };
  };
  const app = express(); app.use(express.json());
  app.use('/api/auth', require('../server/dist/routes/auth').default);
  app.use('/api/admin', require('../server/dist/routes/admin').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  const adminUrl = `http://127.0.0.1:${server.address().port}/api/admin/turnstile`;
  const adminHeaders = { Authorization: 'Bearer ' + jwt.sign({ id: 'turnstile-admin', token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' };
  async function saveSettings(body, status = 200) {
    const response = await originalFetch(adminUrl, { method: 'PUT', headers: adminHeaders, body: JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
  }
  assert.equal((await originalFetch(adminUrl)).status, 401);
  await saveSettings({ site_key: ' saved-site-key ', secret_key: ' saved-secret ', enabled: true });
  const adminSettings = await (await originalFetch(adminUrl, { headers: adminHeaders })).json();
  assert.equal(adminSettings.site_key, 'saved-site-key');
  assert.equal(adminSettings.secret_key_configured, true);
  assert(!('secret_key' in adminSettings));
  assert(!JSON.stringify(adminSettings).includes(expectedSecret));
  await saveSettings({ site_key: 'saved-site-key', secret_key: '', enabled: false });
  await saveSettings({ site_key: 'saved-site-key', enabled: true });
  assert.equal(db.prepare('SELECT secret_key FROM turnstile_settings WHERE id = 1').get().secret_key, expectedSecret);
  await saveSettings({ site_key: '', secret_key: '', enabled: true }, 400);
  await saveSettings({ site_key: 'saved-site-key', secret_key: {}, enabled: true }, 400);
  await saveSettings({ site_key: 'saved-site-key', secret_key: '', enabled: 'false' }, 400);
  await saveSettings({ site_key: 'x'.repeat(2049), secret_key: '', enabled: false }, 400);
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
  await saveSettings({ site_key: 'saved-site-key', secret_key: expectedSecret, enabled: true });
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
  validation = { success: true, action: 'auth', hostname: '127.0.0.1' };
  for (const [route, body, allowedStatus] of [
    ['login', { email: 'unknown@example.test', password: 'test-password-123' }, 401],
    ['verify-otp', { sessionId: 'unknown', code: '123456' }, 400],
    ['magic-link', { email: 'unknown@example.test' }, 200],
    ['forgot-password', { email: 'unknown@example.test' }, 200],
    ['reset-password', { token: 'unknown', newPassword: 'test-password-123' }, 400],
  ]) {
    async function postChallenge(turnstileToken) {
      const response = await originalFetch(base + '/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, turnstileToken }) });
      return { status: response.status, data: await response.json() };
    }
    const beforeMissingChallenge = calls;
    const missing = await postChallenge('');
    assert.equal(missing.status, 400, route);
    assert.match(missing.data.error, /CAPTCHA verification failed/, route);
    assert.equal(calls, beforeMissingChallenge, route + ': reject missing tokens locally');
    validation = { success: false, 'error-codes': ['timeout-or-duplicate'] };
    const expired = await postChallenge('expired-' + route);
    assert.equal(expired.status, 400, route);
    assert.match(expired.data.error, /expired or was already used/, route);
    validation = { success: false, 'error-codes': ['internal-error'] };
    assert.equal((await postChallenge('unavailable-' + route)).status, 503, route);
    validation = { success: true, action: 'auth', hostname: '127.0.0.1' };
    const beforeValidChallenge = calls;
    const valid = await postChallenge('valid-' + route);
    assert.equal(calls, beforeValidChallenge + 1, route + ': verify tokens server-side');
    assert.equal(valid.status, allowedStatus, route + ': continue normal authentication after verification');
    assert(!JSON.stringify(valid.data).includes(expectedSecret));
  }
  // Use HTTP directly: fetch controls the Host header itself on this Node version.
  function hostRequest(url, options) {
    return new Promise((resolve, reject) => {
      const request = require('node:http').request(url, options, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode,
          headers: { get: key => response.headers[key] }, json: async () => JSON.parse(body) }));
      });
      request.on('error', reject);
      request.end(options.body);
    });
  }
  // Both TaskWhack hosts must expose and verify their own widget pair.
  const taskitSecret = expectedSecret;
  expectedSecret = 'taskwhack-test-secret';
  db.prepare('UPDATE turnstile_settings SET secret_key = ?, enabled = 1 WHERE id = 2').run(expectedSecret);
  for (const host of ['taskwhack.com', 'www.taskwhack.com']) {
    const settingsResponse = await hostRequest(base + '/turnstile', { headers: { Host: host } });
    assert.equal(settingsResponse.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await settingsResponse.json(), { enabled: true, site_key: '0x4AAAAAAGcjuEvTtnGDl2RX' });
    async function login(result, expectedStatus) {
      validation = result;
      const response = await hostRequest(base + '/login', {
        method: 'POST', headers: { Host: host, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'unknown@example.test', password: 'test-password-123', turnstileToken: 'host-token' }),
      });
      assert.equal(response.status, expectedStatus, host + ': ' + JSON.stringify(result));
    }
    const testUrl = base.replace('/auth', '/admin') + '/turnstile/taskwhack/test';
    const headers = { ...adminHeaders, Host: host };
    assert.equal((await hostRequest(testUrl, { headers: { Host: host } })).status, 401);
    const preflight = await hostRequest(testUrl, { headers });
    assert.equal(preflight.status, 200);
    assert.deepEqual(await preflight.json(), { site_key: '0x4AAAAAAGcjuEvTtnGDl2RX', hostname: host, enabled: true });
    async function testWidget(result, status, body = { site_key: '0x4AAAAAAGcjuEvTtnGDl2RX', turnstileToken: 'admin-token' }) {
      validation = result;
      const response = await hostRequest(testUrl, { method: 'POST', headers, body: JSON.stringify(body) });
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify(data));
      assert(!JSON.stringify(data).includes(expectedSecret), 'Test never exposes the secret');
      return data;
    }
    const passed = await testWidget({ success: true, action: 'auth', hostname: host }, 200);
    assert.equal(passed.success, true);
    assert.match(passed.message, /Passed/);
    assert.match((await testWidget({ success: false, 'error-codes': ['invalid-input-secret'] }, 400)).error, /saved secret/);
    await testWidget({ success: true, action: 'wrong', hostname: host }, 400);
    await testWidget({ success: true, action: 'auth', hostname: 'wrong.test' }, 400);
    await testWidget({ success: false, 'error-codes': ['timeout-or-duplicate'] }, 400);
    networkFailure = true;
    assert.match((await testWidget({}, 400)).error, /unavailable/);
    networkFailure = false;
    const beforeInvalidTest = calls;
    await testWidget({}, 409, { site_key: 'changed', turnstileToken: 'admin-token' });
    await testWidget({}, 400, { site_key: '0x4AAAAAAGcjuEvTtnGDl2RX', turnstileToken: '' });
    assert.equal(calls, beforeInvalidTest);
    assert.equal((await hostRequest(testUrl.replace('/taskwhack/', '/taskit/'), { headers })).status, 400);
    assert.equal((await hostRequest(testUrl.replace('/taskwhack/', '/invalid/'), { headers })).status, 400);
    db.prepare('UPDATE turnstile_settings SET enabled = 0 WHERE id = 2').run();
    assert.equal((await testWidget({ success: true, action: 'auth', hostname: host }, 200)).enabled, false);
    db.prepare("UPDATE turnstile_settings SET secret_key = '' WHERE id = 2").run();
    assert.equal((await hostRequest(testUrl, { headers })).status, 400);
    db.prepare('UPDATE turnstile_settings SET secret_key = ?, enabled = 1 WHERE id = 2').run(expectedSecret);
    await login({ success: true, action: 'auth', hostname: host }, 401);
    await login({ success: true, action: 'auth', hostname: 'taskit.jahosi.co.uk' }, 400);
    await login({ success: true, action: 'wrong', hostname: host }, 400);
    await login({ success: true }, 400);
    await login({ success: false, 'error-codes': ['timeout-or-duplicate'] }, 400);
  }
  expectedSecret = taskitSecret;
  validation = { success: true, action: 'auth', hostname: '127.0.0.1' };
  db.prepare("UPDATE turnstile_settings SET secret_key = '' WHERE id = 1").run();
  const beforeIncomplete = calls;
  await register('token', 503);
  assert.equal(calls, beforeIncomplete, 'Missing saved secrets must fail closed');
  db.prepare('UPDATE turnstile_settings SET enabled = 0 WHERE id = 1').run();
  await register('', 201);
  assert.equal(calls, beforeIncomplete, 'Explicitly disabled CAPTCHA needs no verification');
  assert.equal(emails, 3);
  // Form loading never reveals the saved secret, and saving preserves a blank secret.
  const vm = require('node:vm');
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
  const nodes = Object.fromEntries(['adminTurnstileControls', 'adminTurnstileSiteKey', 'adminTurnstileSecretKey', 'adminTurnstileEnabled', 'adminTurnstileSecretStatus'].map(id => [id, { value: '', checked: false, disabled: false, textContent: '' }]));
  const context = vm.createContext({ document: { getElementById: id => nodes[id] }, toast() {}, api: async (method, route, body) => {
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/api${route}`, { method, headers: adminHeaders, body: body ? JSON.stringify(body) : undefined });
    const result = await response.json(); if (!response.ok) throw Error(result.error); return result;
  } });
  vm.runInContext(html.slice(html.indexOf('function turnstileAdminNode('), html.indexOf('async function loadVapidSettings()')), context);
  await context.loadTurnstileSettings();
  assert.equal(nodes.adminTurnstileSiteKey.value, 'saved-site-key');
  assert.equal(nodes.adminTurnstileSecretKey.value, '');
  assert.equal(nodes.adminTurnstileControls.disabled, false);
  nodes.adminTurnstileSecretKey.value = 'replacement-secret';
  nodes.adminTurnstileEnabled.checked = true;
  await context.handleTurnstileSave({ preventDefault() {} });
  assert.equal(nodes.adminTurnstileSecretKey.value, '');
  assert.equal(db.prepare('SELECT secret_key FROM turnstile_settings WHERE id = 1').get().secret_key, 'replacement-secret');
  await context.handleTurnstileSave({ preventDefault() {} });
  assert.equal(db.prepare('SELECT secret_key FROM turnstile_settings WHERE id = 1').get().secret_key, 'replacement-secret');
  context.api = async () => { throw Error('Settings outage'); };
  await context.loadTurnstileSettings();
  assert.equal(nodes.adminTurnstileControls.disabled, true, 'Failed loads cannot overwrite saved settings');
  assert.match(nodes.adminTurnstileSecretStatus.textContent, /Could not load/);
  console.log('Turnstile: saved keys, admin controls, registration, sign-in, OTP, email links and password recovery verification passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.fetch = originalFetch;
  if (server) server.close(); db.close();
});
