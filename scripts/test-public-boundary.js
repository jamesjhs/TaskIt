const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const vm = require('node:vm');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'public-boundary-test-only';
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../server/dist/db').default;
const scheduler = require('../server/dist/services/scheduler');
const listen = express.application.listen;
scheduler.startScheduler = () => {};
express.application.listen = () => ({});
const app = require('../server/dist/index').default;
express.application.listen = listen;
let server;

function request(host, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path, method,
      headers: { Host: host, ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject); req.end();
  });
}

async function main() {
  db.prepare('INSERT INTO users (id, username, email, password_hash, created_at, email_verified) VALUES (?, ?, ?, ?, ?, 1)')
    .run('reader', 'reader', 'reader@example.test', 'unused', Date.now());
  const token = jwt.sign({ id: 'reader', token_version: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  server = listen.call(app, 0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const assets = ['/app.css', '/js/qrcode.js', '/js/version.js',
    '/games/js/arcade-wrapper.js', '/js/game-labyrinth.js', '/games/js/game-labyrinth.js',
    '/labyrinth/labyrinth.html', '/games/labyrinth/labyrinth.html', '/games/arcade-game-guide.html',
    '/arcade-game-guide.html', '/collectables/unknown.png', '/unknown.js'];
  for (const host of ['taskit.jahosi.co.uk', 'taskwhack.com']) {
    for (const path of ['/', '/index.html', '/app', '/app/tasks', '/?auth=login', '/?token=invalid', '/?resetToken=invalid', '/?invite=example', '/?referral=one-two-three']) {
      const page = await request(host, path);
      assert.equal(page.status, 200, path);
      for (const marker of ['function loadAdminPage', 'id="appPage"', '/js/qrcode.js', 'arcade-wrapper.js']) assert(!page.text.includes(marker), path + ': ' + marker);
    }
    for (const path of assets) {
      const denied = await request(host, path);
      assert.equal(denied.status, 401, path);
      assert.match(denied.headers['cache-control'], /no-store/);
    }
    for (const path of ['/js/auth.js', '/auth.css', '/tailwind.css', '/favicon.png', '/privacy-policy.html', '/terms-of-use.html', '/legal.css', '/user-guide.html', '/manifest.json', '/sw.js']) {
      assert.equal((await request(host, path)).status, 200, path);
    }
    for (const path of ['/privacy-policy.html', '/terms-of-use.html']) {
      const policy = await request(host, path);
      assert.match(policy.headers['content-type'], /text\/html/);
      assert(!policy.text.includes('__BRAND_'), 'Legal pages render branding for anonymous readers');
      assert(policy.text.includes(host.endsWith('taskwhack.com') ? 'TaskWhack!' : 'TaskIt!'));
      assert(policy.text.includes('href="/legal.css"'));
      assert(policy.text.includes('href="/terms-of-use.html"'));
    }
    assert.equal((await request(host, '/app.css', {}, 'HEAD')).status, 401);
    assert.equal((await request(host, '/api/auth/asset-session', {}, 'POST')).status, 401);
    const session = await request(host, '/api/auth/asset-session', { Authorization: 'Bearer ' + token }, 'POST');
    assert.equal(session.status, 204);
    const setCookie = session.headers['set-cookie'][0];
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert(!setCookie.includes('Domain='));
    const Cookie = setCookie.split(';')[0];
    const appPage = await request(host, '/app', { Cookie });
    assert(appPage.text.includes('id="appPage"'));
    assert(!appPage.text.includes('function loadAdminPage'));
    assert(!appPage.text.includes('id="adminTurnstileForm"'));
    assert(!appPage.text.includes('id="adminAlexaForm"'));
    assert(!appPage.text.includes('function generateAlexaSecret'), 'Alexa settings and secret generation remain admin-only');
    assert(appPage.text.includes('function setArcadeGameIcon'), 'Shared game UI remains available to ordinary accounts');
    for (const [, attrs, script] of appPage.text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (!attrs.includes('src=') && !attrs.includes('application/ld+json')) new vm.Script(script);
    }
    assert(!(await request(host, '/INDEX.HTML', { Cookie })).text.includes('function loadAdminPage'));
    for (const path of ['/%69ndex.html', '/index.html.', '/index.html::$DATA']) {
      assert.equal((await request(host, path, { Cookie })).status, 404, path);
    }
    db.prepare("UPDATE users SET role = 'admin' WHERE id = 'reader'").run();
    assert((await request(host, '/app', { Cookie })).text.includes('function loadAdminPage'));
    db.prepare("UPDATE users SET role = 'user' WHERE id = 'reader'").run();
    assert(!(await request(host, '/app', { Cookie })).text.includes('function loadAdminPage'), 'Role demotion applies without a new JWT');
    assert.equal(appPage.headers['cache-control'], 'private, no-store');
    assert.match(appPage.headers.vary, /Cookie/);
    for (const path of assets.filter(path => !['/collectables/unknown.png', '/unknown.js'].includes(path))) {
      const response = await request(host, path, { Cookie });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers['cache-control'], 'private, no-store', path);
    }
    // The asset cookie must not authorize API reads or mutations.
    assert.equal((await request(host, '/api/tasks', { Cookie })).status, 401);
    assert.equal((await request(host, '/api/admin/stats', { Authorization: 'Bearer ' + token })).status, 403);
    for (const bad of ['bogus', jwt.sign({ id: 'reader', token_version: 0 }, process.env.JWT_SECRET, { expiresIn: -1 }),
      jwt.sign({ id: 'deleted', token_version: 0 }, process.env.JWT_SECRET)]) {
      assert.equal((await request(host, '/app.css', { Cookie: 'taskit_assets=' + bad })).status, 401);
      assert((await request(host, '/app', { Cookie: 'taskit_assets=' + bad })).text.includes('id="accessForm"'));
    }
    for (const [column, value, restore] of [['locked_until', Date.now() + 60000, null], ['token_version', 1, 0], ['email_verified', 0, 1]]) {
      db.prepare(`UPDATE users SET ${column} = ? WHERE id = 'reader'`).run(value);
      assert.equal((await request(host, '/app.css', { Cookie })).status, 401, column);
      db.prepare(`UPDATE users SET ${column} = ? WHERE id = 'reader'`).run(restore);
    }
    const logout = await request(host, '/api/auth/asset-session', { Cookie }, 'DELETE');
    assert.equal(logout.status, 204); assert.match(logout.headers['set-cookie'][0], /Expires=Thu, 01 Jan 1970/);
  }
  // Run the actual SW lifecycle against an old cache. It must purge it and
  // return a server denial, never the previously cached protected response.
  const handlers = {}, deleted = [];
  const context = vm.createContext({ URL, Response,
    caches: { keys: async () => ['taskit-old'], delete: async key => { deleted.push(key); } },
    fetch: async () => new Response('Denied', { status: 401 }),
    self: { addEventListener: (name, handler) => { handlers[name] = handler; }, location: { origin: 'https://example.test' }, clients: { claim: async () => {} } },
  });
  vm.runInContext(fs.readFileSync('public/sw.js', 'utf8'), context);
  let pending;
  handlers.activate({ waitUntil: promise => { pending = promise; } }); await pending;
  assert.deepEqual(deleted, ['taskit-old']);
  handlers.fetch({ request: new Request('https://example.test/app'), respondWith: promise => { pending = promise; } });
  assert.equal((await pending).status, 401);
  console.log('Public boundaries, asset cookies, revoked accounts, API isolation and service-worker purge passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
