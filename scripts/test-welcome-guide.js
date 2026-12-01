const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'welcome-guide-test-only';
process.env.BASE_URL = 'http://localhost:3000';
const db = require('../server/dist/db').default;
const express = require('express');
const jwt = require('jsonwebtoken');
const mail = require('../server/dist/services/mail');
mail.sendMagicLink = async () => {};
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/\r\n/g, '\n');
const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
let server;

function browser() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) {
      const values = new Set(['hidden']);
      const node = { id, hidden: false, disabled: false, checked: false, style: {}, listeners: {},
        classList: { add: name => values.add(name), remove: name => values.delete(name),
          contains: name => values.has(name), toggle: (name, force) => force ? values.add(name) : values.delete(name) },
        addEventListener: (event, fn) => node.listeners[event] = fn,
        setAttribute: (name, value) => node[name] = value,
        querySelector: () => get(id + 'Heading'), focus: () => node.focused = true };
      nodes.set(id, node);
    }
    return nodes.get(id);
  };
  const requests = [], storage = new Map(), opened = [];
  const context = vm.createContext({
    document: { getElementById: get }, navigator: { userAgent: 'test-browser' },
    currentUser: { id: 'first-user' }, token: 'test-token', gamificationEnabled: true, arcadePseudonym: '',
    PWA_INSTALL_PROMPTED_KEY: 'install', deferredPwaInstallPrompt: null,
    localStorage: { setItem: (key, value) => storage.set(key, value) },
    isRunningAsPwa: () => false, getPwaInstallPromptKey: () => 'install:first-user',
    api: async (...args) => { requests.push(args); return { completed: true }; },
    loadGamificationProfile: async () => {}, showPage: (...args) => opened.push(args),
    openTaskModalWithMode: mode => opened.push(mode), syncPushSubscriptionFromPreferences() {},
    renderArcadePseudonymControls() {},
  });
  vm.runInContext(extract('function normalizeArcadePseudonym(value)', 'function maybeShowArcadePseudonymPrompt()'), context);
  vm.runInContext(extract('async function saveArcadePseudonymApi(name)', 'async function saveArcadePseudonym()'), context);
  vm.runInContext(extract('// ========== Welcome guide ==========', '// ========== App init =========='), context);
  return { context, get, requests, opened, storage, run: source => vm.runInContext(source, context) };
}

async function testBrowser() {
  const firstLogin = browser();
  firstLogin.context.api = async (method, url) => {
    assert.equal(method, 'POST');
    assert.equal(url, '/users/me/onboarding/seen');
    return { showGuide: true };
  };
  await firstLogin.context.maybeStartWelcomeGuide({ completed: false, seen: false, gamificationEnabled: true });
  assert.equal(firstLogin.run('_onboardingActive'), true);
  for (const state of [{ completed: false, seen: true }, { completed: true, seen: true }, { completed: true }]) {
    const returning = browser();
    returning.context.api = async () => { throw Error('Seen guides must not be started again'); };
    await returning.context.maybeStartWelcomeGuide(state);
    assert.equal(returning.run('_onboardingActive'), false, 'Seen or completed guides never repeat');
  }
  const secondDevice = browser();
  secondDevice.context.api = async () => ({ showGuide: false });
  await secondDevice.context.maybeStartWelcomeGuide({ completed: false, seen: false, gamificationEnabled: true });
  assert.equal(secondDevice.run('_onboardingActive'), false, 'A concurrent login cannot show an already claimed guide');
  for (const enabled of [true, false]) {
    const { context, get, requests, opened, run } = browser();
    context.startWelcomeGuide(true);
    assert.equal(get('appPage').inert, true);
    assert.equal(run('_onboardingActive && _onboardingQuietSession'), true);
    await context.advanceWelcomeGuide();
    assert.equal(run('_welcomeStep'), 1);
    await context.advanceWelcomeGuide();
    assert.equal(run('_welcomeStep'), 2);
    get('welcomeBackBtn').listeners.click();
    assert.equal(run('_welcomeStep'), 1);
    await context.advanceWelcomeGuide();
    get('welcomeGamificationOn').checked = enabled;
    await context.advanceWelcomeGuide();
    assert.equal(requests[0][2].enabled, enabled);
    assert.equal(context.gamificationEnabled, enabled);
    assert.equal(run('_welcomeStep'), enabled ? 3 : 4);
    if (enabled) {
      assert.match(get('welcomeProgress').textContent, /Step 4 of 8/);
      for (const topic of ['XP: points', 'Levels:', 'Collectables:', 'Achievements:', 'Games:']) {
        assert.ok(html.includes(topic), 'Rewards explain ' + topic);
      }
      await context.advanceWelcomeGuide();
      assert.equal(run('_welcomeStep'), 4, 'Groups follow the rewards explanation');
      get('welcomeBackBtn').listeners.click();
      assert.equal(run('_welcomeStep'), 3, 'Back from groups returns to rewards when enabled');
      await context.advanceWelcomeGuide();
      await context.advanceWelcomeGuide();
      assert.equal(run('_welcomeStep'), 5, 'Handle setup follows the explainers');
      get('welcomeHandle').value = ' TaskHero ';
      await context.advanceWelcomeGuide();
      assert.equal(context.arcadePseudonym, 'TaskHero');
      assert.equal(requests[1][1], '/gamification/arcade/pseudonym');
      assert.equal(requests[1][2].pseudonym, 'TaskHero');
      assert.match(get('welcomeProgress').textContent, /Step 7 of 8/);
    } else {
      assert.match(get('welcomeProgress').textContent, /Step 4 of 6/);
      get('welcomeBackBtn').listeners.click();
      assert.equal(run('_welcomeStep'), 2, 'Back from groups skips rewards when gamification is off');
      await context.advanceWelcomeGuide();
      assert.equal(run('_welcomeStep'), 4, 'Groups are explained even with gamification off');
      await context.advanceWelcomeGuide();
      assert.equal(run('_welcomeStep'), 6, 'Gamification opt-out skips handle setup');
    }
    assert.equal(run('_welcomeStep'), 6, 'Both paths explain two-factor authentication before installation');
    assert.match(html, /two-factor authentication \(2FA\) turned on/);
    assert.match(html, /we email you a short, one-time code/);
    await context.advanceWelcomeGuide();
    assert.equal(run('_welcomeStep'), 7);
    assert.match(get('welcomeProgress').textContent, enabled ? /Step 8 of 8/ : /Step 6 of 6/);
    get('welcomeBackBtn').listeners.click();
    assert.equal(run('_welcomeStep'), 6, 'Back from installation returns to the security explanation');
    await context.advanceWelcomeGuide();
    // Both native prompt dismissal and unsupported browsers stay in the guide.
    await context.installFromWelcomeGuide();
    assert.match(get('welcomeInstallStatus').textContent, /browser menu/);
    context.deferredPwaInstallPrompt = { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) };
    await context.installFromWelcomeGuide();
    assert.match(get('welcomeInstallStatus').textContent, /No problem/);
    assert.equal(run('_welcomeStep'), 7);
    await context.advanceWelcomeGuide();
    assert.equal(requests.at(-1)[1], '/users/me/onboarding');
    assert.equal(get('welcomeGuide').classList.contains('hidden'), true);
    assert.equal(get('appPage').inert, false);
    assert.equal(run('_onboardingActive'), false);
    assert.equal(run('_onboardingQuietSession'), true);
    assert.equal(opened.at(-1), 'task');
    assert.equal(get('taskTitle').focused, true);
  }
  const { context, get, run } = browser();
  context.startWelcomeGuide(false);
  assert.equal(get('welcomeGamificationOff').checked, true, 'Resume a previously saved opt-out');
  context.showWelcomeStep(2);
  context.api = async () => { throw Error('Connection lost'); };
  await context.advanceWelcomeGuide();
  assert.equal(run('_welcomeStep'), 2, 'Failed preferences cannot advance the guide');
  assert.equal(get('welcomeError').textContent, 'Connection lost');
  assert.equal(get('welcomeNextBtn').disabled, false);
  context.showWelcomeStep(7);
  await context.advanceWelcomeGuide();
  assert.equal(run('_onboardingActive'), true, 'Failed completion can be retried');
  assert.equal(get('appPage').inert, true);
  let resolve;
  let saves = 0;
  context.api = () => { saves++; return new Promise(done => resolve = done); };
  const finishing = context.advanceWelcomeGuide();
  await Promise.resolve();
  await context.advanceWelcomeGuide();
  assert.equal(saves, 1, 'Double clicks cannot complete twice');
  resolve({ completed: true });
  await finishing;

  const handle = browser();
  handle.context.startWelcomeGuide(true);
  handle.context.showWelcomeStep(5);
  handle.get('welcomeHandle').value = 'x';
  await handle.context.advanceWelcomeGuide();
  assert.equal(handle.run('_welcomeStep'), 5, 'Invalid handles stay on the handle step');
  assert.match(handle.get('welcomeError').textContent, /at least 2/);
  handle.get('welcomeHandle').value = 'ValidName';
  handle.context.api = async () => { throw Error('Choose a different pseudonym'); };
  await handle.context.advanceWelcomeGuide();
  assert.equal(handle.run('_welcomeStep'), 5, 'Server validation can be corrected inline');
  assert.equal(handle.get('welcomeError').textContent, 'Choose a different pseudonym');
  handle.get('welcomeHandle').value = '';
  await handle.context.advanceWelcomeGuide();
  assert.equal(handle.run('_welcomeStep'), 6, 'A blank handle can be skipped without an API call');
  handle.get('welcomeBackBtn').listeners.click();
  assert.equal(handle.run('_welcomeStep'), 5, 'Back includes the handle step when gamification is on');

  const installed = browser();
  installed.context.startWelcomeGuide(true);
  installed.context.deferredPwaInstallPrompt = { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'accepted' }) };
  await installed.context.installFromWelcomeGuide();
  assert.equal(installed.storage.get('install'), 'installed');
  assert.equal(installed.get('welcomeInstallBtn').hidden, true);
  assert.equal(installed.run('_onboardingActive'), true, 'Installation must not finish the guide automatically');

  // Startup introductions and pending rewards remain quiet throughout the guide.
  const quiet = browser();
  quiet.context.startWelcomeGuide(true);
  quiet.run('_startupPromptsPaused = true');
  quiet.context.token = 'test-token';
  quiet.context._lootDropActionInFlight = false;
  quiet.context.api = async () => { throw Error('Startup prompts must not request rewards'); };
  vm.runInContext(extract('function maybeShowArcadePseudonymPrompt()', 'function openArcadePseudonymModal()'), quiet.context);
  vm.runInContext(extract('function maybeShowPwaInstallPrompt()', 'function dismissPwaInstallPrompt()'), quiet.context);
  vm.runInContext(extract('const gamificationNotesShown = new Set();', '// ========== Cookie / Storage Notice'), quiet.context);
  vm.runInContext(extract('async function refreshPendingDrop()', '/**\n * Populates'), quiet.context);
  quiet.context.maybeShowArcadePseudonymPrompt();
  quiet.context.maybeShowPwaInstallPrompt();
  quiet.context.showGamificationRewardNote({ enabled: true, totalXp: 10 });
  await quiet.context.refreshPendingDrop();
}

async function main() {
  const app = express(); app.use(express.json());
  app.use('/auth', require('../server/dist/routes/auth').default);
  app.use('/users', require('../server/dist/routes/users').default);
  app.use('/gamification', require('../server/dist/routes/gamification').default);
  db.prepare('UPDATE turnstile_settings SET enabled = 0 WHERE id = 1').run();
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const register = await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'welcome-user', email: 'welcome@example.test', password: 'welcome-test-password' }) });
  assert.equal(register.status, 201, await register.text());
  const user = db.prepare('SELECT id FROM users WHERE username = ?').get('welcome-user');
  db.prepare('INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('existing-user', 'existing-user', 'existing@example.test', 'unused', 0);
  assert.equal(db.prepare('SELECT onboarding_completed FROM users WHERE id = ?').get('existing-user').onboarding_completed, 1,
    'Existing accounts keep their usual launch');
  const token = jwt.sign({ id: user.id, token_version: 0 }, process.env.JWT_SECRET);
  const request = async (url, method = 'GET', body) => {
    const response = await fetch(base + url, { method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await request('/users/me/onboarding'), { completed: false, seen: false, gamificationEnabled: true });
  assert.deepEqual(await request('/users/me/two-factor'), { enabled: true }, 'New accounts have 2FA enabled before the guide opens');
  assert.deepEqual(await request('/users/me/onboarding/seen', 'POST'), { showGuide: true });
  assert.deepEqual(await request('/users/me/onboarding/seen', 'POST'), { showGuide: false });
  assert.deepEqual(await request('/users/me/onboarding'), { completed: false, seen: true, gamificationEnabled: true },
    'First display is remembered even if the guide is abandoned before completion');
  assert.equal(db.prepare('SELECT onboarding_seen FROM users WHERE id = ?').get('existing-user').onboarding_seen, 0);
  await request('/gamification/arcade/pseudonym', 'PUT', { pseudonym: 'TaskHero' });
  assert.equal((await request('/gamification/profile')).arcadePseudonym, 'TaskHero');
  await request('/gamification/opt-in', 'PATCH', { enabled: false });
  assert.deepEqual(await request('/users/me/onboarding'), { completed: false, seen: true, gamificationEnabled: false });
  await request('/users/me/onboarding', 'POST');
  await request('/users/me/onboarding', 'POST');
  assert.deepEqual(await request('/users/me/onboarding'), { completed: true, seen: true, gamificationEnabled: false });
  assert.equal((await request('/gamification/profile')).noticeSeen, true);
  assert.equal(db.prepare('SELECT gamification_notice_seen FROM users WHERE id = ?').get('existing-user').gamification_notice_seen, 0,
    'Completion is scoped to the authenticated account');
  assert.equal((await fetch(base + '/users/me/onboarding')).status, 401);
  assert.equal((await fetch(base + '/users/me/onboarding/seen', { method: 'POST' })).status, 401);
  await testBrowser();
  console.log('Welcome guide registration, persistence, choices, quiet startup, installation, retries, and first-task handoff passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (server) server.close();
  db.close();
});
