import type Database from 'better-sqlite3-multiple-ciphers';

export function installAlexaReminderSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS alexa_amazon_credentials (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      sealed TEXT NOT NULL, expires_at INTEGER NOT NULL, generation TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alexa_reminder_links (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL, predecessor_id TEXT, amazon_user_id TEXT NOT NULL,
      region TEXT NOT NULL, alert_token TEXT, local_time TEXT NOT NULL, time_zone TEXT NOT NULL,
      locale TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, future INTEGER NOT NULL DEFAULT 0,
      cancelled INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', applied TEXT, sent TEXT,
      event_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      UNIQUE(user_id, task_id)
    );
    CREATE TABLE IF NOT EXISTS alexa_reminder_jobs (
      link_id TEXT PRIMARY KEY REFERENCES alexa_reminder_links(id) ON DELETE CASCADE,
      attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS alexa_reminder_task ON alexa_reminder_links(task_id);
    CREATE INDEX IF NOT EXISTS alexa_reminder_due ON alexa_reminder_jobs(next_at, lease_until);
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_link_changed AFTER UPDATE OF version ON alexa_reminder_links
    BEGIN
      INSERT INTO alexa_reminder_jobs(link_id) VALUES(NEW.id)
        ON CONFLICT(link_id) DO UPDATE SET attempts=0, next_at=0;
    END;
  `);
  // Database triggers make enqueueing atomic with every shared web/voice write,
  // including bulk deletes and membership changes. They never perform network I/O.
  const queue = (where: string) => `UPDATE alexa_reminder_links SET version=version+1 WHERE ${where};`;
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_task_changed AFTER UPDATE OF title,due_date,status,archived,group_id,created_by,is_sporadic,is_long_term_goal ON tasks
    BEGIN ${queue('task_id=NEW.id AND enabled=1')} END;
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_task_deleted BEFORE DELETE ON tasks
    BEGIN ${queue('task_id=OLD.id AND enabled=1')} END;
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_assignee_deleted AFTER DELETE ON task_assignees
    BEGIN ${queue('task_id=OLD.task_id AND user_id=OLD.user_id AND enabled=1')} END;
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_member_deleted AFTER DELETE ON group_members
    BEGIN ${queue('user_id=OLD.user_id AND enabled=1')} END;
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_user_changed AFTER UPDATE OF token_version,email_verified,locked_until ON users
    BEGIN ${queue('user_id=NEW.id AND enabled=1')} END;
    CREATE TRIGGER IF NOT EXISTS alexa_reminder_grant_deleted AFTER DELETE ON alexa_oauth_grants
    BEGIN ${queue('user_id=OLD.user_id AND enabled=1')} END;
  `);
}
