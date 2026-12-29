const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { version } = require('../server/package.json');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'brand-profiles-test-only';
process.env.BASE_URL = 'https://taskit.jahosi.co.uk';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';

const express = require('express');
const nodemailer = require('nodemailer');
const webpush = require('web-push');
const db = require('../server/dist/db').default;
const scheduler = require('../server/dist/services/scheduler');
const originalStart = scheduler.startScheduler;
const originalListen = express.application.listen;
// Exercise the real middleware stack with an isolated DB, without starting cron
// or the application's normal listening socket.
scheduler.startScheduler = () => {};
express.application.listen = () => ({});
const app = require('../server/dist/index').default;
express.application.listen = originalListen;
app.listen = originalListen;
scheduler.startScheduler = originalStart;
const emails = [], pushes = [];
nodemailer.createTransport = () => ({ sendMail: async message => { emails.push(message); return {}; } });
webpush.sendNotification = async (subscription, payload) => { pushes.push({ subscription, payload: JSON.parse(payload) }); };
db.prepare("UPDATE smtp_settings SET enabled = 1, host = 'smtp.example.test', from_addr = 'TaskIt! <sender@example.test>' WHERE id = 1").run();
let server;

function request(host, pathname, body, token, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', path: pathname,
      method: body === undefined ? 'GET' : 'POST', headers: {
        Host: host, ...extraHeaders,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers,
        buffer: Buffer.concat(chunks), text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function main() {
  db.prepare('INSERT INTO users (id, username, email, password_hash, created_at, email_verified) VALUES (?, ?, ?, ?, ?, 1)').run('asset-reader', 'asset-reader', 'reader@example.test', 'unused', Date.now());
  const assetToken = require('jsonwebtoken').sign({ id: 'asset-reader', token_version: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  for (const host of ['taskwhack.com', 'www.taskwhack.com', 'TASKWHACK.COM:443']) {
    for (const pathname of ['/', '/index.html', '/?utm_source=example']) {
      const page = await request(host, pathname);
      assert.equal(page.status, 200);
      assert.equal(page.text, fs.readFileSync(path.join(__dirname, '../public/taskwhack-homepage.html'), 'utf8'), 'Serve the static homepage verbatim');
      assert(page.text.includes('Get things done.<br /><span>Level up together.'));
      assert(page.text.includes('href="/app?auth=register"'));
      assert(page.text.includes('href="https://www.taskwhack.com/"'));
      assert(!page.text.includes('__BRAND_'));
      assert(!page.text.includes('id="authPage"'));
      for (const [, script] of page.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(script);
    }
    for (const pathname of ['/app', '/app?auth=register', '/app/tasks', '/?token=legacy', '/?friend=legacy', '/?referral=legacy']) {
      const page = await request(host, pathname);
      assert.equal(page.status, 200);
      assert(page.text.includes('<h1>TaskWhack!</h1>'));
      assert(!page.text.includes('id="features"'));
      assert(!page.text.includes('id="lp-title"'));
      assert(!page.text.includes('<h1>TaskIt!</h1>'));
      assert(!page.text.includes('__BRAND_'));
      assert(page.text.includes('<a href="/">Back to homepage</a>'));
      // Every executable inline script must still parse after template rendering.
      for (const [, attributes, script] of page.text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (attributes.includes('application/ld+json')) JSON.parse(script);
        else if (!attributes.includes('src=')) new vm.Script(script);
      }
    }
    for (const pathname of ['/user-guide.html', '/privacy-policy.html', '/games/arcade-game-guide.html',
      '/arcade-game-guide.html', '/games/labyrinth/labyrinth.html', '/labyrinth/labyrinth.html',
      '/games/js/game-labyrinth.js', '/llms.txt', '/sitemap.xml', '/robots.txt', '/sw.js']) {
      const page = await request(host, pathname, undefined, assetToken);
      assert.equal(page.status, 200, pathname);
      assert(!page.text.includes('__BRAND_'), pathname);
      assert(!page.text.includes('TaskIt!'), pathname);
    }
    const manifest = JSON.parse((await request(host, '/manifest.json')).text);
    assert.equal(manifest.short_name, 'TaskWhack!');
    assert.equal(manifest.start_url, '/app');
    assert.equal(manifest.scope, '/');
  }
  const legacy = await request('taskit.jahosi.co.uk', '/');
  assert(legacy.text.includes('id="accessForm"'));
  assert(!legacy.text.includes('function loadAdminPage'));
  assert(legacy.text.includes('<h1>TaskIt!</h1>'));
  assert(!legacy.text.includes('id="features"'));
  assert(!legacy.text.includes('FAQPage'));
  // Public branding assets remain available before sign-in; application assets
  // require the same verified session on every supported hostname.
  // Do not mistake a CSS/markup mismatch for a reason to relax CSP or nosniff.
  for (const host of ['taskit.jahosi.co.uk', 'taskwhack.com', 'www.taskwhack.com']) {
    for (const [route, type, isPublic] of [
      [`/app.css?v=${version}`, 'text/css', false], [`/games/css/arcade.css?v=${version}`, 'text/css', false],
      [`/RKlogo.png?v=${version}`, 'image/png', true], [`/favicon.png?v=${version}`, 'image/png', true],
      ['/js/qrcode.js', 'application/javascript', false],
    ]) {
      const anonymous = await request(host, route);
      assert.equal(anonymous.status, isPublic ? 200 : 401, host + route + ' before sign-in');
      const asset = isPublic ? anonymous : await request(host, route, undefined, assetToken);
      assert.equal(asset.status, 200, host + route);
      const mime = asset.headers['content-type'].split(';')[0];
      assert(mime === type || (type === 'application/javascript' && mime === 'text/javascript'), host + route + ': ' + mime);
      assert.equal(asset.headers['x-content-type-options'], 'nosniff');
      assert(asset.headers['content-security-policy'].includes("style-src 'self'"));
      assert(!asset.text.includes('<!DOCTYPE html>'), host + route);
    }
  }
  assert.equal(JSON.parse((await request('taskit.jahosi.co.uk', '/manifest.json')).text).short_name, 'TaskIt!');
  assert.notDeepEqual((await request('taskwhack.com', '/og-image.png')).buffer,
    (await request('taskit.jahosi.co.uk', '/og-image.png')).buffer);

  db.prepare('UPDATE turnstile_settings SET enabled = 0').run();
  for (const host of ['taskwhack.com', 'www.taskwhack.com', 'taskit.jahosi.co.uk', 'attacker.example']) {
    const response = await request(host, '/api/auth/register', {
      username: host.replace(/\W/g, ''), email: host + '@example.test', password: 'brand-password-123',
    }, null, { 'X-Forwarded-Host': 'attacker.example', Origin: 'https://attacker.example' });
    assert.equal(response.status, 201, response.text);
    const email = emails.at(-1);
    const whack = host.endsWith('taskwhack.com');
    const brand = whack ? 'TaskWhack!' : 'TaskIt!';
    const origin = whack ? 'https://' + host : 'https://taskit.jahosi.co.uk';
    assert.equal(email.subject, `Verify your ${brand} account`);
    assert.equal(email.from, `${brand} <sender@example.test>`);
    assert(email.text.includes(origin + '?token='));
    assert(!email.text.includes('https://attacker.example'));
    assert(!response.text.includes('secret_key'));
  }
  // One shared identity works on either brand; each subscription retains its origin.
  const user = db.prepare("SELECT id FROM users WHERE username = 'taskwhackcom'").get();
  db.prepare('UPDATE users SET email_verified = 1, two_factor_enabled = 0 WHERE id = ?').run(user.id);
  for (const host of ['taskwhack.com', 'www.taskwhack.com', 'taskit.jahosi.co.uk']) {
    const login = await request(host, '/api/auth/login', { email: 'taskwhack.com@example.test', password: 'brand-password-123' });
    assert.equal(login.status, 200, login.text);
    assert.equal(JSON.parse(login.text).user.id, user.id);
    const token = JSON.parse(login.text).token;
    const subscribed = await request(host, '/api/push/subscribe', {
      endpoint: 'https://push.example.test/' + host, keys: { p256dh: 'abc', auth: 'def' },
    }, token);
    assert.equal(subscribed.status, 201, subscribed.text);
    assert.equal(db.prepare('SELECT brand_origin FROM push_subscriptions WHERE endpoint = ?')
      .get('https://push.example.test/' + host).brand_origin, 'https://' + host);
    const storedUser = db.prepare('SELECT brand_origin FROM users WHERE id = ?').get(user.id);
    assert.equal(storedUser.brand_origin, 'https://' + host);
  }
  db.prepare("UPDATE vapid_settings SET public_key = 'test', private_key = 'test' WHERE id = 1").run();
  await scheduler.sendPushNotificationsForUser(user.id, 'test-task', 'A test task', '1 day');
  assert.equal(pushes.length, 3);
  for (const { subscription, payload } of pushes) {
    const host = subscription.endpoint.split('/').at(-1);
    assert.equal(payload.title, (host.endsWith('taskwhack.com') ? 'TaskWhack!' : 'TaskIt!') + ' Reminder');
    assert.equal(payload.url, 'https://' + host + '/?task=test-task');
  }
  const icsToken = 'a'.repeat(64);
  db.prepare('UPDATE users SET ics_token = ? WHERE id = ?').run(icsToken, user.id);
  for (const host of ['taskwhack.com', 'www.taskwhack.com', 'taskit.jahosi.co.uk']) {
    const calendar = await request(host, '/calendar/' + icsToken + '/tasks.ics');
    const id = host.endsWith('taskwhack.com') ? 'taskwhack' : 'taskit';
    const name = id === 'taskwhack' ? 'TaskWhack!' : 'TaskIt!';
    assert.equal(calendar.status, 200);
    assert(calendar.text.includes(`X-WR-CALNAME:${name}`));
    assert(calendar.headers['content-disposition'].includes(id + '-tasks.ics'));
  }
  // Public CAPTCHA settings select the site profile and never expose a secret.
  db.prepare("UPDATE turnstile_settings SET enabled = 1, site_key = 'shared-site', secret_key = 'private-secret' WHERE id = 1").run();
  db.prepare("UPDATE turnstile_settings SET enabled = 1, site_key = 'whack-site', secret_key = 'whack-secret' WHERE id = 2").run();
  for (const host of ['taskwhack.com', 'www.taskwhack.com', 'taskit.jahosi.co.uk']) {
    assert.deepEqual(JSON.parse((await request(host, '/api/auth/turnstile')).text), { enabled: true, site_key: host.endsWith('taskwhack.com') ? 'whack-site' : 'shared-site' });
  }
  console.log('Brand profiles: aliases, templates, scripts, placeholder, metadata, shared accounts, safe emailed URLs, per-origin push and site-specific CAPTCHA passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  server?.close(); db.close();
});
