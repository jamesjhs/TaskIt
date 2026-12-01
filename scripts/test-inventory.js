// Exercise real drop/claim endpoints and the collection renderer with an isolated database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'inventory-test-only';
const db = require('../server/dist/db').default;
const loot = require('../server/dist/services/gamification');
const express = require('express');
const jwt = require('jsonwebtoken');
const originalRandom = Math.random;
let server;

async function main() {
  for (const id of ['collector', 'other']) {
    db.prepare('INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, id, `${id}@example.test`, 'unused', Date.now());
  }
  db.prepare("INSERT INTO item_categories (id, name, created_at) VALUES ('items', 'Test Items', ?)").run(Date.now());
  const addItem = (id, rarity = 'common') => db.prepare(`INSERT INTO collectibles
    (id, name, description, category_id, rarity, icon_filename, created_at)
    VALUES (?, ?, 'Test description', 'items', ?, ?, ?)`).run(id, id, rarity, `${id}.png`, Date.now());
  addItem('kept-item');
  const app = express();
  app.use(express.json());
  app.use('/api/gamification', require('../server/dist/routes/gamification').default);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tokens = Object.fromEntries(['collector', 'other'].map(id => [id,
    jwt.sign({ id, token_version: 0 }, process.env.JWT_SECRET)]));
  const container = { innerHTML: '' };
  const notices = [];
  let delayNextRead = false;
  let releaseRead;
  let readCaptured;
  let failInventory = false;
  let refreshPromise;
  const context = vm.createContext({
    token: tokens.collector, console, COLLECTIBLE_RARITY_ICONS: { common: 'C', rare: 'R', epic: 'E' },
    document: { getElementById: id => id === 'gamifInventoryList' ? container : null },
    escHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    toast: text => notices.push(text), schedulePendingDropRefresh() {},
    api: async (method, url) => {
      const auth = context.token;
      if (failInventory && url === '/gamification/inventory') throw new Error('Inventory unavailable');
      const response = await fetch(origin + '/api' + url, { method, headers: { Authorization: `Bearer ${auth}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (delayNextRead && url === '/gamification/inventory') {
        delayNextRead = false;
        readCaptured();
        await new Promise(resolve => { releaseRead = resolve; });
      }
      return data;
    },
  });
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/\r\n/g, '\n');
  const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  vm.runInContext(extract('let _inventoryLoadVersion = 0;', '</script>'), context);
  vm.runInContext(`let _pendingDrop = null; let _lootDropActionInFlight = false; let _pendingDropRefreshVersion = 0;
    function closeLootDropModal() { _pendingDrop = null; }`, context);
  vm.runInContext(extract('async function keepDrop()', '/**\n * "Recycle"'), context);
  const render = context.loadInventory;
  context.loadInventory = () => { refreshPromise = render(); return refreshPromise; };
  const run = code => vm.runInContext(code, context);
  const hasItem = (id, state) => assert.match(container.innerHTML,
    new RegExp(`class="gamif-inv-item ${state}" title="${id} `));

  await context.loadInventory();
  hasItem('kept-item', 'unowned');
  Math.random = () => 0;
  context.drop = loot.awardEventXp('collector', 'create_task').drop;
  assert.equal(context.drop.collectibleId, 'kept-item');
  await run('_pendingDrop = drop; keepDrop()');
  await refreshPromise;
  hasItem('kept-item', 'owned');
  assert.match(container.innerHTML, /\(1\/1\)/);
  assert.match(container.innerHTML, /src="\/collectables\/kept-item.png"/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM user_inventory WHERE user_id = 'collector' AND collectible_id = 'kept-item'").get().n, 1);
  assert.equal(loot.getPendingDrop('collector'), null);
  await context.loadInventory();
  hasItem('kept-item', 'owned'); // Simulate revisiting the collection.
  context.token = tokens.other;
  await context.loadInventory();
  hasItem('kept-item', 'unowned');
  context.token = tokens.collector;

  // Reproduce an earlier profile refresh returning after the successful Keep refresh.
  addItem('race-item', 'epic');
  let captured = new Promise(resolve => { readCaptured = resolve; });
  delayNextRead = true;
  const stale = context.loadInventory();
  await captured;
  context.drop = loot.awardEventXp('collector', 'create_task').drop;
  await run('_pendingDrop = drop; keepDrop()');
  await refreshPromise;
  hasItem('race-item', 'owned epic');
  releaseRead();
  await stale;
  hasItem('race-item', 'owned epic');
  assert.match(container.innerHTML, /\(2\/2\)/);

  failInventory = true;
  await context.loadInventory();
  assert.match(container.innerHTML, /Failed to load collection/, 'A failed inventory read must not display owned items as locked');
  failInventory = false;
  await context.loadInventory();
  hasItem('race-item', 'owned epic');

  captured = new Promise(resolve => { readCaptured = resolve; });
  delayNextRead = true;
  const previousAccount = context.loadInventory();
  await captured;
  context.token = tokens.other;
  await context.loadInventory();
  releaseRead();
  await previousAccount;
  hasItem('kept-item', 'unowned');
  hasItem('race-item', 'unowned');
  console.log('Keep persists and activates collection items; refresh, failure, race, and account isolation checks passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  Math.random = originalRandom;
  if (server) server.close();
  db.close();
});
