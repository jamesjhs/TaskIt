const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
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

  // The retired first-reward popup must not return.
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.ok(!html.includes('gamifOptInModal'));
  assert.ok(!html.includes('maybeShowGamifOptIn'));
  assert.ok(!html.includes('showGamificationRewardNote'));
  assert.ok(!html.includes('Gamification is enabled. You can disable it any time from the Profile menu.'));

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
  console.log('Gamification defaults, migration, opt-out, and retired-popup checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
