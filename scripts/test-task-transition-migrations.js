const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'taskit-migrations-'));
const database = path.join(directory, 'migration.db');
const env = { ...process.env, DB_PATH: database, DB_ENCRYPTION_KEY: '', JWT_SECRET: 'migration-test-only' };
const dbModule = path.resolve(__dirname, '../server/dist/db');
function run(source) {
  const result = spawnSync(process.execPath, ['-e', `const assert = require('node:assert/strict'); const db = require(${JSON.stringify(dbModule)}).default; ${source}; db.close();`],
    { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
}
try {
  run(`
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES ('owner', 'owner', 'owner@example.test', 'unused', 0)").run();
    const type = db.prepare('SELECT id FROM task_types LIMIT 1').get().id;
    for (const [id, archived, status] of [['active', 0, 'not_started'], ['archived', 1, 'not_started'], ['completed', 0, 'complete']]) {
      db.prepare("INSERT INTO tasks (id, title, type_id, created_by, created_at, updated_at, archived, status, recur_interval, recur_unit) VALUES (?, ?, ?, 'owner', 0, 0, ?, ?, 1, 'days')")
        .run(id, id, type, archived, status);
    }
    for (const [id, completed] of [['checked', 1], ['unchecked', 0]]) {
      db.prepare("INSERT INTO task_subtasks (id, task_id, title, completed, sort_order, created_at) VALUES (?, 'active', ?, ?, 0, 0)").run(id, id, completed);
    }
    db.exec('ALTER TABLE tasks DROP COLUMN recurrence_spawned; ALTER TABLE task_subtasks DROP COLUMN xp_claimed');
  `);
  run(`
    assert.equal(db.prepare("SELECT recurrence_spawned AS n FROM tasks WHERE id='active'").get().n, 0);
    for (const id of ['archived', 'completed']) assert.equal(db.prepare('SELECT recurrence_spawned AS n FROM tasks WHERE id=?').get(id).n, 1);
    assert.equal(db.prepare("SELECT xp_claimed AS n FROM task_subtasks WHERE id='checked'").get().n, 1);
    assert.equal(db.prepare("SELECT xp_claimed AS n FROM task_subtasks WHERE id='unchecked'").get().n, 0);
    db.prepare("UPDATE tasks SET recurrence_spawned=1 WHERE id='active'").run();
    db.prepare("UPDATE task_subtasks SET xp_claimed=1 WHERE id='unchecked'").run();
  `);
  run(`
    assert.equal(db.prepare("SELECT recurrence_spawned AS n FROM tasks WHERE id='active'").get().n, 1);
    assert.equal(db.prepare("SELECT xp_claimed AS n FROM task_subtasks WHERE id='unchecked'").get().n, 1);
  `);
  console.log('Task migration: historical occurrences/subtasks backfilled; new claims survive database reopen.');
} finally {
  for (const file of [database, database + '-wal', database + '-shm']) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  fs.rmdirSync(directory);
}
