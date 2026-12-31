import { installAlexaReminderSchema } from './services/alexa-reminder-schema';
import Database from 'better-sqlite3-multiple-ciphers';
import path from 'path';
import { randomUUID } from 'crypto';
import { DB_PATH as DB_PATH_OVERRIDE, DB_ENCRYPTION_KEY } from './config';
import { generateGroupName, generateFriendKey } from './wordlists';
import { TURNSTILE_PROFILES } from './turnstile-profiles';

const DB_PATH = DB_PATH_OVERRIDE || path.join(__dirname, '..', 'taskit.db');

const db = new Database(DB_PATH);

// Enable SQLite3MultipleCiphers encryption when a key is configured.
// PRAGMA key must be the very first operation after opening the file.
// Use the x'...' raw-key form so the key bytes are passed directly without a
// KDF — hex digits [0-9a-f] cannot contain SQL metacharacters, so this is
// injection-safe regardless of the key content.
if (DB_ENCRYPTION_KEY) {
  const hexKey = Buffer.from(DB_ENCRYPTION_KEY, 'utf8').toString('hex');
  db.pragma(`key = "x'${hexKey}'"`);
}

try {
  db.pragma('journal_mode = WAL');
} catch (err: unknown) {
  if ((err as { code?: string }).code === 'SQLITE_NOTADB') {
    if (DB_ENCRYPTION_KEY) {
      console.error(
        `\nFATAL: DB_ENCRYPTION_KEY is set but the database at\n  ${DB_PATH}\n` +
        'cannot be decrypted with that key.\n\n' +
        'If this is an existing plaintext database that has not yet been\n' +
        'encrypted, migrate it first:\n\n' +
        '  node server/encrypt-db.js\n\n' +
        'Then replace the original database file with the encrypted output\n' +
        'and restart the server.\n',
      );
    } else {
      console.error(
        `\nFATAL: The database at\n  ${DB_PATH}\n` +
        'cannot be read as a plain SQLite database.\n\n' +
        'If the database has been encrypted, set DB_ENCRYPTION_KEY in\n' +
        'server/.env to the passphrase used when it was encrypted, then\n' +
        'restart the server.\n',
      );
    }
  }
  throw err;
}
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    shared_key TEXT UNIQUE NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (created_by) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id),
    FOREIGN KEY (group_id) REFERENCES groups(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS task_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_id TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    details TEXT,
    type_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'not_started',
    created_by TEXT NOT NULL,
    group_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    started_at INTEGER,
    time_limit_expires_at INTEGER,
    FOREIGN KEY (created_by) REFERENCES users(id),
    FOREIGN KEY (type_id) REFERENCES task_types(id)
  );

  CREATE TABLE IF NOT EXISTS task_assignees (
    task_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (task_id, user_id),
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS smtp_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    host TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 587,
    secure INTEGER NOT NULL DEFAULT 0,
    username TEXT NOT NULL DEFAULT '',
    pass TEXT NOT NULL DEFAULT '',
    from_addr TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS turnstile_settings (
    id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
    site_key TEXT NOT NULL DEFAULT '',
    secret_key TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS vapid_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL DEFAULT '',
    private_key TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS otp_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS magic_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS user_reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL,
    reported_id TEXT NOT NULL,
    reason TEXT,
    created_at INTEGER NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (reporter_id) REFERENCES users(id),
    FOREIGN KEY (reported_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id),
    FOREIGN KEY (blocked_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS task_notes (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS task_reminders_sent (
    task_id TEXT NOT NULL,
    reminder_type TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, reminder_type),
    FOREIGN KEY (task_id) REFERENCES tasks(id)
  );

  CREATE TABLE IF NOT EXISTS task_push_reminders_sent (
    task_id TEXT NOT NULL,
    reminder_type TEXT NOT NULL,
    user_id TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, reminder_type, user_id),
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS group_invites (
    token TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    invited_email TEXT,
    multi_use INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id) REFERENCES groups(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS feedback_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    contact_ok INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS user_alerts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    message TEXT NOT NULL,
    read_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS group_friend_invites (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    invited_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'refused', 'expired', 'cancelled')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    responded_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS group_friend_invites_pending
    ON group_friend_invites(group_id, invited_user_id) WHERE status = 'pending';
  CREATE INDEX IF NOT EXISTS group_friend_invites_recipient
    ON group_friend_invites(invited_user_id, status);

  -- Gamification: per-user skill progress mapped from task_types
  CREATE TABLE IF NOT EXISTS user_skills (
    user_id TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, skill_name),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  -- Gamification: master catalogue of available achievements
  CREATE TABLE IF NOT EXISTS achievements (
    id TEXT PRIMARY KEY,
    key TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- Gamification: junction table of achievements unlocked by each user
  CREATE TABLE IF NOT EXISTS user_achievements (
    user_id TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    unlocked_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, achievement_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (achievement_id) REFERENCES achievements(id)
  );

  -- Friends: invite tokens used to connect users outside groups
  CREATE TABLE IF NOT EXISTS friend_invites (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  -- Friends: bidirectional friendship pairs (both (A,B) and (B,A) rows stored)
  CREATE TABLE IF NOT EXISTS user_friends (
    user_id TEXT NOT NULL,
    friend_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, friend_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (friend_id) REFERENCES users(id)
  );

  -- Gamification: admin-configurable XP event catalogue
  CREATE TABLE IF NOT EXISTS xp_events (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    xp_value INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  -- Collectibles: admin-managed item categories
  CREATE TABLE IF NOT EXISTS item_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- Collectibles: master catalogue of droppable items
  CREATE TABLE IF NOT EXISTS collectibles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    category_id TEXT NOT NULL,
    rarity TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (category_id) REFERENCES item_categories(id)
  );

  -- Collectibles: junction table of items owned by each user
  CREATE TABLE IF NOT EXISTS user_inventory (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    collectible_id TEXT NOT NULL,
    acquired_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (collectible_id) REFERENCES collectibles(id)
  );

  -- Sub-tasks: individual checklist items that belong to a parent task
  CREATE TABLE IF NOT EXISTS task_subtasks (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    title TEXT NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    completed_by TEXT,
    completed_at INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (completed_by) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS task_notes_task_time ON task_notes(task_id, created_at, id);

  -- Sporadic Tasks: audit trail for task history and completion tracking
  CREATE TABLE IF NOT EXISTS task_history (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT,
    timestamp INTEGER NOT NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS task_history_task_action_time
    ON task_history(task_id, action, timestamp DESC, id DESC);

  -- Web Push: browser push subscriptions (one per browser/device per user)
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    keys_p256dh TEXT NOT NULL,
    keys_auth TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_uidx
    ON push_subscriptions (endpoint);

  CREATE TABLE IF NOT EXISTS site_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Arcade: admin-managed game catalogue.  The game module itself is a JS
  -- file under server/games/public/js; this table controls display metadata, unlock order,
  -- and whether a game is available to users.
  CREATE TABLE IF NOT EXISTS arcade_games (
    id TEXT PRIMARY KEY,
    achievement_key TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    icon TEXT NOT NULL,
    game_id TEXT UNIQUE NOT NULL,
    script_path TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Arcade: anonymous high-score rows.  The user_id is retained privately for
  -- abuse handling and "my score" highlighting; public responses only expose
  -- the pseudonym.
  CREATE TABLE IF NOT EXISTS arcade_high_scores (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    score INTEGER NOT NULL,
    pseudonym TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS arcade_high_scores_game_score_idx
    ON arcade_high_scores (game_id, score DESC, created_at ASC);
`);

// Seed site-wide defaults (INSERT OR IGNORE so existing values are never overwritten)
db.prepare("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('arcade_daily_play_minutes', '5')").run();
db.prepare("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('collectible_drop_sensitivity', '2')").run();

// Games are selected from server/games/public in Admin; no fixed catalogue is seeded.
// Existing catalogue rows and score history are retained.
db.prepare("UPDATE arcade_games SET icon = ? WHERE icon NOT LIKE ?").run('🎮', '/games/icons/%.png');

// Runtime migrations — add columns if they don't exist yet
const VALID_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function columnExists(table: string, col: string): boolean {
  if (!VALID_IDENTIFIER.test(table) || !VALID_IDENTIFIER.test(col)) {
    throw new Error(`Invalid identifier: table="${table}", col="${col}"`);
  }
  const infos = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return infos.some(r => r.name === col);
}
function addCol(table: string, col: string, def: string) {
  if (!VALID_IDENTIFIER.test(table) || !VALID_IDENTIFIER.test(col)) {
    throw new Error(`Invalid identifier: table="${table}", col="${col}"`);
  }
  if (!columnExists(table, col)) db.exec(`ALTER TABLE "${table}" ADD COLUMN ${col} ${def}`);
}

addCol('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
addCol('users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'locked_until', 'INTEGER');
// JWT invalidation counter: increment on password reset/change to revoke old tokens.
addCol('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0');
// email_verified defaults to 1 so existing users stay accessible; new registrations set it to 0 explicitly
addCol('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
// Email two-factor authentication stays enabled until the user opts out.
addCol('users', 'two_factor_enabled', 'INTEGER NOT NULL DEFAULT 1');
// locale defaults to en-GB (British English) for all users including existing accounts
addCol('users', 'locale', "TEXT NOT NULL DEFAULT 'en-GB'");
addCol('users', 'last_active_at', 'INTEGER');
addCol('tasks', 'due_date', 'INTEGER');
// invite_name is the auto-generated two-word CamelCase pair (e.g. FastAntelope) used for joining
addCol('groups', 'invite_name', "TEXT NOT NULL DEFAULT ''");
addCol('feedback_messages', 'status', "TEXT NOT NULL DEFAULT 'not_started'");
addCol('users', 'ics_token', 'TEXT');
addCol('tasks', 'recur_interval', 'INTEGER');
addCol('tasks', 'recur_unit', 'TEXT');
// Per-task notification preferences
// Email: master switch + per-timing flags
addCol('tasks', 'notify_email', 'INTEGER NOT NULL DEFAULT 1');
addCol('tasks', 'notify_7day', 'INTEGER NOT NULL DEFAULT 1');
addCol('tasks', 'notify_1day', 'INTEGER NOT NULL DEFAULT 1');
// notify_overdue is kept for schema compatibility but is no longer used by new tasks
addCol('tasks', 'notify_overdue', 'INTEGER NOT NULL DEFAULT 0');
addCol('tasks', 'notify_onday', 'INTEGER NOT NULL DEFAULT 1');
// Browser popup notification flags (off by default)
addCol('tasks', 'notify_popup_7day', 'INTEGER NOT NULL DEFAULT 0');
addCol('tasks', 'notify_popup_1day', 'INTEGER NOT NULL DEFAULT 0');
addCol('tasks', 'notify_popup_onday', 'INTEGER NOT NULL DEFAULT 0');
// purpose column on magic_tokens distinguishes login / verify / reset flows
addCol('magic_tokens', 'purpose', "TEXT NOT NULL DEFAULT 'login'");
// Count failed OTP submissions per session so a leaked sessionId cannot be brute-forced for the full token lifetime.
addCol('otp_tokens', 'failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
// New accounts start with gamification enabled; Profile can disable it.
addCol('users', 'gamification_enabled', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'gamification_notice_seen', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'referral_code', 'TEXT');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_unique ON users(referral_code);
  CREATE TABLE IF NOT EXISTS referrals (
    invitee_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    referrer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    credited_at INTEGER,
    CHECK (invitee_id != referrer_id)
  );
  CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer_id, credited_at);
`);

// Existing accounts keep their usual launch; registration opts new users into the guide.
addCol('users', 'onboarding_completed', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'onboarding_seen', 'INTEGER NOT NULL DEFAULT 0');
// Switch existing installations to the new default once. Later opt-outs survive restarts.
db.transaction(() => {
  const migrated = db.prepare("SELECT 1 FROM site_settings WHERE key = 'gamification_default_enabled_v1'").get();
  if (!migrated) {
    db.prepare('UPDATE users SET gamification_enabled = 1').run();
    db.prepare("INSERT INTO site_settings (key, value) VALUES ('gamification_default_enabled_v1', '1')").run();
  }
})();
// Gamification Step 1 bugfix: reliable completion timestamp and actor
// completed_at / completed_by are set when status → 'complete', cleared on revert
addCol('tasks', 'completed_at', 'INTEGER');
addCol('tasks', 'completed_by', 'TEXT');
// Gamification Step 2: streak counters carried forward through recurring spawns
addCol('tasks', 'streak_current', 'INTEGER NOT NULL DEFAULT 0');
addCol('tasks', 'streak_longest', 'INTEGER NOT NULL DEFAULT 0');
// Task start timer support: track the start timestamp and optional expiry
addCol('tasks', 'started_at', 'INTEGER');
addCol('tasks', 'time_limit_expires_at', 'INTEGER');
// streak_frozen = 1 means a Freeze has been pre-applied to protect this occurrence
addCol('tasks', 'streak_frozen', 'INTEGER NOT NULL DEFAULT 0');
// Gamification Step 2: secondary currency for purchasing Freezes
addCol('users', 'freeze_credits', 'INTEGER NOT NULL DEFAULT 0');
// Friends: each user has a short friend key they can share to be added without a QR/link
addCol('users', 'friend_key', 'TEXT');
// Gamification enhancements: groups can enable an XP multiplier feature
addCol('groups', 'gamification_enhanced', 'INTEGER NOT NULL DEFAULT 0');
// Gamification enhancements: per-task XP multiplier (applied when group has enhancements enabled)
addCol('tasks', 'xp_multiplier', 'REAL NOT NULL DEFAULT 1.0');
// Gamification enhancements: per-membership XP sharing preference (default: share)
addCol('group_members', 'xp_share', 'INTEGER NOT NULL DEFAULT 1');
// Deadline audit trail: immutable snapshot of the original due date set at creation
addCol('tasks', 'original_due_date', 'INTEGER');
// Anti-farming: set to 1 once XP has been claimed for this task to prevent re-awarding
addCol('tasks', 'xp_claimed', 'INTEGER NOT NULL DEFAULT 0');
db.transaction(() => {
  if (!columnExists('tasks', 'recurrence_spawned')) {
    addCol('tasks', 'recurrence_spawned', 'INTEGER NOT NULL DEFAULT 0');
    // Historical archived/completed occurrences already advanced their schedules.
    db.prepare("UPDATE tasks SET recurrence_spawned = 1 WHERE recur_interval IS NOT NULL AND (archived = 1 OR status = 'complete')").run();
  }
  if (!columnExists('task_subtasks', 'xp_claimed')) {
    addCol('task_subtasks', 'xp_claimed', 'INTEGER NOT NULL DEFAULT 0');
    db.prepare('UPDATE task_subtasks SET xp_claimed = 1 WHERE completed = 1').run();
  }
})();
// Arcade: token economy and digital-wellbeing daily play limit
addCol('users', 'arcade_tokens', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'daily_play_minutes', 'INTEGER NOT NULL DEFAULT 5');
addCol('users', 'arcade_pseudonym', 'TEXT');
// Sporadic Tasks: track whether task is sporadic and last completion timestamp
addCol('tasks', 'is_sporadic', 'INTEGER NOT NULL DEFAULT 0');
addCol('tasks', 'last_completed_at', 'INTEGER');
// User notification preferences: JSON string with default reminder options
addCol('users', 'notification_preferences', `TEXT NOT NULL DEFAULT '{"email":{"notify_7day":false,"notify_1day":true,"notify_onday":false},"popup":{"notify_7day":false,"notify_1day":false,"notify_onday":false}}'`);
addCol('users', 'push_notifications_enabled', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'push_reminder_time', "TEXT NOT NULL DEFAULT '09:00'");
addCol('users', 'push_time_zone', 'TEXT');
addCol('push_subscriptions', 'brand_origin', 'TEXT');
addCol('users', 'brand_origin', 'TEXT');
// Promotional email consent. Accounts start opted out; admins may opt users in
// from the Promote panel, and every promotional email includes an opt-out link.
addCol('users', 'marketing_emails_opted_out', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'marketing_opt_out_token', 'TEXT');
// Collectibles icon: optional filename of a PNG in public/collectables/ that overrides the rarity emoji
addCol('collectibles', 'icon_filename', 'TEXT');
// Long-term Goals: aspirational items that live outside the active task list until given a deadline
addCol('tasks', 'is_long_term_goal', 'INTEGER NOT NULL DEFAULT 0');
// Task type archival: soft-delete for task types (allows re-enabling if recreated)
addCol('task_types', 'archived', 'INTEGER NOT NULL DEFAULT 0');
// Personal tasks are creator-only. Remove legacy assignee rows that could have
// been left behind before group-to-personal transitions cleared assignments.
db.prepare('DELETE FROM task_assignees WHERE task_id IN (SELECT id FROM tasks WHERE group_id IS NULL)').run();
// Backfill: generate a friend_key for any user that doesn't have one yet
{
  const missingKey = db.prepare("SELECT id FROM users WHERE friend_key IS NULL OR friend_key = ''").all() as Array<{ id: string }>;
  const updateKey = db.prepare('UPDATE users SET friend_key = ? WHERE id = ?');
  for (const row of missingKey) {
    updateKey.run(generateFriendKey(), row.id);
  }
}
// Backfill opt-out tokens for promotional email links.
{
  const missingToken = db.prepare("SELECT id FROM users WHERE marketing_opt_out_token IS NULL OR marketing_opt_out_token = ''").all() as Array<{ id: string }>;
  const updateToken = db.prepare('UPDATE users SET marketing_opt_out_token = ? WHERE id = ?');
  for (const row of missingToken) {
    updateToken.run(randomUUID(), row.id);
  }
}
// Backfill existing groups: generate a proper unique invite word pair for any group that lacks one
{
  const ungrouped = db.prepare("SELECT id FROM groups WHERE invite_name = ''").all() as Array<{ id: string }>;
  const update = db.prepare('UPDATE groups SET invite_name = ? WHERE id = ?');
  for (const row of ungrouped) {
    let candidate: string;
    let attempts = 0;
    do {
      if (++attempts > 1000) throw new Error('Could not generate a unique invite_name after 1000 attempts');
      candidate = generateGroupName();
    } while (db.prepare('SELECT 1 FROM groups WHERE invite_name = ?').get(candidate));
    update.run(candidate, row.id);
  }
}

// Backfill original_due_date for tasks created before this column was added.
// Use their current due_date as a best-effort snapshot of the original deadline.
db.prepare(
  "UPDATE tasks SET original_due_date = due_date WHERE original_due_date IS NULL AND due_date IS NOT NULL"
).run();

// Ensure smtp_settings has exactly one row (singleton pattern)
const smtpRow = db.prepare('SELECT id FROM smtp_settings WHERE id = 1').get();
if (!smtpRow) {
  db.prepare(`INSERT INTO smtp_settings (id, host, port, secure, username, pass, from_addr, enabled, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    process.env.SMTP_HOST || '',
    parseInt(process.env.SMTP_PORT || '587', 10),
    process.env.SMTP_SECURE === 'true' ? 1 : 0,
    process.env.SMTP_USER || '',
    process.env.SMTP_PASS || '',
    process.env.SMTP_FROM || process.env.SMTP_USER || '',
    0,
    Date.now()
  );
}

// Migrate the original singleton without changing its saved TaskIt key pair.
const turnstileSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'turnstile_settings'").get() as { sql: string };
if (/CHECK\s*\(\s*id\s*=\s*1\s*\)/i.test(turnstileSchema.sql)) {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE turnstile_settings RENAME TO turnstile_settings_legacy;
      CREATE TABLE turnstile_settings (
        id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
        site_key TEXT NOT NULL DEFAULT '', secret_key TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO turnstile_settings SELECT id, site_key, secret_key, enabled, updated_at FROM turnstile_settings_legacy;
      DROP TABLE turnstile_settings_legacy;
    `);
  })();
}

// TaskIt retains the existing environment names and any saved configuration.
const turnstileRow = db.prepare('SELECT id FROM turnstile_settings WHERE id = 1').get();
if (!turnstileRow) {
  db.prepare(`INSERT INTO turnstile_settings (id, site_key, secret_key, enabled, updated_at)
    VALUES (1, ?, ?, ?, ?)`).run(
    process.env.TURNSTILE_SITE_KEY || TURNSTILE_PROFILES.taskit.siteKey,
    process.env.TURNSTILE_SECRET_KEY || '',
    process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY ? 1 : 0,
    Date.now()
  );
}

// TaskWhack never inherits TaskIt's secret. Until its own secret is entered,
// registration fails closed; an administrator can explicitly disable CAPTCHA.
db.prepare(`INSERT OR IGNORE INTO turnstile_settings (id, site_key, secret_key, enabled, updated_at)
  VALUES (2, ?, ?, 1, ?)`).run(
  process.env.TASKWHACK_TURNSTILE_SITE_KEY || TURNSTILE_PROFILES.taskwhack.siteKey,
  process.env.TASKWHACK_TURNSTILE_SECRET_KEY || '', Date.now()
);

// Ensure vapid_settings has exactly one row (singleton pattern)
const vapidRow = db.prepare('SELECT id FROM vapid_settings WHERE id = 1').get();
if (!vapidRow) {
  const vapidSubjectFallback = (() => {
    if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
    if (process.env.BASE_URL) {
      try { return `mailto:admin@${new URL(process.env.BASE_URL).hostname}`; } catch { /* ignore */ }
    }
    return 'mailto:admin@localhost';
  })();
  db.prepare(`INSERT INTO vapid_settings (id, public_key, private_key, subject, updated_at)
    VALUES (1, ?, ?, ?, ?)`).run(
    process.env.VAPID_PUBLIC_KEY || '',
    process.env.VAPID_PRIVATE_KEY || '',
    vapidSubjectFallback,
    Date.now()
  );
}

// Seed default task types if not present
const defaultTypes = [
  'Urgent', 'Routine', 'Hobby', 'Household',
  'Kids', 'Financial', 'Vehicle', 'Leisure',
];

const countRow = db.prepare('SELECT COUNT(*) as cnt FROM task_types WHERE group_id IS NULL').get() as { cnt: number };

if (countRow.cnt === 0) {
  const insert = db.prepare(
    'INSERT INTO task_types (id, name, group_id, created_by, created_at) VALUES (?, ?, NULL, NULL, ?)'
  );
  const now = Date.now();
  for (const name of defaultTypes) {
    insert.run(randomUUID(), name, now);
  }
}

// Seed achievements catalogue using INSERT OR IGNORE so the block is idempotent:
// adding new achievements to the array will seed them on the next server start
// even when existing rows are already present. Idempotency relies on the UNIQUE
// constraint on `key` — the random UUID is only stored on the first INSERT;
// subsequent restarts will generate different UUIDs but the INSERT is silently
// ignored because the key already exists.
{
  const insertAchievement = db.prepare(
    'INSERT OR IGNORE INTO achievements (id, key, name, description, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const now = Date.now();
  const defaultAchievements: Array<{ key: string; name: string; description: string }> = [
    // Task completion milestones
    { key: 'first_task',        name: 'First Steps',         description: 'Complete your first task.' },
    { key: 'task_10',           name: 'Getting Started',     description: 'Complete 10 tasks.' },
    { key: 'task_50',           name: 'On a Roll',           description: 'Complete 50 tasks.' },
    { key: 'task_100',          name: 'Centurion',           description: 'Complete 100 tasks.' },
    { key: 'task_500',          name: 'Task Master',         description: 'Complete 500 tasks.' },
    // Verified referral milestones
    { key: 'referral_1', name: 'First Invite', description: 'Invite 1 person who signs up and verifies their email.' },
    { key: 'referral_5', name: 'Growing Circle', description: 'Invite 5 people who sign up and verify their email.' },
    { key: 'referral_10', name: 'Community Builder', description: 'Invite 10 people who sign up and verify their email.' },
    // Quality / detail
    { key: 'detail_oriented',   name: 'Detail Oriented',     description: 'Add 50 progress notes across all tasks.' },
    { key: 'early_bird',        name: 'Early Bird',          description: 'Complete 10 tasks before their due date.' },
    { key: 'type_explorer',     name: 'Type Explorer',       description: 'Complete tasks across 5 different task types.' },
    // Skill tree
    { key: 'skill_level_5',     name: 'Specialist',          description: 'Reach level 5 in any skill.' },
    { key: 'skill_level_10',    name: 'Master of the Craft', description: 'Reach level 10 in any skill.' },
    // Streak system (Step 2)
    { key: 'streak_3',          name: 'Hat Trick',           description: 'Complete a recurring task on time 3 times in a row.' },
    { key: 'streak_7',          name: 'Lucky Streak',        description: 'Maintain a recurring task streak of 7.' },
    { key: 'streak_30',         name: 'Unstoppable',         description: 'Maintain a recurring task streak of 30.' },
  ];
  for (const a of defaultAchievements) {
    // Use the achievement key directly as the ID — it is already globally unique
    // (enforced by the UNIQUE constraint on the key column), human-readable in
    // foreign key lookups, and deterministic across server restarts so the same
    // row is never duplicated or double-inserted.
    insertAchievement.run(a.key, a.key, a.name, a.description, now);
  }
}

// Seed default XP events using INSERT OR IGNORE so existing admin-configured values are preserved
{
  const insertXpEvent = db.prepare(
    'INSERT OR IGNORE INTO xp_events (key, name, description, xp_value, enabled, updated_at) VALUES (?, ?, ?, ?, 1, ?)'
  );
  const now = Date.now();
  const defaultXpEvents: Array<{ key: string; name: string; description: string; xp_value: number }> = [
    { key: 'signup',            name: 'Sign Up',             description: 'Award XP when a user registers for the app.',              xp_value: 100 },
    { key: 'create_task',       name: 'Create Task',         description: 'Award XP when a user creates a new task.',                 xp_value: 10  },
    { key: 'create_group',      name: 'Create Group',        description: 'Award XP when a user creates a new group.',                xp_value: 25  },
    { key: 'send_app_invite',   name: 'Send App Invite',     description: 'Award XP when a user generates a friend invite link.',     xp_value: 15  },
    { key: 'send_group_invite', name: 'Send Group Invite',   description: 'Award XP when a user sends or generates a group invite.',  xp_value: 15  },
    { key: 'complete_task',     name: 'Complete Task',       description: 'Base XP awarded per task completion (before multiplier).', xp_value: 50  },
    { key: 'recycle_drop',      name: 'Recycle Drop',        description: 'Consolation XP awarded when a user recycles a pending loot drop.', xp_value: 15 },
    { key: 'complete_subtask',  name: 'Complete Sub-task',   description: 'XP awarded each time a sub-task checklist item is ticked off.',     xp_value: 5  },
  ];
  for (const e of defaultXpEvents) {
    insertXpEvent.run(e.key, e.name, e.description, e.xp_value, now);
  }
}

// Alexa account linking uses opaque, independently revocable OAuth credentials.
db.exec(`
  CREATE TABLE IF NOT EXISTS alexa_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0,
    skill_id TEXT NOT NULL DEFAULT '', client_id TEXT NOT NULL DEFAULT 'taskwhack-alexa',
    client_secret TEXT NOT NULL DEFAULT '', redirect_uris TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO alexa_settings (id) VALUES (1);
  CREATE TABLE IF NOT EXISTS alexa_link_diagnostics (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, reason TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alexa_link_requests (
    id TEXT PRIMARY KEY, redirect_uri TEXT NOT NULL, state TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alexa_oauth_codes (
    code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL, token_version INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alexa_oauth_grants (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_version INTEGER NOT NULL, access_hash TEXT UNIQUE NOT NULL,
    refresh_hash TEXT UNIQUE NOT NULL, access_expires_at INTEGER NOT NULL,
    refresh_expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS alexa_grants_user ON alexa_oauth_grants(user_id);
  CREATE TABLE IF NOT EXISTS alexa_dialogues (
    session_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    state TEXT NOT NULL, expires_at INTEGER NOT NULL, in_flight TEXT,
    PRIMARY KEY (session_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS alexa_requests (
    request_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    result TEXT, expires_at INTEGER NOT NULL
  );
`);

// New Amazon credentials are separate from TaskWhack's account-linking client.
for (const column of ['amazon_client_id', 'amazon_client_secret']) {
  const columns = db.prepare('PRAGMA table_info(alexa_settings)').all() as { name: string }[];
  if (!columns.some(c => c.name === column)) db.exec(`ALTER TABLE alexa_settings ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
}
installAlexaReminderSchema(db);

export default db;
