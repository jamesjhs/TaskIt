import Database from 'better-sqlite3-multiple-ciphers';
import fs from 'fs';
import path from 'path';
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'crypto';
import { gzipSync, gunzipSync } from 'zlib';

export const BACKUP_LIMIT = 192 * 1024 * 1024;
const MAGIC = Buffer.from('TASKITDB1');
const quote = (name: string): string => '"' + name.replace(/"/g, '""') + '"';

export function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw new Error('Use a database backup password between 12 and 256 characters.');
  }
}

async function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 32, (error, key) => error ? reject(error) : resolve(key)));
}

export async function exportDatabase(db: Database.Database, password: string): Promise<Buffer> {
  validatePassword(password);
  const portable = new Database(':memory:');
  let data: Buffer;
  try {
    // Copy within a read transaction, including WAL data. A logical snapshot works
    // across encrypted and plaintext stores; SQLite's backup API cannot cross ciphers.
    db.transaction(() => {
      const schema = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all() as { type: string; name: string; sql: string }[];
      portable.transaction(() => {
        for (const entry of schema.filter(entry => entry.type === 'table')) {
          portable.exec(entry.sql);
          copyTable(db, portable, entry.name);
        }
        copySequences(db, portable);
        for (const entry of schema.filter(entry => entry.type !== 'table')) portable.exec(entry.sql);
        portable.pragma(`user_version = ${db.pragma('user_version', { simple: true })}`);
      })();
      data = portable.serialize();
    })();
  } finally {
    portable.close();
  }
  if (data!.length > BACKUP_LIMIT) throw new Error('Database exceeds the 192 MB backup limit.');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await deriveKey(password, salt), iv);
  cipher.setAAD(MAGIC);
  const encrypted = Buffer.concat([cipher.update(gzipSync(data!)), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), encrypted]);
}

function copyTable(source: Database.Database, destination: Database.Database, table: string): void {
  const columns = (source.prepare(`PRAGMA table_info(${quote(table)})`).all() as { name: string }[]).map(column => quote(column.name));
  const insert = destination.prepare(`INSERT INTO ${quote(table)} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
  for (const row of source.prepare(`SELECT ${columns.join(',')} FROM ${quote(table)}`).raw().safeIntegers().iterate()) insert.run(...row as unknown[]);
}

function copySequences(source: Database.Database, destination: Database.Database): void {
  if (source.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) {
    destination.exec('DELETE FROM sqlite_sequence');
    copyTable(source, destination, 'sqlite_sequence');
  }
}

export async function decryptDatabase(data: Buffer, password: string): Promise<Buffer> {
  validatePassword(password);
  if (data.length < 54 || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Select an encrypted database backup.');
  try {
    const offset = MAGIC.length;
    const decipher = createDecipheriv('aes-256-gcm', await deriveKey(password, data.subarray(offset, offset + 16)), data.subarray(offset + 16, offset + 28));
    decipher.setAAD(MAGIC);
    decipher.setAuthTag(data.subarray(offset + 28, offset + 44));
    return gunzipSync(Buffer.concat([decipher.update(data.subarray(offset + 44)), decipher.final()]), { maxOutputLength: BACKUP_LIMIT });
  } catch {
    throw new Error('Incorrect database backup password or damaged backup.');
  }
}

export function restoreDatabase(db: Database.Database, snapshot: Buffer): void {
  const source = new Database(snapshot, { readonly: true });
  try {
    if (source.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Database integrity check failed.');
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(row => row.name);
    const sourceTables = (source.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(row => row.name);
    if (JSON.stringify(tables) !== JSON.stringify(sourceTables)) throw new Error('Database backup must match this application database schema.');
    for (const table of tables) {
      const columns = (connection: Database.Database) => connection.prepare(`PRAGMA table_info(${quote(table)})`).all();
      if (JSON.stringify(columns(db)) !== JSON.stringify(columns(source))) throw new Error('Database backup must match this application database schema.');
    }
    if ((source.pragma('foreign_key_check') as unknown[]).length) throw new Error('Database contains invalid references.');
    if (!source.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) throw new Error('Database backup must contain an administrator account.');
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        for (const trigger of triggers) db.exec(`DROP TRIGGER ${quote(trigger.name)}`);
        for (const table of tables) db.exec(`DELETE FROM ${quote(table)}`);
        for (const table of tables) copyTable(source, db, table);
        copySequences(source, db);
        for (const trigger of triggers) db.exec(trigger.sql);
        if ((db.pragma('foreign_key_check') as unknown[]).length) throw new Error('Restored database contains invalid references.');
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  } finally {
    source.close();
  }
}

type FolderKind = 'images' | 'games';
interface FolderBackup { version: number; kind: FolderKind; directories?: string[]; files: { path: string; data: string }[] }

function safePath(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 512 && name.split('/').every(part => /^[^\\/:*?"<>|\x00-\x1f]+$/.test(part) && !part.endsWith('.') && !part.endsWith(' ') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part));
}

export function exportFolder(root: string, kind: FolderKind): Buffer {
  const files: FolderBackup['files'] = [];
  const directories: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  function walk(directory: string, prefix = ''): void {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (!safePath(name) || entry.isSymbolicLink()) throw new Error('Backup folder contains an unsupported path or symbolic link.');
      if (seen.has(name.toLowerCase()) || seen.size >= 20000) throw new Error('Folder contains duplicate paths or exceeds the file count limit.');
      seen.add(name.toLowerCase());
      if (entry.isDirectory()) {
        directories.push(name);
        walk(path.join(directory, entry.name), name + '/');
      }
      else if (entry.isFile()) {
        total += fs.statSync(path.join(directory, entry.name)).size;
        if (total > BACKUP_LIMIT / 2 || files.length >= 20000) throw new Error('Folder exceeds the backup size or file count limit.');
        files.push({ path: name, data: fs.readFileSync(path.join(directory, entry.name)).toString('base64') });
      }
    }
  }
  if (fs.existsSync(root)) {
    if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Backup folder cannot be a symbolic link.');
    walk(root);
  }
  return gzipSync(JSON.stringify({ version: 1, kind, directories, files }));
}

export function restoreFolder(root: string, kind: FolderKind, data: Buffer): void {
  const archive = JSON.parse(gunzipSync(data, { maxOutputLength: BACKUP_LIMIT }).toString('utf8')) as FolderBackup;
  if (archive.version !== 1 || archive.kind !== kind || !Array.isArray(archive.files) || archive.files.length > 20000) throw new Error('Select the matching application folder backup.');
  const directories = archive.directories ?? [];
  if (!Array.isArray(directories) || directories.length + archive.files.length > 20000) throw new Error('Folder backup contains too many paths.');
  if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw new Error('Restore folder cannot be a symbolic link.');
  fs.mkdirSync(path.dirname(root), { recursive: true });
  const staged = fs.mkdtempSync(path.join(path.dirname(root), '.taskit-restore-'));
  const previous = staged + '-previous';
  let installed = false;
  try {
    const seen = new Set<string>();
    for (const directory of directories) {
      if (!safePath(directory) || seen.has(directory.toLowerCase())) throw new Error('Folder backup contains an invalid directory.');
      seen.add(directory.toLowerCase());
      fs.mkdirSync(path.join(staged, ...directory.split('/')), { recursive: true });
    }
    for (const file of archive.files) {
      if (!file || !safePath(file.path) || seen.has(file.path.toLowerCase()) || typeof file.data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.data)) throw new Error('Folder backup contains an invalid file.');
      seen.add(file.path.toLowerCase());
      const destination = path.join(staged, ...file.path.split('/'));
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, Buffer.from(file.data, 'base64'), { flag: 'wx' });
    }
    if (fs.existsSync(root)) fs.renameSync(root, previous);
    try { fs.renameSync(staged, root); }
    catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, root);
      throw error;
    }
    installed = true;
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
    if (installed) fs.rmSync(previous, { recursive: true, force: true });
  }
}
