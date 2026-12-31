import { disconnectAmazonReminders } from '../services/alexa-reminders';
import { getBaseUrl, getBrand } from '../branding';
import { verifyTurnstileToken } from '../services/turnstile';
import { TURNSTILE_PROFILES, expectedTurnstileHostname } from '../turnstile-profiles';
import { Router, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import webpush from 'web-push';
import { authMiddleware } from '../middleware/auth';
import { adminMiddleware } from '../middleware/admin';
import db from '../db';
import { ADMIN_EMAIL } from '../config';
import { getVapidFromDb, reconfigureWebpush } from '../webpush-config';
import { routeParam } from '../http';
import { listGameFiles, resolveGameScript, withGameRevisions, GAMES_PUBLIC_DIR } from '../services/arcade-games';
import { sendPromotionalEmail } from '../services/mail';
import backupRoutes from './backups';
import { alexaConfig, publicAlexaSettings, saveAlexaSettings } from '../services/alexa-settings';
import { recentAlexaLinkDiagnostics } from '../services/alexa-link-diagnostics';

/** Absolute path to the server-side PNG icons directory. */
const COLLECTABLES_DIR = path.resolve(__dirname, '..', '..', '..', 'public', 'collectables');

/**
 * Validates that an icon filename is safe to store and serve.
 *
 * Accepts two formats:
 *  - Flat file:      `photo.png`   (alphanumerics, hyphens, underscores, .png extension)
 *  - Subfolder file: `avian-friends/photo.png`  (one level of kebab-case subfolder only)
 *
 * Rules applied to both formats:
 *  - Must be a non-empty string
 *  - Must end with `.png` (case-insensitive)
 *  - Must not contain `..` or backslashes
 *  - The resolved path must be strictly inside the collectables directory
 *  - The file must actually exist
 *
 * Returns the normalised path on success, or null on failure.
 */
function validateIconFilename(raw: unknown): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.includes('..') || trimmed.includes('\\')) return null;

  const parts = trimmed.split('/');
  if (parts.length === 1) {
    // Flat file: must match safe filename pattern
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_\-]*\.png$/i.test(parts[0])) return null;
  } else if (parts.length === 2) {
    // One subfolder level: subfolder must be kebab-case, filename must be safe
    if (!/^[a-z0-9][a-z0-9-]*$/.test(parts[0])) return null;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_\-]*\.png$/i.test(parts[1])) return null;
  } else {
    return null;
  }

  // Verify the resolved path is strictly inside the collectables directory
  const resolved = path.join(COLLECTABLES_DIR, ...parts);
  if (!resolved.startsWith(COLLECTABLES_DIR + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return trimmed;
}

function validateArcadeScriptPath(raw: unknown, allowEmpty = true): string | null {
  if ((raw === null || raw === undefined || raw === '') && allowEmpty) return '';
  if (typeof raw !== 'string') return null;
  return resolveGameScript(raw.trim()) ? raw.trim() : null;
}

interface ArcadeGamePayload {
  title?: string;
  subtitle?: string;
  icon?: string;
  scriptPath?: string | null;
  sortOrder?: number;
  enabled?: number;
  error?: string;
}

function normaliseArcadeGamePayload(body: Request['body'], partial = false): ArcadeGamePayload {
  const out: ArcadeGamePayload = {};

  if (!partial || body.title !== undefined) {
    if (!body.title || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 100) {
      return { error: 'title is required and must be 1-100 characters' };
    }
    out.title = body.title.trim();
  }
  if (!partial || body.subtitle !== undefined) {
    if (!body.subtitle || typeof body.subtitle !== 'string' || !body.subtitle.trim() || body.subtitle.length > 255) {
      return { error: 'subtitle is required and must be 1-255 characters' };
    }
    out.subtitle = body.subtitle.trim();
  }
  if (!partial || body.icon !== undefined) {
    const icon = typeof body.icon === 'string' ? body.icon.trim() : '🎮';
    const uploadedIcon = /^\/games\/icons\/[a-f0-9-]+\.png$/.test(icon);
    let validUploadedIcon = false;
    if (uploadedIcon) {
      const file = path.join(GAMES_PUBLIC_DIR, 'icons', path.basename(icon));
      try {
        validUploadedIcon = fs.statSync(file).isFile() && fs.realpathSync(file).startsWith(fs.realpathSync(GAMES_PUBLIC_DIR) + path.sep);
      } catch { /* An absent or invalid icon is rejected below. */ }
    }
    if ((uploadedIcon && !validUploadedIcon) || (icon.startsWith('/') && !uploadedIcon)) {
      return { error: 'Upload a valid PNG game icon' };
    }
    out.icon = uploadedIcon ? icon : '🎮';
  }
  if (!partial || body.scriptPath !== undefined) {
    const scriptPath = validateArcadeScriptPath(body.scriptPath, true);
    if (scriptPath === null) {
      return { error: 'scriptPath must be an existing .js file under /games/' };
    }
    out.scriptPath = scriptPath || null;
  }
  if (!partial || body.sortOrder !== undefined) {
    const sortOrder = parseInt(String(body.sortOrder), 10);
    if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) {
      return { error: 'sortOrder must be an integer between 1 and 999' };
    }
    out.sortOrder = sortOrder;
  }
  if (!partial || body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean' && body.enabled !== 0 && body.enabled !== 1) {
      return { error: 'enabled must be a boolean' };
    }
    out.enabled = (body.enabled === false || body.enabled === 0) ? 0 : 1;
  }

  return out;
}

const router = Router();

router.use(authMiddleware, adminMiddleware);
router.use('/backups', backupRoutes);

router.get('/alexa', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...publicAlexaSettings(), diagnostics: recentAlexaLinkDiagnostics() });
});

// Called only when an administrator explicitly reveals the saved secret.
// Routine settings reads and save responses continue to omit it.
router.get('/alexa/client-secret', (_req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.json({ clientSecret: alexaConfig().clientSecret });
});

router.put('/alexa', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json({ ...saveAlexaSettings(req.body), diagnostics: recentAlexaLinkDiagnostics() }); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid Alexa settings.' }); }
});

interface SmtpSettings {
  id: number;
  host: string;
  port: number;
  secure: number;
  username: string;
  pass: string;
  from_addr: string;
  enabled: number;
  updated_at: number;
}

router.get('/smtp', (_req: Request, res: Response): void => {
  const row = db.prepare('SELECT id, host, port, secure, username, from_addr, enabled, updated_at FROM smtp_settings WHERE id = 1').get() as Omit<SmtpSettings, 'pass'> | undefined;
  if (!row) {
    res.status(404).json({ error: 'SMTP settings not found' });
    return;
  }
  const vapid = getVapidFromDb();
  res.json({
    ...row,
    vapid: {
      publicKey: vapid.publicKey,
      subject: vapid.subject,
      privateKeyConfigured: !!vapid.privateKey,
    },
  });
});

router.put('/smtp', (req: Request, res: Response): void => {
  const { host, port, secure, user: username, pass, from_addr, enabled } = req.body;

  const current = db.prepare('SELECT pass FROM smtp_settings WHERE id = 1').get() as { pass: string } | undefined;
  const existingPass = current?.pass || '';
  const newPass = typeof pass === 'string' && pass.length > 0 ? pass : existingPass;

  db.prepare(`
    UPDATE smtp_settings
    SET host = ?, port = ?, secure = ?, username = ?, pass = ?, from_addr = ?, enabled = ?, updated_at = ?
    WHERE id = 1
  `).run(
    host || '',
    port != null ? parseInt(String(port), 10) : 587,
    secure ? 1 : 0,
    username || '',
    newPass,
    from_addr || '',
    enabled ? 1 : 0,
    Date.now()
  );

  res.json({ message: 'SMTP settings updated' });
});

// ─── VAPID (Web Push) settings ────────────────────────────────────────────────

// Base64url pattern — used to sanity-check VAPID key material.
// VAPID public keys are uncompressed P-256 EC points (65 bytes) → ~88 base64url chars.
// VAPID private keys are 32-byte scalars → ~43 base64url chars.
// Allow a small range around the expected lengths to accommodate padding variants.
const VAPID_KEY_RE = /^[A-Za-z0-9\-_]+=*$/;
const VAPID_PUBLIC_KEY_MIN = 80;
const VAPID_PUBLIC_KEY_MAX = 100;
const VAPID_PRIVATE_KEY_MIN = 38;
const VAPID_PRIVATE_KEY_MAX = 50;

router.get('/vapid', (_req: Request, res: Response): void => {
  const vapid = getVapidFromDb();
  res.json({
    publicKey: vapid.publicKey,
    subject: vapid.subject,
    privateKeyConfigured: !!vapid.privateKey,
  });
});

router.put('/vapid', (req: Request, res: Response): void => {
  const { publicKey, privateKey, subject } = req.body as {
    publicKey?: string;
    privateKey?: string;
    subject?: string;
  };

  // Validate subject: must be a mailto: URI with a plausible email, or a valid https:// URL.
  if (typeof subject === 'string' && subject.trim() !== '') {
    const s = subject.trim();
    const mailtoMatch = s.match(/^mailto:([^\s]+)$/i);
    if (mailtoMatch) {
      // Basic email sanity: must contain exactly one @ with non-empty parts before and after,
      // and a dot somewhere in the domain. Checked without nested quantifiers to avoid ReDoS.
      const email = mailtoMatch[1];
      const atIdx = email.indexOf('@');
      const dotIdx = email.lastIndexOf('.');
      if (atIdx <= 0 || atIdx !== email.lastIndexOf('@') || dotIdx <= atIdx + 1 || dotIdx >= email.length - 1) {
        res.status(400).json({ error: 'subject mailto: URI must contain a valid email address' });
        return;
      }
    } else {
      try {
        const url = new URL(s);
        if (url.protocol !== 'https:') {
          res.status(400).json({ error: 'subject must be a mailto: URI or an https:// URL' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'subject must be a mailto: URI or a valid https:// URL' });
        return;
      }
    }
  }

  // Validate key material when provided
  if (typeof publicKey === 'string' && publicKey.trim() !== '') {
    const k = publicKey.trim();
    if (!VAPID_KEY_RE.test(k) || k.length < VAPID_PUBLIC_KEY_MIN || k.length > VAPID_PUBLIC_KEY_MAX) {
      res.status(400).json({ error: 'Invalid VAPID public key format or length' });
      return;
    }
  }
  if (typeof privateKey === 'string' && privateKey.trim() !== '') {
    const k = privateKey.trim();
    if (!VAPID_KEY_RE.test(k) || k.length < VAPID_PRIVATE_KEY_MIN || k.length > VAPID_PRIVATE_KEY_MAX) {
      res.status(400).json({ error: 'Invalid VAPID private key format or length' });
      return;
    }
  }

  // Load existing values so blank fields keep the current value
  const current = db.prepare('SELECT public_key, private_key, subject FROM vapid_settings WHERE id = 1').get() as
    | { public_key: string; private_key: string; subject: string }
    | undefined;

  const newPublicKey = (typeof publicKey === 'string' && publicKey.trim() !== '') ? publicKey.trim() : (current?.public_key || '');
  const newPrivateKey = (typeof privateKey === 'string' && privateKey.trim() !== '') ? privateKey.trim() : (current?.private_key || '');
  const newSubject = (typeof subject === 'string' && subject.trim() !== '') ? subject.trim() : (current?.subject || '');

  // WARNING: The private key is stored in plaintext in the database.
  // You MUST enable DB_ENCRYPTION_KEY in your .env (SQLCipher full-file encryption)
  // to protect this key material at rest in production deployments.
  db.prepare('UPDATE vapid_settings SET public_key = ?, private_key = ?, subject = ?, updated_at = ? WHERE id = 1')
    .run(newPublicKey, newPrivateKey, newSubject, Date.now());

  // Re-apply VAPID details to the web-push library so new keys take effect immediately
  reconfigureWebpush();

  res.json({ message: 'VAPID settings updated' });
});

// GET /admin/vapid/generate — generate a fresh VAPID key pair (does NOT save automatically)
router.get('/vapid/generate', (_req: Request, res: Response): void => {
  const keys = webpush.generateVAPIDKeys();
  res.json({ publicKey: keys.publicKey, privateKey: keys.privateKey });
});
// The "original admin" is the user matched by ADMIN_EMAIL (if configured) OR
// the first-ever registered user (lowest created_at across all users).
// This user can never be demoted via the admin panel.
//
// The result is computed lazily and then cached — the founding admin never
// changes, so a one-time lookup is sufficient for the lifetime of the process.
let _originalAdminId: string | null | undefined = undefined; // undefined = not yet resolved

function getOriginalAdminId(): string | null {
  if (_originalAdminId !== undefined) return _originalAdminId;

  // Prefer the explicitly configured ADMIN_EMAIL
  if (ADMIN_EMAIL) {
    const row = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE LIMIT 1').get(ADMIN_EMAIL) as { id: string } | undefined;
    if (row) {
      _originalAdminId = row.id;
      return _originalAdminId;
    }
  }

  // Fall back to the first-ever registered user
  const first = db.prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1').get() as { id: string } | undefined;
  _originalAdminId = first ? first.id : null;
  return _originalAdminId;
}

function isOriginalAdmin(userId: string): boolean {
  const oid = getOriginalAdminId();
  return oid !== null && oid === userId;
}

function deleteUserAccount(userId: string): void {
  const deleteInOrder = db.transaction(() => {
    const deletedGroupIds = new Set<string>();
    const deleteGroup = (groupId: string): void => {
      db.prepare('DELETE FROM task_reminders_sent WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM task_push_reminders_sent WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM task_notes WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM task_history WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM task_subtasks WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM task_assignees WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)').run(groupId);
      db.prepare('DELETE FROM tasks WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM group_invites WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM task_types WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
      deletedGroupIds.add(groupId);
    };

    db.prepare('DELETE FROM task_reminders_sent WHERE task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId);
    db.prepare('DELETE FROM task_push_reminders_sent WHERE user_id = ? OR task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId, userId);
    db.prepare('DELETE FROM task_notes WHERE user_id = ? OR task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId, userId);
    db.prepare('DELETE FROM task_history WHERE user_id = ? OR task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId, userId);
    db.prepare('DELETE FROM task_subtasks WHERE task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId);
    db.prepare('UPDATE task_subtasks SET completed_by = NULL WHERE completed_by = ?').run(userId);
    db.prepare('DELETE FROM task_assignees WHERE user_id = ? OR task_id IN (SELECT id FROM tasks WHERE created_by = ?)').run(userId, userId);
    db.prepare('DELETE FROM tasks WHERE created_by = ?').run(userId);
    db.prepare('DELETE FROM group_invites WHERE created_by = ?').run(userId);

    const ownedGroups = db.prepare('SELECT id FROM groups WHERE created_by = ?').all(userId) as Array<{ id: string }>;
    for (const group of ownedGroups) {
      const replacementAdmin = db.prepare(
        "SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ? AND role = 'admin' ORDER BY joined_at ASC LIMIT 1"
      ).get(group.id, userId) as { user_id: string } | undefined;

      if (replacementAdmin) {
        db.prepare('UPDATE groups SET created_by = ? WHERE id = ?').run(replacementAdmin.user_id, group.id);
        continue;
      }

      deleteGroup(group.id);
    }

    const adminGroups = db.prepare(
      "SELECT group_id FROM group_members WHERE user_id = ? AND role = 'admin'"
    ).all(userId) as Array<{ group_id: string }>;
    for (const membership of adminGroups) {
      if (deletedGroupIds.has(membership.group_id)) continue;
      const otherAdmins = db.prepare(
        "SELECT 1 FROM group_members WHERE group_id = ? AND user_id != ? AND role = 'admin'"
      ).get(membership.group_id, userId);
      if (!otherAdmins) deleteGroup(membership.group_id);
    }

    db.prepare('DELETE FROM group_members WHERE user_id = ?').run(userId);
    db.prepare('UPDATE task_types SET created_by = NULL WHERE created_by = ?').run(userId);
    db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?').run(userId, userId);
    db.prepare('DELETE FROM user_reports WHERE reporter_id = ? OR reported_id = ?').run(userId, userId);
    db.prepare('DELETE FROM user_friends WHERE user_id = ? OR friend_id = ?').run(userId, userId);
    db.prepare('DELETE FROM friend_invites WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM otp_tokens WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM magic_tokens WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM feedback_messages WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_alerts WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_skills WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_achievements WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_inventory WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM arcade_high_scores WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  });

  deleteInOrder();
}

// ─── Users ────────────────────────────────────────────────────────────────────

router.get('/users', (_req: Request, res: Response): void => {
  const now = Date.now();
  // Show the Users tab in most-recently-seen order, with accounts that have
  // never authenticated sorted after users with activity.
  const users = db.prepare(
    `SELECT id, username, email, role, failed_logins, locked_until, created_at, last_active_at,
            marketing_emails_opted_out
     FROM users
     ORDER BY last_active_at IS NULL ASC, last_active_at DESC, created_at DESC`
  ).all() as Array<{
    id: string;
    username: string;
    email: string;
    role: string;
    failed_logins: number;
    locked_until: number | null;
    created_at: number;
    last_active_at: number | null;
    marketing_emails_opted_out: number;
  }>;

  // Open (unresolved) report counts per reported user
  const reportCounts = db.prepare(`
    SELECT reported_id AS user_id, COUNT(*) AS cnt
    FROM user_reports
    WHERE resolved = 0
    GROUP BY reported_id
  `).all() as Array<{ user_id: string; cnt: number }>;
  const reportMap = new Map(reportCounts.map(r => [r.user_id, r.cnt]));

  const result = users.map(u => ({
    ...u,
    is_locked: u.locked_until != null && u.locked_until > now,
    open_reports: reportMap.get(u.id) ?? 0,
    is_original_admin: isOriginalAdmin(u.id),
    marketing_emails_opted_out: u.marketing_emails_opted_out === 1,
  }));

  res.json(result);
});

router.get('/locked', (_req: Request, res: Response): void => {
  const now = Date.now();
  const users = db.prepare(
    'SELECT id, username, email, role, failed_logins, locked_until, created_at FROM users WHERE locked_until > ? ORDER BY locked_until ASC'
  ).all(now);
  res.json(users);
});

router.post('/users/:id/unlock', (req: Request, res: Response): void => {
  const userId = routeParam(req.params.id);
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(userId);
  res.json({ message: 'Account unlocked' });
});

router.put('/users/:id/role', (req: Request, res: Response): void => {
  const targetId = routeParam(req.params.id);
  const requesterId = req.user!.id;
  const { role } = req.body;

  if (targetId === requesterId) {
    res.status(400).json({ error: 'Cannot change your own role' });
    return;
  }

  if (role !== 'admin' && role !== 'user') {
    res.status(400).json({ error: 'role must be "admin" or "user"' });
    return;
  }

  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId) as { id: string; role: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  // Prevent demotion of the original (founding) admin
  if (role === 'user' && isOriginalAdmin(targetId)) {
    res.status(403).json({ error: 'The original site administrator cannot be demoted' });
    return;
  }

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetId);
  res.json({ message: 'Role updated' });
});

router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
  const targetId = routeParam(req.params.id);
  const requesterId = req.user!.id;

  if (targetId === requesterId) {
    res.status(400).json({ error: 'Cannot delete your own account from the admin panel' });
    return;
  }

  const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId) as { id: string; username: string; role: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  if (target.role === 'admin') {
    res.status(403).json({ error: 'Admin accounts cannot be deleted from this panel' });
    return;
  }

  await disconnectAmazonReminders(targetId);
  deleteUserAccount(targetId);
  res.json({ message: 'User deleted', username: target.username });
});

router.patch('/users/:id/promotional-email', (req: Request, res: Response): void => {
  const userId = routeParam(req.params.id);
  const receivesEmail = req.body?.receivesEmail === true;
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  db.prepare(`
    UPDATE users
    SET marketing_emails_opted_out = ?,
        marketing_opt_out_token = COALESCE(NULLIF(marketing_opt_out_token, ''), ?)
    WHERE id = ?
  `).run(receivesEmail ? 0 : 1, randomUUID(), userId);

  res.json({ message: receivesEmail ? 'Promotional email enabled' : 'Promotional email disabled' });
});

router.post('/promote/send', async (req: Request, res: Response): Promise<void> => {
  const brand = getBrand(req);
  const baseUrl = getBaseUrl(req);
  const subject = typeof req.body?.subject === 'string' && req.body.subject.trim()
    ? req.body.subject.trim()
    : brand.name;
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const userIds = Array.isArray(req.body?.userIds)
    ? req.body.userIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim() !== '')
    : [];

  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to send promotional emails.' });
    return;
  }
  if (subject.length > 160) {
    res.status(400).json({ error: 'Subject must be 160 characters or fewer' });
    return;
  }
  if (message.length > 5000) {
    res.status(400).json({ error: 'Message must be 5000 characters or fewer' });
    return;
  }
  if (userIds.length === 0) {
    res.status(400).json({ error: 'Select at least one opted-in user to email' });
    return;
  }

  const uniqueIds = Array.from(new Set(userIds));
  const getUser = db.prepare(`
    SELECT id, email, marketing_emails_opted_out, marketing_opt_out_token
    FROM users
    WHERE id = ?
  `);
  const ensureToken = db.prepare('UPDATE users SET marketing_opt_out_token = ? WHERE id = ?');
  const privacyUrl = `${baseUrl}/privacy-policy.html`;
  let sent = 0;
  let skippedOptedOut = 0;
  const failures: Array<{ id: string; email?: string; error: string }> = [];

  for (const id of uniqueIds) {
    const user = getUser.get(id) as { id: string; email: string; marketing_emails_opted_out: number; marketing_opt_out_token: string | null } | undefined;
    if (!user) continue;
    if (user.marketing_emails_opted_out === 1) {
      skippedOptedOut++;
      continue;
    }

    let token = user.marketing_opt_out_token;
    if (!token) {
      token = randomUUID();
      ensureToken.run(token, user.id);
    }
    const optOutUrl = `${baseUrl}/api/promote/opt-out/${encodeURIComponent(token)}`;

    try {
      await sendPromotionalEmail(user.email, subject, message, optOutUrl, privacyUrl, brand);
      sent++;
    } catch (err) {
      failures.push({ id: user.id, email: user.email, error: (err as Error).message || 'Send failed' });
    }
  }

  res.json({ sent, skippedOptedOut, failures });
});

router.get('/reports', (_req: Request, res: Response): void => {
  const reports = db.prepare(`
    SELECT
      r.id, r.reason, r.created_at, r.resolved,
      reporter.username AS reporter_username,
      reporter.email AS reporter_email,
      reported.username AS reported_username,
      reported.email AS reported_email
    FROM user_reports r
    JOIN users reporter ON reporter.id = r.reporter_id
    JOIN users reported ON reported.id = r.reported_id
    ORDER BY r.created_at DESC
  `).all();
  res.json(reports);
});

router.put('/reports/:id/resolve', (req: Request, res: Response): void => {
  const reportId = routeParam(req.params.id);
  const report = db.prepare('SELECT id FROM user_reports WHERE id = ?').get(reportId);
  if (!report) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }
  db.prepare('UPDATE user_reports SET resolved = 1 WHERE id = ?').run(reportId);
  res.json({ message: 'Report resolved' });
});

router.get('/stats', (_req: Request, res: Response): void => {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayMs = todayStart.getTime();
  const totalUsers = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
  const activeToday = (db.prepare('SELECT COUNT(*) as cnt FROM users WHERE last_active_at >= ?').get(todayMs) as { cnt: number }).cnt;
  const totalTasks = (db.prepare('SELECT COUNT(*) as cnt FROM tasks').get() as { cnt: number }).cnt;
  const tasksToday = (db.prepare('SELECT COUNT(*) as cnt FROM tasks WHERE created_at >= ?').get(todayMs) as { cnt: number }).cnt;
  res.json({ totalUsers, activeToday, totalTasks, tasksToday });
});

router.get('/feedback', (_req: Request, res: Response): void => {
  const rows = db.prepare(`
    SELECT f.id, f.subject, f.message, f.contact_ok, f.status, f.read_at, f.created_at,
           u.username, u.email
    FROM feedback_messages f
    JOIN users u ON u.id = f.user_id
    ORDER BY f.created_at DESC
  `).all();
  res.json(rows);
});

router.put('/feedback/:id/read', (req: Request, res: Response): void => {
  const fbId = routeParam(req.params.id);
  const row = db.prepare('SELECT id FROM feedback_messages WHERE id = ?').get(fbId);
  if (!row) { res.status(404).json({ error: 'Feedback not found' }); return; }
  db.prepare('UPDATE feedback_messages SET read_at = ? WHERE id = ?').run(Date.now(), fbId);
  res.json({ message: 'Marked as read' });
});

router.patch('/feedback/:id/status', (req: Request, res: Response): void => {
  const fbId = routeParam(req.params.id);
  const { status } = req.body;
  const VALID_STATUSES = new Set(['not_started', 'in_progress', 'completed', 'archived']);
  if (!status || !VALID_STATUSES.has(status)) {
    res.status(400).json({ error: 'status must be one of: not_started, in_progress, completed, archived' });
    return;
  }
  const row = db.prepare('SELECT id FROM feedback_messages WHERE id = ?').get(fbId);
  if (!row) { res.status(404).json({ error: 'Feedback not found' }); return; }
  const now = Date.now();
  if (status !== 'not_started') {
    db.prepare('UPDATE feedback_messages SET status = ?, read_at = COALESCE(read_at, ?) WHERE id = ?').run(status, now, fbId);
  } else {
    db.prepare('UPDATE feedback_messages SET status = ?, read_at = NULL WHERE id = ?').run(status, fbId);
  }
  res.json({ message: 'Status updated' });
});

router.post('/feedback/:id/reply', (req: Request, res: Response): void => {
  const fbId = routeParam(req.params.id);
  const { message } = req.body;

  if (!message || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'message is required' });
    return;
  }

  if (message.length > 5000) {
    res.status(400).json({ error: 'message must not exceed 5000 characters' });
    return;
  }

  const fb = db.prepare('SELECT id, user_id FROM feedback_messages WHERE id = ?').get(fbId) as
    | { id: string; user_id: string }
    | undefined;

  if (!fb) { res.status(404).json({ error: 'Feedback not found' }); return; }

  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    'INSERT INTO user_alerts (id, user_id, message, created_at) VALUES (?, ?, ?, ?)'
  ).run(id, fb.user_id, message.trim(), now);

  res.status(201).json({ message: 'Alert sent to user' });
});

// GET /api/admin/xp-events — list all configurable XP events
router.get('/xp-events', (_req: Request, res: Response): void => {
  const rows = db.prepare(
    'SELECT key, name, description, xp_value, enabled, updated_at FROM xp_events ORDER BY key ASC'
  ).all();
  res.json(rows);
});

// PATCH /api/admin/xp-events/:key — update the XP value or enabled flag for an event
router.patch('/xp-events/:key', (req: Request, res: Response): void => {
  const key = routeParam(req.params.key);
  const { xp_value, enabled } = req.body;

  const row = db.prepare('SELECT key FROM xp_events WHERE key = ?').get(key);
  if (!row) {
    res.status(404).json({ error: 'XP event not found' });
    return;
  }

  const setClauses: string[] = [];
  const vals: (string | number)[] = [];

  if (xp_value !== undefined) {
    const parsed = parseInt(String(xp_value), 10);
    if (Number.isNaN(parsed) || parsed < 0) {
      res.status(400).json({ error: 'xp_value must be a non-negative integer' });
      return;
    }
    setClauses.push('xp_value = ?');
    vals.push(parsed);
  }

  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean' && enabled !== 0 && enabled !== 1) {
      res.status(400).json({ error: '`enabled` must be a boolean' });
      return;
    }
    setClauses.push('enabled = ?');
    vals.push((enabled === false || enabled === 0) ? 0 : 1);
  }

  if (setClauses.length === 0) {
    res.status(400).json({ error: 'No valid fields to update (xp_value, enabled)' });
    return;
  }

  setClauses.push('updated_at = ?');
  vals.push(Date.now());
  vals.push(key);

  db.prepare(`UPDATE xp_events SET ${setClauses.join(', ')} WHERE key = ?`).run(...vals);

  const updated = db.prepare(
    'SELECT key, name, description, xp_value, enabled, updated_at FROM xp_events WHERE key = ?'
  ).get(key);
  res.json(updated);
});

// ─── Collectible Categories ───────────────────────────────────────────────────

const ALLOWED_RARITIES = new Set(['common', 'rare', 'epic']);

// GET /api/admin/collectible-categories — list active categories
router.get('/collectible-categories', (_req: Request, res: Response): void => {
  const rows = db.prepare(
    'SELECT id, name, created_at FROM item_categories WHERE archived = 0 ORDER BY name ASC'
  ).all();
  res.json(rows);
});

// POST /api/admin/collectible-categories — create a new category
router.post('/collectible-categories', (req: Request, res: Response): void => {
  const { name } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }

  const id = randomUUID();
  const now = Date.now();

  db.prepare(
    'INSERT INTO item_categories (id, name, archived, created_at) VALUES (?, ?, 0, ?)'
  ).run(id, name.trim(), now);

  const created = db.prepare(
    'SELECT id, name, created_at FROM item_categories WHERE id = ?'
  ).get(id);
  res.status(201).json(created);
});

// PATCH /api/admin/collectible-categories/:id — update category name
router.patch('/collectible-categories/:id', (req: Request, res: Response): void => {
  const catId = routeParam(req.params.id);
  const { name } = req.body;

  const cat = db.prepare(
    'SELECT id FROM item_categories WHERE id = ? AND archived = 0'
  ).get(catId);
  if (!cat) {
    res.status(404).json({ error: 'Category not found' });
    return;
  }

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }

  db.prepare('UPDATE item_categories SET name = ? WHERE id = ?').run(name.trim(), catId);

  const updated = db.prepare(
    'SELECT id, name, created_at FROM item_categories WHERE id = ?'
  ).get(catId);
  res.json(updated);
});

// DELETE /api/admin/collectible-categories/:id — soft delete (archived = 1)
router.delete('/collectible-categories/:id', (req: Request, res: Response): void => {
  const catId = routeParam(req.params.id);

  const cat = db.prepare(
    'SELECT id FROM item_categories WHERE id = ? AND archived = 0'
  ).get(catId);
  if (!cat) {
    res.status(404).json({ error: 'Category not found' });
    return;
  }

  db.prepare('UPDATE item_categories SET archived = 1 WHERE id = ?').run(catId);
  res.status(204).send();
});

// ─── Collectibles ─────────────────────────────────────────────────────────────

// GET /api/admin/collectibles/server-icons — list available PNG files in public/collectables/
// Optional query param: ?subfolder=<kebab-case-name>
// When provided, lists PNGs from public/collectables/<subfolder>/ and returns them as
// "<subfolder>/<filename>" so the caller can store the relative path directly.
router.get('/collectibles/server-icons', (req: Request, res: Response): void => {
  try {
    // Ensure the root directory exists; if not, return an empty list gracefully
    if (!fs.existsSync(COLLECTABLES_DIR)) {
      res.json([]);
      return;
    }

    const rawSubfolder = req.query.subfolder;
    if (rawSubfolder !== undefined) {
      // Validate subfolder: kebab-case slug only, no traversal
      const subfolder = typeof rawSubfolder === 'string' ? rawSubfolder.trim() : '';
      if (!subfolder || !/^[a-z0-9][a-z0-9-]*$/.test(subfolder) || subfolder.includes('..')) {
        res.status(400).json({ error: 'subfolder must be a non-empty kebab-case slug' });
        return;
      }
      const subdir = path.join(COLLECTABLES_DIR, subfolder);
      // Must still be inside COLLECTABLES_DIR
      if (!subdir.startsWith(COLLECTABLES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid subfolder' });
        return;
      }
      if (!fs.existsSync(subdir)) {
        // Subfolder does not exist yet — return empty list (admin can create it manually)
        res.json([]);
        return;
      }
      const entries = fs.readdirSync(subdir);
      const pngs = entries
        .filter(f => /^[a-zA-Z0-9][a-zA-Z0-9_\-]*\.png$/i.test(f) && !f.includes('..'))
        .map(f => `${subfolder}/${f}`);
      res.json(pngs);
      return;
    }

    // No subfolder — list flat PNGs in the root collectables directory
    const entries = fs.readdirSync(COLLECTABLES_DIR);
    const pngs = entries.filter(f => /^[a-zA-Z0-9][a-zA-Z0-9_\-]*\.png$/i.test(f) && !f.includes('..'));
    res.json(pngs);
  } catch {
    res.status(500).json({ error: 'Could not read server icon directory' });
  }
});

// POST /api/admin/collectibles/upload-icon — upload a PNG icon for a collectible item
// Body: { name: string, categoryName: string, base64: string }
// The file is saved as <category-slug>/<item-slug>.png (or <item-slug>.png at root when no
// category name is provided).  The PNG must be strictly under 40 × 40 pixels.
router.post('/collectibles/upload-icon', (req: Request, res: Response): void => {
  const { name, categoryName, base64 } = req.body as {
    name?: unknown;
    categoryName?: unknown;
    base64?: unknown;
  };

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }
  if (!base64 || typeof base64 !== 'string') {
    res.status(400).json({ error: 'base64 image data is required' });
    return;
  }

  // Decode base64 → Buffer
  let buf: Buffer;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch {
    res.status(400).json({ error: 'Invalid base64 data' });
    return;
  }

  // Validate PNG signature (first 8 bytes)
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    res.status(400).json({ error: 'File must be a valid PNG image' });
    return;
  }

  // Read image dimensions from the IHDR chunk (bytes 16–19 = width, 20–23 = height)
  const width  = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width >= 40 || height >= 40) {
    res.status(400).json({ error: `Image must be under 40 × 40 px (got ${width}×${height})` });
    return;
  }

  // Derive a safe filename slug from the item name
  const nameSlug = (name as string).trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!nameSlug) {
    res.status(400).json({ error: 'Item name yields an empty filename slug' });
    return;
  }
  const filename = nameSlug + '.png';

  // Derive optional category subfolder slug
  let destRelative: string;
  if (categoryName && typeof categoryName === 'string' && (categoryName as string).trim()) {
    const catSlug = (categoryName as string).trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!catSlug || !/^[a-z0-9][a-z0-9-]*$/.test(catSlug)) {
      res.status(400).json({ error: 'Category name yields an invalid subfolder slug' });
      return;
    }
    const subdir = path.join(COLLECTABLES_DIR, catSlug);
    // Path-traversal guard
    if (!subdir.startsWith(COLLECTABLES_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid category subfolder' });
      return;
    }
    if (!fs.existsSync(subdir)) fs.mkdirSync(subdir, { recursive: true });
    destRelative = catSlug + '/' + filename;
  } else {
    destRelative = filename;
  }

  // Final path-traversal guard before writing
  const destAbs = path.join(COLLECTABLES_DIR, ...destRelative.split('/'));
  if (!destAbs.startsWith(COLLECTABLES_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid destination path' });
    return;
  }

  try {
    fs.writeFileSync(destAbs, buf);
    res.status(201).json({ path: destRelative });
  } catch {
    res.status(500).json({ error: 'Failed to save icon file' });
  }
});

// GET /api/admin/collectibles — list active collectibles with their category
router.get('/collectibles', (_req: Request, res: Response): void => {
  const rows = db.prepare(`
    SELECT c.id, c.name, c.description, c.rarity, c.icon_filename, c.archived, c.created_at,
           ic.id AS category_id, ic.name AS category_name
    FROM collectibles c
    JOIN item_categories ic ON ic.id = c.category_id
    WHERE c.archived = 0
    ORDER BY ic.name ASC, c.name ASC
  `).all();
  res.json(rows);
});

// POST /api/admin/collectibles — create a new collectible
router.post('/collectibles', (req: Request, res: Response): void => {
  const { name, description, categoryId, rarity, iconFilename } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }
  if (!categoryId || typeof categoryId !== 'string') {
    res.status(400).json({ error: 'categoryId is required' });
    return;
  }
  if (!rarity || !ALLOWED_RARITIES.has(rarity)) {
    res.status(400).json({ error: 'rarity must be one of: common, rare, epic' });
    return;
  }

  // Validate optional icon filename if provided
  let safeIconFilename: string | null = null;
  if (iconFilename !== undefined && iconFilename !== null && iconFilename !== '') {
    safeIconFilename = validateIconFilename(iconFilename);
    if (safeIconFilename === null) {
      res.status(400).json({ error: 'iconFilename must be a valid .png filename present in the server collectables directory' });
      return;
    }
  }

  const cat = db.prepare(
    'SELECT id FROM item_categories WHERE id = ? AND archived = 0'
  ).get(categoryId);
  if (!cat) {
    res.status(404).json({ error: 'Category not found' });
    return;
  }

  const id = randomUUID();
  const now = Date.now();

  db.prepare(`
    INSERT INTO collectibles (id, name, description, category_id, rarity, icon_filename, archived, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, name.trim(), description?.trim() || null, categoryId, rarity, safeIconFilename, now);

  const created = db.prepare(`
    SELECT c.id, c.name, c.description, c.rarity, c.icon_filename, c.created_at,
           ic.id AS category_id, ic.name AS category_name
    FROM collectibles c
    JOIN item_categories ic ON ic.id = c.category_id
    WHERE c.id = ?
  `).get(id);
  res.status(201).json(created);
});

// PATCH /api/admin/collectibles/:id — update collectible fields
router.patch('/collectibles/:id', (req: Request, res: Response): void => {
  const itemId = routeParam(req.params.id);
  const { name, description, categoryId, rarity, iconFilename } = req.body;

  const item = db.prepare(
    'SELECT id FROM collectibles WHERE id = ? AND archived = 0'
  ).get(itemId);
  if (!item) {
    res.status(404).json({ error: 'Collectible not found' });
    return;
  }

  const setClauses: string[] = [];
  const vals: (string | null)[] = [];

  if (name !== undefined) {
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'name must be a non-empty string' });
      return;
    }
    setClauses.push('name = ?');
    vals.push(name.trim());
  }

  if (description !== undefined) {
    setClauses.push('description = ?');
    vals.push(description ? String(description).trim() : null);
  }

  if (categoryId !== undefined) {
    const cat = db.prepare(
      'SELECT id FROM item_categories WHERE id = ? AND archived = 0'
    ).get(categoryId);
    if (!cat) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    setClauses.push('category_id = ?');
    vals.push(categoryId);
  }

  if (rarity !== undefined) {
    if (!ALLOWED_RARITIES.has(rarity)) {
      res.status(400).json({ error: 'rarity must be one of: common, rare, epic' });
      return;
    }
    setClauses.push('rarity = ?');
    vals.push(rarity);
  }

  // iconFilename: null/empty string clears the icon; a non-empty string is validated
  if (iconFilename !== undefined) {
    if (iconFilename === null || iconFilename === '') {
      setClauses.push('icon_filename = ?');
      vals.push(null);
    } else {
      const safe = validateIconFilename(iconFilename);
      if (safe === null) {
        res.status(400).json({ error: 'iconFilename must be a valid .png filename present in the server collectables directory' });
        return;
      }
      setClauses.push('icon_filename = ?');
      vals.push(safe);
    }
  }

  if (setClauses.length === 0) {
    res.status(400).json({ error: 'No valid fields to update (name, description, categoryId, rarity, iconFilename)' });
    return;
  }

  vals.push(itemId);
  db.prepare(`UPDATE collectibles SET ${setClauses.join(', ')} WHERE id = ?`).run(...vals);

  const updated = db.prepare(`
    SELECT c.id, c.name, c.description, c.rarity, c.icon_filename, c.created_at,
           ic.id AS category_id, ic.name AS category_name
    FROM collectibles c
    JOIN item_categories ic ON ic.id = c.category_id
    WHERE c.id = ?
  `).get(itemId);
  res.json(updated);
});

// DELETE /api/admin/collectibles/:id — soft delete (archived = 1)
router.delete('/collectibles/:id', (req: Request, res: Response): void => {
  const itemId = routeParam(req.params.id);

  const item = db.prepare(
    'SELECT id FROM collectibles WHERE id = ? AND archived = 0'
  ).get(itemId);
  if (!item) {
    res.status(404).json({ error: 'Collectible not found' });
    return;
  }

  db.prepare('UPDATE collectibles SET archived = 1 WHERE id = ?').run(itemId);
  res.status(204).send();
});

// ─── Bulk Seed ─────────────────────────────────────────────────────────────────

/**
 * POST /api/admin/collectibles/seed
 * Bulk-creates categories and collectibles from a JSON payload.
 *
 * Body: an array of category objects:
 * [
 *   {
 *     "name": "Category Name",
 *     "items": [
 *       { "name": "Item Name", "description": "Optional description", "rarity": "common|rare|epic" }
 *     ]
 *   }
 * ]
 *
 * Categories that already exist (same name, case-insensitive) are reused.
 * Items that already exist (same name + category, case-insensitive) are skipped.
 * Returns a summary: { categoriesCreated, categoriesReused, itemsCreated, itemsSkipped }.
 */
router.post('/collectibles/seed', (req: Request, res: Response): void => {
  const payload = req.body;

  if (!Array.isArray(payload) || payload.length === 0) {
    res.status(400).json({ error: 'Body must be a non-empty array of category objects' });
    return;
  }

  let categoriesCreated = 0;
  let categoriesReused  = 0;
  let itemsCreated      = 0;
  let itemsSkipped      = 0;

  const now = Date.now();

  const seedTx = db.transaction(() => {
    for (const cat of payload) {
      if (!cat.name || typeof cat.name !== 'string' || !cat.name.trim()) continue;
      const catName = cat.name.trim();

      // Check for an existing (non-archived) category with this name (case-insensitive)
      let existing = db.prepare(
        'SELECT id FROM item_categories WHERE LOWER(name) = LOWER(?) AND archived = 0'
      ).get(catName) as { id: string } | undefined;

      let catId: string;
      if (existing) {
        catId = existing.id;
        categoriesReused++;
      } else {
        catId = randomUUID();
        db.prepare(
          'INSERT INTO item_categories (id, name, archived, created_at) VALUES (?, ?, 0, ?)'
        ).run(catId, catName, now);
        categoriesCreated++;
      }

      if (!Array.isArray(cat.items)) continue;

      for (const item of cat.items) {
        if (!item.name || typeof item.name !== 'string' || !item.name.trim()) continue;
        const itemName = item.name.trim();
        const rarity   = (item.rarity || 'common').toLowerCase();
        if (!ALLOWED_RARITIES.has(rarity)) continue;

        // Skip if an item with the same name already exists in this category
        const dup = db.prepare(
          'SELECT id FROM collectibles WHERE LOWER(name) = LOWER(?) AND category_id = ? AND archived = 0'
        ).get(itemName, catId);
        if (dup) {
          itemsSkipped++;
          continue;
        }

        const itemId = randomUUID();
        db.prepare(
          'INSERT INTO collectibles (id, name, description, category_id, rarity, archived, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
        ).run(itemId, itemName, item.description?.trim() || null, catId, rarity, now);
        itemsCreated++;
      }
    }
  });

  seedTx();

  res.status(201).json({ categoriesCreated, categoriesReused, itemsCreated, itemsSkipped });
});

// ─── Turnstile / CAPTCHA Settings ────────────────────────────────────────────

router.get(['/turnstile', '/turnstile/:site'], (req: Request, res: Response): void => {
  const site = req.params.site === undefined ? 'taskit' : routeParam(req.params.site);
  if (site !== 'taskit' && site !== 'taskwhack') {
    res.status(400).json({ error: 'Unknown Turnstile site' });
    return;
  }
  const row = db.prepare("SELECT id, site_key, enabled, updated_at, length(trim(secret_key)) > 0 AS secret_key_configured FROM turnstile_settings WHERE id = ?").get(TURNSTILE_PROFILES[site].id) as {
    id: number;
    site_key: string;
    secret_key_configured: number;
    enabled: number;
    updated_at: number;
  } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Turnstile settings not found' });
    return;
  }
  // Never send the secret key to the client
  res.setHeader('Cache-Control', 'no-store');
  res.json({ id: row.id, site_key: row.site_key, enabled: row.enabled, updated_at: row.updated_at, secret_key_configured: !!row.secret_key_configured });
});

// Test saved settings using the same verifier as public authentication.
// A challenge must run on the selected site's actual frontend hostname.
router.all('/turnstile/:site/test', async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed' }); return;
  }
  const site = routeParam(req.params.site);
  if (site !== 'taskit' && site !== 'taskwhack') {
    res.status(400).json({ error: 'Unknown Turnstile site' }); return;
  }
  const hostname = expectedTurnstileHostname(req);
  if (getBrand(req).id !== site || !hostname) {
    res.status(400).json({ error: 'Open the Superuser area on ' + (site === 'taskwhack'
      ? 'taskwhack.com or www.taskwhack.com' : 'taskit.jahosi.co.uk') + ' to test this widget. Each test checks the hostname you are visiting.' }); return;
  }
  const row = db.prepare('SELECT site_key, secret_key, enabled FROM turnstile_settings WHERE id = ?')
    .get(TURNSTILE_PROFILES[site].id) as { site_key: string; secret_key: string; enabled: number } | undefined;
  if (!row?.site_key.trim() || !row.secret_key.trim()) {
    res.status(400).json({ error: 'Save both the site key and its matching secret before testing.' }); return;
  }
  if (req.method === 'GET') {
    res.json({ site_key: row.site_key, hostname, enabled: !!row.enabled }); return;
  }
  if (req.body?.site_key !== row.site_key) {
    res.status(409).json({ error: 'Saved settings changed. Start a new test.' }); return;
  }
  const result = await verifyTurnstileToken(req.body?.turnstileToken, row.secret_key.trim(), hostname);
  if (!result.success) {
    const messages: Record<string, string> = {
      'invalid-input-secret': 'Cloudflare rejected the saved secret. Check that it matches this site key.',
      'missing-input-secret': 'The Turnstile secret is missing.',
      'invalid-input-response': 'Cloudflare rejected the token. Check the saved key pair and try a fresh challenge.',
      'timeout-or-duplicate': 'The challenge expired or was already used. Start a new test.',
      'hostname-or-action-mismatch': 'The token hostname or action does not match this site.',
      'internal-error': 'Cloudflare verification is unavailable. Try again.',
    };
    const code = result.errorCodes.find(value => Object.prototype.hasOwnProperty.call(messages, value));
    res.status(400).json({ error: code ? messages[code] + ' (' + code + ')' : 'Cloudflare rejected the challenge. Check the widget configuration.' }); return;
  }
  res.json({ success: true, hostname, enabled: !!row.enabled,
    message: 'Passed: Cloudflare accepted the saved key pair, hostname and auth action for ' + hostname + '.' +
      (row.enabled ? '' : ' CAPTCHA is currently disabled for public forms.') });
});

router.put(['/turnstile', '/turnstile/:site'], (req: Request, res: Response): void => {
  const site = req.params.site === undefined ? 'taskit' : routeParam(req.params.site);
  if (site !== 'taskit' && site !== 'taskwhack') {
    res.status(400).json({ error: 'Unknown Turnstile site' });
    return;
  }
  const profileId = TURNSTILE_PROFILES[site].id;
  const { site_key, secret_key, enabled } = req.body;

  if (typeof site_key !== 'string' || (secret_key !== undefined && typeof secret_key !== 'string') || site_key.length > 2048 || (typeof secret_key === 'string' && secret_key.length > 2048)) {
    res.status(400).json({ error: 'Turnstile keys must be strings of at most 2048 characters' });
    return;
  }
  if (typeof enabled !== 'boolean' && enabled !== 0 && enabled !== 1) {
    res.status(400).json({ error: 'enabled must be a boolean' });
    return;
  }
  const current = db.prepare('SELECT site_key, secret_key FROM turnstile_settings WHERE id = ?').get(profileId) as { site_key: string; secret_key: string } | undefined;
  if (!current) {
    res.status(404).json({ error: 'Turnstile settings not found' });
    return;
  }
  if (site_key.trim() !== current.site_key && current.secret_key && !(typeof secret_key === 'string' && secret_key.trim())) {
    res.status(400).json({ error: 'Enter the matching secret key when changing the site key' });
    return;
  }
  const savedSecret = typeof secret_key === 'string' && secret_key.trim() ? secret_key.trim() : (current?.secret_key || '');
  if (enabled && (!site_key.trim() || !savedSecret.trim())) {
    res.status(400).json({ error: 'Both Turnstile keys are required before enabling CAPTCHA' });
    return;
  }

  db.prepare(`
    UPDATE turnstile_settings
    SET site_key = ?, secret_key = ?, enabled = ?, updated_at = ?
    WHERE id = ?
  `).run(
    site_key.trim(),
    savedSecret,
    enabled ? 1 : 0,
    Date.now(),
    profileId
  );

  res.json({ message: 'Turnstile settings updated' });
});

// ─── Arcade Games ────────────────────────────────────────────────────────────

function arcadeGameSelectSql(): string {
  return `
    SELECT id, achievement_key AS achievementKey, title, subtitle, icon,
           game_id AS gameId, script_path AS scriptPath, sort_order AS sortOrder,
           enabled, created_at AS createdAt, updated_at AS updatedAt
    FROM arcade_games
  `;
}

router.get('/arcade-games', (_req: Request, res: Response): void => {
  const rows = db.prepare(`
    ${arcadeGameSelectSql()}
    ORDER BY sort_order ASC, title ASC, id ASC
  `).all();
  res.json(withGameRevisions(rows as Array<{ scriptPath: string | null }>));
});

router.get('/arcade-game-files', (_req: Request, res: Response): void => {
  try { res.json(listGameFiles()); }
  catch { res.status(500).json({ error: 'Could not read arcade game files' }); }
});

// Same PNG size rules as reward icons; game uploads stay in the games directory.
router.post('/arcade-games/upload-icon', (req: Request, res: Response): void => {
  const base64 = req.body?.base64;
  if (typeof base64 !== 'string' || !base64 || base64.length > 44000) {
    res.status(400).json({ error: 'PNG image data is required (maximum 32 KB)' });
    return;
  }
  const buffer = Buffer.from(base64, 'base64');
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 33 || buffer.length > 32768 || !buffer.subarray(0, 8).equals(signature) || buffer.toString('ascii', 12, 16) !== 'IHDR') {
    res.status(400).json({ error: 'File must be a valid PNG image' });
    return;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width < 1 || height < 1 || width >= 40 || height >= 40) {
    res.status(400).json({ error: `Image must be under 40 × 40 px (got ${width}×${height})` });
    return;
  }
  const filename = randomUUID() + '.png';
  try {
    const directory = path.join(GAMES_PUBLIC_DIR, 'icons');
    fs.mkdirSync(directory, { recursive: true });
    if (!fs.realpathSync(directory).startsWith(fs.realpathSync(GAMES_PUBLIC_DIR) + path.sep)) {
      res.status(400).json({ error: 'Invalid game icon directory' });
      return;
    }
    fs.writeFileSync(path.join(directory, filename), buffer, { flag: 'wx' });
    res.status(201).json({ icon: '/games/icons/' + filename });
  } catch {
    res.status(500).json({ error: 'Could not save game icon' });
  }
});

router.post('/arcade-games/:id/move', (req: Request, res: Response): void => {
  const id = routeParam(req.params.id);
  const direction = req.body?.direction;
  if (direction !== 'up' && direction !== 'down') {
    res.status(400).json({ error: 'Choose up or down' });
    return;
  }
  const moved = db.transaction(() => {
    const games = db.prepare('SELECT id FROM arcade_games ORDER BY sort_order ASC, title ASC, id ASC').all() as Array<{ id: string }>;
    const index = games.findIndex(game => game.id === id);
    if (index === -1) return false;
    const nextIndex = index + (direction === 'up' ? -1 : 1);
    if (nextIndex >= 0 && nextIndex < games.length) {
      [games[index], games[nextIndex]] = [games[nextIndex], games[index]];
      const update = db.prepare('UPDATE arcade_games SET sort_order = ?, updated_at = ? WHERE id = ?');
      const now = Date.now();
      games.forEach((game, position) => update.run(position + 1, now, game.id));
    }
    return true;
  })();
  if (!moved) {
    res.status(404).json({ error: 'Arcade game not found' });
    return;
  }
  const rows = db.prepare(`${arcadeGameSelectSql()} ORDER BY sort_order ASC, title ASC, id ASC`).all();
  res.json(withGameRevisions(rows as Array<{ scriptPath: string | null }>));
});

router.post('/arcade-games', (req: Request, res: Response): void => {
  const parsed = normaliseArcadeGamePayload(req.body, false);
  if (parsed.error) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const internalGameId = 'g_' + randomUUID().replace(/-/g, '');
  const now = Date.now();
  const id = randomUUID();
  try {
    db.prepare(`
      INSERT INTO arcade_games
        (id, achievement_key, title, subtitle, icon, game_id, script_path, sort_order, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      'game_' + internalGameId,
      parsed.title,
      parsed.subtitle,
      parsed.icon,
      internalGameId,
      parsed.scriptPath,
      parsed.sortOrder,
      parsed.enabled,
      now,
      now
    );
  } catch {
    res.status(409).json({ error: 'Could not save game' });
    return;
  }

  const created = db.prepare(`${arcadeGameSelectSql()} WHERE id = ?`).get(id);
  res.status(201).json(created);
});

router.patch('/arcade-games/:id', (req: Request, res: Response): void => {
  const gameId = routeParam(req.params.id);
  const existing = db.prepare('SELECT id, achievement_key, game_id FROM arcade_games WHERE id = ?').get(gameId) as { id: string; achievement_key: string; game_id: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Arcade game not found' });
    return;
  }

  const parsed = normaliseArcadeGamePayload(req.body, true);
  if (parsed.error) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const setClauses: string[] = [];
  const vals: Array<string | number | null> = [];
  const add = (column: string, value: string | number | null): void => {
    setClauses.push(`${column} = ?`);
    vals.push(value);
  };

  if (parsed.title !== undefined) add('title', parsed.title);
  if (parsed.subtitle !== undefined) add('subtitle', parsed.subtitle);
  if (parsed.icon !== undefined) add('icon', parsed.icon);
  if (parsed.scriptPath !== undefined) add('script_path', parsed.scriptPath);
  if (parsed.sortOrder !== undefined) add('sort_order', parsed.sortOrder);
  if (parsed.enabled !== undefined) add('enabled', parsed.enabled);

  if (setClauses.length === 0) {
    res.status(400).json({ error: 'No valid fields to update' });
    return;
  }

  add('updated_at', Date.now());
  vals.push(gameId);

  try {
    db.prepare(`UPDATE arcade_games SET ${setClauses.join(', ')} WHERE id = ?`).run(...vals);
  } catch {
    res.status(409).json({ error: 'Could not save game' });
    return;
  }

  const updated = db.prepare(`${arcadeGameSelectSql()} WHERE id = ?`).get(gameId);
  res.json(updated);
});

router.delete('/arcade-games/:id', (req: Request, res: Response): void => {
  const gameId = routeParam(req.params.id);
  const existing = db.prepare('SELECT id FROM arcade_games WHERE id = ?').get(gameId);
  if (!existing) {
    res.status(404).json({ error: 'Arcade game not found' });
    return;
  }
  db.prepare('DELETE FROM arcade_games WHERE id = ?').run(gameId);
  res.status(204).send();
});

// ─── Arcade Settings ─────────────────────────────────────────────────────────

router.get('/arcade-settings', (_req: Request, res: Response): void => {
  const row = db.prepare("SELECT value FROM site_settings WHERE key = 'arcade_daily_play_minutes'").get() as { value: string } | undefined;
  const minutes = row ? (parseInt(row.value, 10) || 5) : 5;
  const sensitivityRow = db.prepare("SELECT value FROM site_settings WHERE key = 'collectible_drop_sensitivity'").get() as { value: string } | undefined;
  const parsedSensitivity = sensitivityRow ? Number(sensitivityRow.value) : 2;
  const collectibleDropSensitivity = Number.isFinite(parsedSensitivity)
    ? Math.min(5, Math.max(0.1, parsedSensitivity))
    : 2;
  res.json({ arcadeDailyPlayMinutes: minutes, collectibleDropSensitivity });
});

router.put('/arcade-settings', (req: Request, res: Response): void => {
  const raw = req.body?.arcadeDailyPlayMinutes;
  const minutes = parseInt(raw, 10);
  if (isNaN(minutes) || minutes < 1 || minutes > 180) {
    res.status(400).json({ error: 'arcadeDailyPlayMinutes must be an integer between 1 and 180' });
    return;
  }
  const rawSensitivity = req.body?.collectibleDropSensitivity;
  const sensitivity = rawSensitivity === undefined || rawSensitivity === null || rawSensitivity === ''
    ? 2
    : Number(rawSensitivity);
  if (!Number.isFinite(sensitivity) || sensitivity < 0.1 || sensitivity > 5) {
    res.status(400).json({ error: 'collectibleDropSensitivity must be a number between 0.1 and 5' });
    return;
  }
  db.prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES ('arcade_daily_play_minutes', ?)").run(String(minutes));
  db.prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES ('collectible_drop_sensitivity', ?)").run(String(sensitivity));
  db.prepare('UPDATE users SET daily_play_minutes = ?').run(minutes);
  res.json({ arcadeDailyPlayMinutes: minutes, collectibleDropSensitivity: sensitivity });
});

export default router;
