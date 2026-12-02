// Isolated database and folder fixtures; never restores the application's asset folders.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { spawn } = require('node:child_process');
const Database = require('better-sqlite3-multiple-ciphers');
const backups = require('../server/dist/services/backups');
const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'taskit-backup-test-'));
const databasePath = path.join(temporary, 'test.db');
const port = 44000 + Math.floor(Math.random() * 1000);
const secret = 'isolated-backup-test-secret';
const storageKey = 'server-storage-key';
const password = 'backup-password-🔑-distinct-from-server-key';
const child = spawn(process.execPath, ['server/dist/index.js'], {
  cwd: root,
  env: { ...process.env, NODE_ENV: 'development', PORT: String(port), DB_PATH: databasePath, DB_ENCRYPTION_KEY: storageKey, JWT_SECRET: secret },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', chunk => { logs += chunk; });
child.stderr.on('data', chunk => { logs += chunk; });
let db;

(async () => {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`http://localhost:${port}/readyz`)).ok) break; } catch {}
    if (attempt === 99) throw new Error(logs);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  db = new Database(databasePath);
  db.pragma(`key = "x'${Buffer.from(storageKey).toString('hex')}'"`);
  db.prepare('INSERT INTO users (id, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('backup-admin', 'backup-admin', 'backup@example.com', 'unused', 'admin', Date.now());
  db.prepare('INSERT INTO users (id, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('backup-user', 'backup-user', 'user@example.com', 'unused', 'user', Date.now());
  const tokenFor = id => require('jsonwebtoken').sign({ id, username: id, email: id + '@example.com', token_version: 0 }, secret);
  const headers = { Authorization: 'Bearer ' + tokenFor('backup-admin') };
  const request = (kind, action, body, extras = {}) => fetch(`http://localhost:${port}/api/admin/backups/${kind}/${action}`, { method: 'POST', headers: { ...headers, 'Content-Type': action === 'export' ? 'application/json' : 'application/octet-stream', ...extras }, body });
  const exportBody = JSON.stringify({ password });
  assert.equal((await request('database', 'export', exportBody, { Authorization: '' })).status, 401);
  assert.equal((await request('database', 'export', exportBody, { Authorization: 'Bearer ' + tokenFor('backup-user') })).status, 403);
  assert.equal((await request('database', 'export', JSON.stringify({ password: 'short' }))).status, 400);
  const exported = await request('database', 'export', exportBody);
  assert.equal(exported.status, 200, await exported.clone().text());
  assert.equal(exported.headers.get('cache-control'), 'no-store');
  const encrypted = Buffer.from(await exported.arrayBuffer());
  assert(!encrypted.includes(Buffer.from('backup@example.com')));
  const plaintext = await backups.decryptDatabase(encrypted, password);
  assert.equal(plaintext.subarray(0, 16).toString(), 'SQLite format 3\0');
  const portable = new Database(plaintext, { readonly: true });
  assert.equal(portable.prepare('SELECT username FROM users WHERE id = ?').get('backup-admin').username, 'backup-admin');
  portable.close();
  await assert.rejects(backups.decryptDatabase(encrypted, 'wrong-password-long-enough'), /Incorrect/);
  const damaged = Buffer.from(encrypted); damaged[damaged.length - 1] ^= 1;
  await assert.rejects(backups.decryptDatabase(damaged, password), /Incorrect/);
  db.prepare('UPDATE users SET username = ? WHERE id = ?').run('changed', 'backup-admin');
  const passwordHeader = { 'X-Backup-Password': Buffer.from(password).toString('base64') };
  assert.equal((await request('database', 'restore', encrypted, { 'X-Backup-Password': Buffer.from('wrong-password-long-enough').toString('base64') })).status, 400);
  assert.equal(db.prepare('SELECT username FROM users WHERE id = ?').get('backup-admin').username, 'changed');
  const restored = await request('database', 'restore', encrypted, passwordHeader);
  assert.equal(restored.status, 200, await restored.text());
  assert.equal(db.prepare('SELECT username FROM users WHERE id = ?').get('backup-admin').username, 'backup-admin');
  assert(!fs.readFileSync(databasePath).subarray(0, 16).equals(Buffer.from('SQLite format 3\0')), 'Storage remains encrypted');
  const incompatible = new Database(':memory:');
  incompatible.exec('CREATE TABLE unrelated (id TEXT)');
  assert.throws(() => backups.restoreDatabase(db, incompatible.serialize()), /schema/);
  incompatible.close();
  assert.equal(db.prepare('SELECT count(*) AS count FROM users').get().count, 2);
  const rollbackTarget = new Database(':memory:');
  const rollbackSource = new Database(':memory:');
  rollbackTarget.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE, role TEXT); INSERT INTO users VALUES ('old', 'original', 'admin')");
  rollbackSource.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, role TEXT); INSERT INTO users VALUES ('one', 'duplicate', 'admin'), ('two', 'duplicate', 'admin')");
  assert.throws(() => backups.restoreDatabase(rollbackTarget, rollbackSource.serialize()), /UNIQUE/);
  assert.equal(rollbackTarget.prepare('SELECT username FROM users').get().username, 'original', 'Failed inserts roll back all deletions');
  assert.equal(rollbackTarget.pragma('foreign_keys', { simple: true }), 1);
  rollbackSource.close(); rollbackTarget.close();

  for (const kind of ['images', 'games']) {
    const folder = path.join(temporary, kind);
    fs.mkdirSync(path.join(folder, 'nested'), { recursive: true });
    fs.mkdirSync(path.join(folder, 'empty'));
    const original = Buffer.from([0, 1, 2, 254, 255]);
    fs.writeFileSync(path.join(folder, 'nested', 'asset.png'), original);
    const archive = backups.exportFolder(folder, kind);
    fs.writeFileSync(path.join(folder, 'extra.txt'), 'remove on restore');
    fs.writeFileSync(path.join(folder, 'nested', 'asset.png'), 'changed');
    backups.restoreFolder(folder, kind, archive);
    assert.deepEqual(fs.readFileSync(path.join(folder, 'nested', 'asset.png')), original);
    assert(!fs.existsSync(path.join(folder, 'extra.txt')));
    assert(fs.statSync(path.join(folder, 'empty')).isDirectory());
    assert.throws(() => backups.restoreFolder(folder, kind === 'images' ? 'games' : 'images', archive), /matching/);
    for (const unsafe of ['../outside', '/absolute', 'a/../../outside', 'a\\outside', 'CON.txt', 'a/asset.png/child', 'A.png']) {
      const files = [{ path: 'a/asset.png', data: 'eA==' }, { path: unsafe, data: 'eA==' }];
      if (unsafe === 'A.png') files[0].path = 'a.png';
      assert.throws(() => backups.restoreFolder(folder, kind, gzipSync(JSON.stringify({ version: 1, kind, files }))));
      assert.deepEqual(fs.readFileSync(path.join(folder, 'nested', 'asset.png')), original, 'Invalid archive leaves original folder intact');
    }
    const folderExport = await request(kind, 'export', '{}');
    assert.equal(folderExport.status, 200, await folderExport.clone().text());
    assert.equal((await request(kind, 'restore', Buffer.from('invalid'))).status, 400);
  }
  // All inline JavaScript still parses after adding the new controls.
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!match[1].includes('application/ld+json')) new (require('node:vm').Script)(match[2]);
  }
  console.log('Backup encryption, encrypted-storage restore, authorization, folder isolation and invalid archive checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (db) db.close();
  const stopped = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await stopped;
  fs.rmSync(temporary, { recursive: true, force: true });
});
