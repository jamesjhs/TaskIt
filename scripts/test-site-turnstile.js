const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'site-turnstile-tests-only';
process.env.BASE_URL = 'https://taskit.jahosi.co.uk';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';
process.env.TASKWHACK_TURNSTILE_SITE_KEY = '';
process.env.TASKWHACK_TURNSTILE_SECRET_KEY = '';
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../server/dist/db').default;
require('../server/dist/services/mail').sendMagicLink = async () => {};
const originalFetch = global.fetch;
let server;
let verification = { success: true, action: 'signup', hostname: 'taskwhack.com' };
const calls = [];
global.fetch = async (url, options) => {
  assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  calls.push(Object.fromEntries(new URLSearchParams(options.body)));
  return { ok: true, json: async () => verification };
};

function request(host, route, body, token, method, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route,
      method: method || (body ? 'POST' : 'GET'), headers: { Host: host,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders } }, res => {
      let text = ''; res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text, data: JSON.parse(text), headers: res.headers }));
    });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function main() {
  const app = express(); app.use(express.json());
  app.use('/api/auth', require('../server/dist/routes/auth').default);
  app.use('/api/admin', require('../server/dist/routes/admin').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  db.prepare('INSERT INTO users (id, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('site-admin', 'site-admin', 'site-admin@example.test', 'unused', 'admin', Date.now());
  const token = jwt.sign({ id: 'site-admin', token_version: 0 }, process.env.JWT_SECRET);
  const seeded = db.prepare('SELECT * FROM turnstile_settings ORDER BY id').all();
  assert.equal(seeded[0].site_key, '0x4AAAAAADHG9MF8L5deVmZ2');
  assert.equal(seeded[1].site_key, '0x4AAAAAAGcjuEvTtnGDl2RX');
  assert.equal(seeded[1].enabled, 1);
  assert.equal(seeded[1].secret_key, '');
  let sequence = 0;
  async function register(host, expected, captcha = 'test-token', headers = {}) {
    const username = 'site-captcha-' + ++sequence;
    const response = await request(host, '/api/auth/register', { username, email: username + '@example.test', password: 'valid-password-123', turnstileToken: captcha }, null, null, headers);
    assert.equal(response.status, expected, response.text);
    assert.equal(!!db.prepare('SELECT id FROM users WHERE username = ?').get(username), expected === 201);
    return response;
  }
  await register('taskwhack.com', 503);
  assert.equal(calls.length, 0, 'Do not call Cloudflare using another site secret');
  for (const site of ['taskit', 'taskwhack']) {
    const route = '/api/admin/turnstile/' + site;
    assert.equal((await request('taskit.jahosi.co.uk', route)).status, 401);
    const siteKey = site === 'taskit' ? seeded[0].site_key : seeded[1].site_key;
    const response = await request('taskit.jahosi.co.uk', route, { site_key: siteKey, secret_key: site + '-private', enabled: true }, token, 'PUT');
    assert.equal(response.status, 200, response.text);
    const saved = await request('taskit.jahosi.co.uk', route, undefined, token);
    assert.equal(saved.data.secret_key_configured, true);
    assert(!saved.text.includes(site + '-private'));
    assert(!('secret_key' in saved.data));
    assert.equal((await request('taskit.jahosi.co.uk', route, { site_key: siteKey, secret_key: '', enabled: true }, token, 'PUT')).status, 200);
  }
  assert.equal((await request('taskwhack.com', '/api/admin/turnstile/unknown', undefined, token)).status, 400);
  assert.equal((await request('taskit.jahosi.co.uk', '/api/admin/turnstile/taskwhack', { site_key: 'different-widget', secret_key: '', enabled: true }, token, 'PUT')).status, 400);
  for (const host of ['taskit.jahosi.co.uk', 'taskwhack.com', 'www.taskwhack.com']) {
    const settings = await request(host, '/api/auth/turnstile');
    assert.equal(settings.data.site_key, host.endsWith('taskwhack.com') ? seeded[1].site_key : seeded[0].site_key);
    assert.equal(settings.headers['cache-control'], 'no-store');
    verification = { success: true, action: 'signup', hostname: host };
    await register(host, 201);
    assert.equal(calls.at(-1).secret, host.endsWith('taskwhack.com') ? 'taskwhack-private' : 'taskit-private');
    assert(calls.at(-1).remoteip);
  }
  verification = { success: true, action: 'signup', hostname: 'taskit.jahosi.co.uk' };
  await register('taskwhack.com', 400);
  verification = { success: true, action: 'signup', hostname: 'taskwhack.com' };
  await register('www.taskwhack.com', 400, 'test-token', { 'X-Forwarded-Host': 'taskwhack.com' });
  verification = { success: true, action: 'login', hostname: 'taskwhack.com' };
  await register('taskwhack.com', 400);
  verification = { success: true, hostname: 'taskwhack.com' };
  await register('taskwhack.com', 400);
  verification = { success: true, action: 'signup' };
  await register('taskwhack.com', 400);
  const beforeInvalidHost = calls.length;
  await register('attacker.example', 400);
  assert.equal(calls.length, beforeInvalidHost);
  verification = { success: false, 'error-codes': ['timeout-or-duplicate'] };
  await register('taskwhack.com', 400, 'replayed-token');
  const helper = require('../server/dist/turnstile-profiles');
  process.env.NODE_ENV = 'production';
  assert.equal(helper.expectedTurnstileHostname({ get: () => 'localhost:3000' }), null);
  assert.equal(helper.expectedTurnstileHostname({ get: () => '127.0.0.1:3000' }), null);
  process.env.NODE_ENV = 'test';

  // Exercise both original source forms; saving one must leave the other alone.
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const nodes = {};
  for (const suffix of ['', 'Taskwhack']) for (const field of ['Controls', 'SiteKey', 'SecretKey', 'Enabled', 'SecretStatus']) {
    nodes['adminTurnstile' + field + suffix] = { value: '', checked: false, disabled: false, textContent: '' };
  }
  const context = vm.createContext({ document: { getElementById: id => nodes[id] }, toast() {}, api: async (method, route, body) => {
    const response = await request('taskit.jahosi.co.uk', '/api' + route, body, token, method);
    if (response.status !== 200) throw Error(response.data.error); return response.data;
  } });
  vm.runInContext(html.slice(html.indexOf('function turnstileAdminNode('), html.indexOf('async function loadVapidSettings()')), context);
  await context.loadTurnstileSettings(); await context.loadTurnstileSettings('taskwhack');
  assert.equal(nodes.adminTurnstileSiteKey.value, seeded[0].site_key);
  assert.equal(nodes.adminTurnstileSiteKeyTaskwhack.value, seeded[1].site_key);
  nodes.adminTurnstileSecretKeyTaskwhack.value = 'new-whack-private';
  await context.handleTurnstileSave({ preventDefault() {} }, 'taskwhack');
  assert.equal(nodes.adminTurnstileSecretKeyTaskwhack.value, '');
  assert.equal(db.prepare('SELECT secret_key FROM turnstile_settings WHERE id = 1').get().secret_key, 'taskit-private');
  assert.equal(db.prepare('SELECT secret_key FROM turnstile_settings WHERE id = 2').get().secret_key, 'new-whack-private');

  // Reopen an actual pre-change singleton database, preserving all saved values.
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'turnstile-migration-'));
  try {
    const filename = path.join(temporary, 'legacy.db');
    const Database = require('better-sqlite3-multiple-ciphers');
    const legacy = new Database(filename);
    legacy.exec("CREATE TABLE turnstile_settings (id INTEGER PRIMARY KEY CHECK (id = 1), site_key TEXT NOT NULL DEFAULT '', secret_key TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)");
    legacy.prepare('INSERT INTO turnstile_settings VALUES (1, ?, ?, 1, 1234)').run('legacy-site', 'legacy-secret'); legacy.close();
    const source = `const assert=require('node:assert/strict');const db=require('./server/dist/db').default;
      assert.deepEqual(db.prepare('SELECT * FROM turnstile_settings WHERE id=1').get(),{id:1,site_key:'legacy-site',secret_key:'legacy-secret',enabled:1,updated_at:1234});
      assert.equal(db.prepare('SELECT site_key FROM turnstile_settings WHERE id=2').get().site_key,'0x4AAAAAAGcjuEvTtnGDl2RX');db.close();`;
    for (let round = 0; round < 2; round++) {
      const child = spawnSync(process.execPath, ['-e', source], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, DB_PATH: filename }, encoding: 'utf8' });
      assert.equal(child.status, 0, child.stderr);
    }
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  console.log('Site Turnstile: supplied keys, independent admin forms, saved-secret isolation, hostname/action rejection, fail-closed setup, replay failure, and legacy migration/restart passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  global.fetch = originalFetch; server?.close(); db.close();
});
