const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'referrals-test-only';
const db = require('../server/dist/db').default;
const referrals = require('../server/dist/services/referrals');
const { checkAndGrantAchievements } = require('../server/dist/services/gamification');
require('../server/dist/services/mail').sendMagicLink = async () => {};
const express = require('express');
const jwt = require('jsonwebtoken');
let server;

async function main() {
  db.prepare('UPDATE smtp_settings SET enabled = 0').run();
  db.prepare('UPDATE turnstile_settings SET enabled = 0').run();
  const addUser = (id, verified = 1) => db.prepare('INSERT INTO users (id, username, email, password_hash, created_at, email_verified) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, id, `${id}@example.test`, 'unused', Date.now(), verified);
  addUser('inviter'); addUser('other');
  const code = referrals.getReferralCode('inviter');
  assert.match(code, /^[a-z]{2,8}-[a-z]{2,8}-[a-z]{2,8}$/);
  assert.equal(new Set(code.split('-')).size, 3);
  assert.equal(referrals.getReferralCode('inviter'), code);
  const otherCode = referrals.getReferralCode('other');
  assert.notEqual(code, otherCode);
  // Force an allocation collision and verify retry against the unique index.
  addUser('collision'); addUser('reserved');
  db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run('acorn-amber-apple', 'reserved');
  const crypto = require('node:crypto');
  const randomInt = crypto.randomInt;
  const picks = [0, 1, 2, 3, 4, 5];
  try {
    crypto.randomInt = () => picks.shift();
    assert.equal(referrals.getReferralCode('collision'), 'aqua-arch-ash');
  } finally { crypto.randomInt = randomInt; }

  const app = express(); app.use(express.json());
  app.use('/auth', require('../server/dist/routes/auth').default);
  app.use('/users', require('../server/dist/routes/users').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = jwt.sign({ id: 'inviter', token_version: 0 }, process.env.JWT_SECRET);
  async function request(path, method = 'GET', body, status = 200, token) {
    const response = await fetch(base + path, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = ? AND credited_at IS NOT NULL').get('inviter').n;
  const earned = () => db.prepare("SELECT achievement_id FROM user_achievements WHERE user_id = ? AND achievement_id LIKE 'referral_%' ORDER BY achievement_id").all('inviter').map(row => row.achievement_id);
  await request('/users/me/referral', 'GET', undefined, 401);
  assert.deepEqual(await request('/users/me/referral', 'GET', undefined, 200, auth), { code, verifiedSignups: 0 });
  for (let n = 1; n <= 10; n++) {
    const username = `invitee${n}`;
    await request('/auth/register', 'POST', { username, email: `${username}@example.test`, password: 'password-test-123', referral: code }, 201);
    const { id } = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    assert.equal(count(), n - 1, 'Registration alone earns no credit');
    referrals.creditVerifiedReferral(id);
    assert.equal(count(), n - 1, 'Unverified accounts cannot earn credit');
    referrals.recordReferral(id, otherCode);
    const { token } = db.prepare("SELECT token FROM magic_tokens WHERE user_id = ? AND purpose = 'verify'").get(id);
    await request(`/auth/magic-link/verify?token=${token}`);
    await request(`/auth/magic-link/verify?token=${token}`, 'GET', undefined, 400);
    referrals.creditVerifiedReferral(id);
    assert.equal(count(), n, 'Verification is credited once to the original inviter');
    assert.equal(earned().length, n >= 10 ? 3 : n >= 5 ? 2 : 1);
    if (n === 1) await request('/auth/register', 'POST', { username, email: `${username}@example.test`, password: 'password-test-123', referral: code }, 409);
  }
  assert.equal((await request('/users/me/referral', 'GET', undefined, 200, auth)).verifiedSignups, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = ?').get('other').n, 0);
  addUser('unverified', 0);
  for (const invalid of [null, {}, 'unknown-code-words', "x' OR 1=1--", code.toUpperCase()]) referrals.recordReferral('unverified', invalid);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = ?').get('unverified').n, 0);
  referrals.recordReferral('inviter', code);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = ?').get('inviter').n, 0);
  // Opting out preserves referral progress, with achievements granted on opt-in.
  db.prepare('UPDATE users SET gamification_enabled = 0 WHERE id = ?').run('other');
  referrals.recordReferral('unverified', otherCode);
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run('unverified');
  referrals.creditVerifiedReferral('unverified');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_achievements WHERE user_id = ?').get('other').n, 0);
  db.prepare('UPDATE users SET gamification_enabled = 1 WHERE id = ?').run('other');
  assert.ok(checkAndGrantAchievements('other').includes('referral_1'));

  // A deleted inviter's old links never prevent signup or create referral credit.
  addUser('retiring');
  const retiredCode = referrals.getReferralCode('retiring');
  db.prepare('DELETE FROM users WHERE id = ?').run('retiring');
  await request('/auth/register', 'POST', {
    username: 'orphan-invite', email: 'orphan@example.test', password: 'password-test-123', referral: retiredCode,
  }, 201);
  const orphan = db.prepare('SELECT id FROM users WHERE username = ?').get('orphan-invite');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = ?').get(orphan.id).n, 0);
  const orphanToken = db.prepare("SELECT token FROM magic_tokens WHERE user_id = ? AND purpose = 'verify'").get(orphan.id).token;
  await request(`/auth/magic-link/verify?token=${orphanToken}`);
  // Reallocation is allowed: future signups credit the current owner, not old ones.
  addUser('replacement');
  db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(retiredCode, 'replacement');
  await request('/auth/register', 'POST', {
    username: 'reshared-invite', email: 'reshared@example.test', password: 'password-test-123', referral: retiredCode,
  }, 201);
  const reshared = db.prepare('SELECT id FROM users WHERE username = ?').get('reshared-invite');
  const resharedToken = db.prepare("SELECT token FROM magic_tokens WHERE user_id = ? AND purpose = 'verify'").get(reshared.id).token;
  await request(`/auth/magic-link/verify?token=${resharedToken}`);
  assert.equal(db.prepare('SELECT referrer_id FROM referrals WHERE invitee_id = ? AND credited_at IS NOT NULL').get(reshared.id).referrer_id, 'replacement');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = ?').get(orphan.id).n, 0);

  const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
  const stored = new Map();
  const browser = vm.createContext({ URLSearchParams, Date,
    window: { location: { search: `?referral=${code}` } },
    localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) } });
  vm.runInContext(html.slice(html.indexOf('function getPendingReferral()'), html.indexOf('// ========== State ==========')), browser);
  browser.window.location.search = '';
  assert.equal(browser.getPendingReferral(), code, 'Attribution survives reload without query string');
  stored.set('taskitPendingReferral', JSON.stringify({ code, expires: 0 }));
  assert.equal(browser.getPendingReferral(), code, 'Legacy attribution remains valid regardless of its old expiry');
  stored.set('taskitPendingReferral', JSON.stringify({ code }));
  assert.equal(browser.getPendingReferral(), code, 'Saved attribution needs no expiry');
  stored.delete('taskitPendingReferral');
  browser.window.location.search = '?referral=invalid';
  assert.equal(browser.getPendingReferral(), undefined);
  browser.window.location.search = `?referral=${code}`;
  browser.localStorage.setItem = () => { throw Error('Storage blocked'); };
  assert.equal(browser.getPendingReferral(), code, 'Current URL works with storage blocked');
  let shared;
  const button = { dataset: { referral: code, owner: 'inviter' }, classList: { remove() {} }, addEventListener() {} };
  const sharing = vm.createContext({ encodeURIComponent, currentUser: { id: 'inviter' },
    window: { location: { origin: 'https://taskit.jahosi.co.uk' } },
    document: { getElementById: () => button }, navigator: { share: async data => { shared = data; } } });
  vm.runInContext(html.slice(html.indexOf('function getInviteData()'), html.indexOf('function fallbackCopy(')), sharing);
  for (const origin of ['https://taskit.jahosi.co.uk', 'https://taskwhack.com', 'https://www.taskwhack.com', 'http://localhost:3000']) {
    sharing.window.location.origin = origin;
    await sharing.shareInvite();
    assert.equal(shared.url, `https://www.taskwhack.com/?referral=${code}`, 'Use the public TaskWhack domain regardless of the source');
  }
  shared = null; sharing.currentUser = { id: 'other' };
  await sharing.shareInvite(); assert.equal(shared, null, 'Never share another account’s cached referral');
  console.log('Referral allocation, registration, verification, milestones, idempotency, opt-out, storage and sharing checks passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
