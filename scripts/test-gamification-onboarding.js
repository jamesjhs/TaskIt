const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'onboarding-test-only';
const db = require('../server/dist/db').default;
const loot = require('../server/dist/services/gamification');
const express = require('express');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  for (const id of ['new-user', 'other-user']) {
    db.prepare('INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, id, `${id}@example.test`, 'unused', Date.now());
  }
  const app = express();
  app.use(express.json());
  app.use('/gamification', require('../server/dist/routes/gamification').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/gamification`;
  const token = jwt.sign({ id: 'new-user', token_version: 0 }, process.env.JWT_SECRET);
  async function request(url, method = 'GET', body) {
    const response = await fetch(base + url, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  let profile = await request('/profile');
  assert.equal(profile.enabled, true);
  assert.equal(profile.noticeSeen, false);
  assert.ok(loot.awardEventXp('new-user', 'signup'));
  assert.ok((await request('/profile')).totalXp > 0);
  await request('/notice-seen', 'POST');
  assert.equal((await request('/profile')).noticeSeen, true);
  assert.equal(loot.getGamificationProfile('other-user').noticeSeen, false);
  await request('/opt-in', 'PATCH', { enabled: false });
  const xp = loot.getGamificationProfile('new-user').totalXp;
  assert.equal(loot.awardEventXp('new-user', 'create_task'), null);
  assert.equal(loot.getGamificationProfile('new-user').totalXp, xp);
  assert.equal(loot.getGamificationProfile('new-user').enabled, false);
  await request('/opt-in', 'PATCH', { enabled: true });
  assert.equal((await request('/profile')).noticeSeen, true);

  // Exercise the real browser note logic without a browser or live account.
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.ok(!html.includes('gamifOptInModal'));
  assert.ok(!html.includes('maybeShowGamifOptIn'));
  const start = html.indexOf('const gamificationNotesShown = new Set();');
  const end = html.indexOf('// ========== Cookie / Storage Notice', start);
  const messages = [];
  const savedPrompts = new Map();
  let acknowledgements = 0;
  const context = vm.createContext({
    _startupPromptsPaused: false, _onboardingQuietSession: false,
    localStorage: { getItem: key => savedPrompts.get(key) || null, setItem: (key, value) => savedPrompts.set(key, value) },
    currentUser: { id: 'new-user' },
    toast: (...args) => messages.push(args),
    api: async (method, url) => { assert.equal(url, '/gamification/notice-seen'); acknowledgements++; },
  });
  vm.runInContext(html.slice(start, end), context);
  const show = source => vm.runInContext(`showGamificationRewardNote(${source});`, context);
  show('{ enabled: true, totalXp: 0, noticeSeen: false }');
  assert.equal(messages.length, 0, 'No note before the first reward');
  show('{ enabled: true, totalXp: 10, noticeSeen: false }');
  show('{ enabled: true, totalXp: 20, noticeSeen: false }');
  assert.equal(messages.length, 1, 'Concurrent refreshes show only one note');
  assert.match(messages[0][0], /disable it any time from the Profile menu/);
  assert.equal(acknowledgements, 1);
  context.currentUser = { id: 'other-user' };
  show('{ enabled: true, totalXp: 0, noticeSeen: false }, true');
  assert.equal(messages.length, 2, 'A first drop also triggers the note, independently per account');
  context.currentUser = { id: 'seen-on-another-device' };
  show('{ enabled: true, totalXp: 10, noticeSeen: true }');
  context.currentUser = { id: 'disabled-user' };
  show('{ enabled: false, totalXp: 10, noticeSeen: false }');
  assert.equal(messages.length, 2);

  const reloaded = vm.createContext({
    _startupPromptsPaused: false, _onboardingQuietSession: false,
    currentUser: { id: 'new-user' }, localStorage: context.localStorage,
    toast: (...args) => messages.push(args), api: async () => {},
  });
  vm.runInContext(html.slice(start, end), reloaded);
  vm.runInContext('showGamificationRewardNote({ enabled: true, totalXp: 10, noticeSeen: false });', reloaded);
  assert.equal(messages.length, 2, 'The first-reward note must not repeat after reload, even before server acknowledgement');

  // Upgrade an old database and verify a later opt-out survives another startup.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskit-gamification-'));
  const file = path.join(dir, 'legacy.db');
  try {
    const Database = require('better-sqlite3-multiple-ciphers');
    const legacy = new Database(file);
    legacy.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
      gamification_enabled INTEGER NOT NULL DEFAULT 0);
      INSERT INTO users VALUES ('legacy', 'legacy', 'legacy@example.test', 'unused', 0, 0);`);
    legacy.close();
    for (const expected of [1, 0]) {
      const code = `const assert = require('node:assert/strict');
        const db = require('./server/dist/db').default;
        assert.equal(db.prepare("SELECT onboarding_completed FROM users WHERE id = 'legacy'").get().onboarding_completed, 1);
        assert.equal(db.prepare("SELECT gamification_enabled FROM users WHERE id = 'legacy'").get().gamification_enabled, ${expected});
        db.prepare("UPDATE users SET gamification_enabled = 0 WHERE id = 'legacy'").run(); db.close();`;
      const child = spawnSync(process.execPath, ['-e', code], {
        cwd: path.join(__dirname, '..'), env: { ...process.env, DB_PATH: file }, encoding: 'utf8',
      });
      assert.equal(child.status, 0, child.stderr || child.stdout);
    }
  } finally {
    for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
    fs.rmdirSync(dir);
  }
  console.log('Gamification defaults, migration, opt-out, and first-reward note checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
