import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { authMiddleware } from '../middleware/auth';
import db from '../db';
import { BASE_URL } from '../config';
import { generateGroupName, generateSharedKey } from '../wordlists';
import { sendGroupInvite } from '../services/mail';
import { awardEventXp } from '../services/gamification';
import { refreshGroupInvitations } from '../services/group-invitations';
import { routeParam } from '../http';

const router = Router();

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

// Resolve a safe base URL for outbound invites.
function getBaseUrl(req: Request): string | null {
  if (BASE_URL) return BASE_URL;
  if (process.env.NODE_ENV !== 'production' && LOOPBACK_HOSTS.has(req.hostname)) {
    const host = req.get('host');
    if (host) return `${req.protocol}://${host}`;
  }
  return null;
}

// Basic email format guard using only string operations (no regex) to avoid any ReDoS risk.
function isValidEmail(email: string): boolean {
  const at = email.indexOf('@');
  // Must have exactly one '@', at least one char before it
  if (at < 1 || email.indexOf('@', at + 1) !== -1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  // Local part must not be empty; domain must contain a dot not at start/end
  if (!local || !domain) return false;
  const lastDot = domain.lastIndexOf('.');
  if (lastDot < 1 || lastDot === domain.length - 1) return false;
  // No whitespace anywhere
  return !/\s/.test(email);
}

// ─── Public routes (no auth required) ────────────────────────────────────────

// GET /api/groups/invite/:token  — look up invite info so the UI can show group name before login
router.get('/invite/:token', (req: Request, res: Response): void => {
  const { token } = req.params;

  const invite = db.prepare('SELECT * FROM group_invites WHERE token = ?').get(token) as
    | { token: string; group_id: string; invited_email: string | null; multi_use: number; used: number; expires_at: number }
    | undefined;

  if (!invite) {
    res.status(404).json({ error: 'Invite not found' });
    return;
  }

  if (invite.used === 1 || invite.expires_at < Date.now()) {
    res.status(410).json({ error: 'Invite has expired or already been used' });
    return;
  }

  const group = db.prepare('SELECT id, name FROM groups WHERE id = ?').get(invite.group_id) as
    | { id: string; name: string }
    | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group not found' });
    return;
  }

  res.json({ group: { id: group.id, name: group.name }, invited_email: invite.invited_email });
});

// ─── All routes below require authentication ──────────────────────────────────
router.use(authMiddleware);

// A username is resolved only within the admin's existing friends.
router.post('/:id/friend-invites', (req: Request, res: Response): void => {
  const groupId = routeParam(req.params.id);
  const userId = req.user!.id;
  const { username } = req.body ?? {};
  if (typeof username !== 'string' || !username.trim() || username.length > 200) {
    res.status(400).json({ error: 'A friend username is required' }); return;
  }
  const admin = db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ? AND role = 'admin'").get(groupId, userId);
  if (!admin) { res.status(403).json({ error: 'Only group admins can invite members' }); return; }
  const friend = db.prepare(`SELECT u.id FROM user_friends f JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ? AND u.username = ?`).get(userId, username.trim()) as { id: string } | undefined;
  if (!friend || friend.id === userId || db.prepare(`SELECT 1 FROM user_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`)
    .get(userId, friend?.id ?? '', friend?.id ?? '', userId)) {
    res.status(400).json({ error: 'Choose an existing friend who can receive invitations' }); return;
  }
  if (db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, friend.id)) {
    res.status(409).json({ error: 'Already a member of this group' }); return;
  }
  refreshGroupInvitations();
  if (db.prepare("SELECT 1 FROM group_friend_invites WHERE group_id = ? AND invited_user_id = ? AND status = 'pending'").get(groupId, friend.id)) {
    res.status(409).json({ error: 'This friend already has a pending invitation' }); return;
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  db.prepare(`INSERT INTO group_friend_invites (id, group_id, invited_user_id, created_by, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(id, groupId, friend.id, userId, now, expiresAt);
  try { awardEventXp(userId, 'send_group_invite'); }
  catch (err) { console.error('[groups/friend-invites] XP award failed:', err); }
  res.status(201).json({ id, expires_at: expiresAt });
});

router.post('/friend-invites/:inviteId/respond', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const { action, xp_share } = req.body ?? {};
  if (action !== 'accept' && action !== 'refuse') {
    res.status(400).json({ error: 'action must be accept or refuse' }); return;
  }
  if (xp_share !== undefined && typeof xp_share !== 'boolean') {
    res.status(400).json({ error: 'xp_share must be a boolean' }); return;
  }
  refreshGroupInvitations();
  const invite = db.prepare('SELECT * FROM group_friend_invites WHERE id = ? AND invited_user_id = ?')
    .get(routeParam(req.params.inviteId), userId) as { id: string; group_id: string; status: string } | undefined;
  if (!invite) { res.status(404).json({ error: 'Invitation not found' }); return; }
  const status = action === 'accept' ? 'accepted' : 'refused';
  if (invite.status !== 'pending') {
    if (invite.status === status) { res.json({ status, group_id: invite.group_id }); return; }
    res.status(410).json({ error: 'Invitation is no longer pending' }); return;
  }
  db.transaction(() => {
    if (action === 'accept') {
      db.prepare(`INSERT INTO group_members (group_id, user_id, role, joined_at, xp_share)
        VALUES (?, ?, 'member', ?, ?)`).run(invite.group_id, userId, Date.now(), xp_share === false ? 0 : 1);
    }
    db.prepare('UPDATE group_friend_invites SET status = ?, responded_at = ? WHERE id = ?')
      .run(status, Date.now(), invite.id);
  })();
  res.json({ status, group_id: invite.group_id });
});

// Self-removal and admin removal share the same cleanup and last-admin guard.
router.delete('/:id/members/:userId', (req: Request, res: Response): void => {
  const groupId = routeParam(req.params.id);
  const requesterId = req.user!.id;
  const targetId = routeParam(req.params.userId) === 'me' ? requesterId : routeParam(req.params.userId);
  const requester = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, requesterId) as { role: string } | undefined;
  if (!requester || (targetId !== requesterId && requester.role !== 'admin')) {
    res.status(403).json({ error: 'Only group admins can remove other members' }); return;
  }
  const target = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, targetId) as { role: string } | undefined;
  if (!target) { res.status(404).json({ error: 'Group member not found' }); return; }
  const successor = db.prepare("SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ? AND role = 'admin' ORDER BY joined_at, user_id LIMIT 1")
    .get(groupId, targetId) as { user_id: string } | undefined;
  if (!successor) {
    res.status(409).json({ error: 'Promote another admin before leaving or removing the last admin' }); return;
  }
  db.transaction(() => {
    // Creator access is independent of assignments: transfer it as well, so a
    // departed member cannot continue reading or changing shared group tasks.
    db.prepare('UPDATE tasks SET created_by = ?, updated_at = ? WHERE group_id = ? AND created_by = ?')
      .run(successor.user_id, Date.now(), groupId, targetId);
    db.prepare('DELETE FROM task_assignees WHERE user_id = ? AND task_id IN (SELECT id FROM tasks WHERE group_id = ?)')
      .run(targetId, groupId);
    db.prepare('UPDATE groups SET created_by = ? WHERE id = ? AND created_by = ?').run(successor.user_id, groupId, targetId);
    db.prepare("UPDATE group_friend_invites SET status = 'cancelled', responded_at = ? WHERE group_id = ? AND (created_by = ? OR invited_user_id = ?) AND status = 'pending'")
      .run(Date.now(), groupId, targetId, targetId);
    db.prepare('UPDATE group_invites SET used = 1 WHERE group_id = ? AND created_by = ?').run(groupId, targetId);
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, targetId);
  })();
  res.json({ message: targetId === requesterId ? 'Left group' : 'Member removed' });
});

function isLastAdmin(groupId: string, userId: string): boolean {
  return !!db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ? AND role = 'admin'").get(groupId, userId)
    && !db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id != ? AND role = 'admin'").get(groupId, userId);
}

// GET /api/groups
router.get('/', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groups = db.prepare(`
    SELECT g.*, gm.role,
      (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS member_count
    FROM groups g
    JOIN group_members gm ON gm.group_id = g.id
    WHERE gm.user_id = ?
    ORDER BY g.created_at DESC
  `).all(userId);
  res.json(groups);
});

// POST /api/groups  — create a new group
router.post('/', (req: Request, res: Response): void => {
  const { name } = req.body;
  const userId = req.user!.id;

  const id = crypto.randomUUID();
  const now = Date.now();

  // Always auto-generate a unique invite word pair
  let inviteName: string;
  let attempts = 0;
  do {
    if (++attempts > 1000) {
      res.status(500).json({ error: 'Could not generate a unique invite name — please try again' });
      return;
    }
    inviteName = generateGroupName();
  } while (db.prepare('SELECT 1 FROM groups WHERE invite_name = ?').get(inviteName));

  // Display name is optional — falls back to the invite word pair
  const trimmedName = name && typeof name === 'string' ? name.trim() : '';
  if (trimmedName.length > 200) {
    res.status(400).json({ error: 'Group name must not exceed 200 characters' });
    return;
  }
  const groupName = trimmedName || inviteName;

  const sharedKey = generateSharedKey();

  db.prepare(
    'INSERT INTO groups (id, name, invite_name, shared_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, groupName, inviteName, sharedKey, userId, now);

  db.prepare(
    'INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
  ).run(id, userId, 'admin', now);

  // Award create_group XP (non-critical)
  try {
    awardEventXp(userId, 'create_group');
  } catch (xpErr) {
    console.error('[groups/create] Failed to award create_group XP:', xpErr);
  }

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(id);
  res.status(201).json(group);
});

// POST /api/groups/join  — join by invite word pair + secret key
router.post('/join', (req: Request, res: Response): void => {
  const { invite_name, shared_key, xp_share } = req.body;
  const userId = req.user!.id;

  if (!invite_name || typeof invite_name !== 'string' || !shared_key || typeof shared_key !== 'string') {
    res.status(400).json({ error: 'invite_name and shared_key are required' });
    return;
  }

  const group = db.prepare('SELECT * FROM groups WHERE LOWER(invite_name) = LOWER(?) AND shared_key = ?').get(
    invite_name.trim(),
    shared_key.trim()
  ) as { id: string; name: string; invite_name: string; shared_key: string; created_by: string } | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group not found or secret key is incorrect' });
    return;
  }

  const existing = db.prepare(
    'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(group.id, userId);

  if (existing) {
    res.status(409).json({ error: 'Already a member of this group' });
    return;
  }

  // xp_share defaults to 1 (share); pass false/0 to opt out
  const xpShareVal = (xp_share === false || xp_share === 0) ? 0 : 1;

  db.prepare(
    'INSERT INTO group_members (group_id, user_id, role, joined_at, xp_share) VALUES (?, ?, ?, ?, ?)'
  ).run(group.id, userId, 'member', Date.now(), xpShareVal);

  res.json(group);

  // Notify admins (non-critical — errors must not affect the response already sent)
  try {
    const admins = db.prepare('SELECT user_id FROM group_members WHERE group_id = ? AND role = "admin"').all(group.id) as Array<{ user_id: string }>;
    const joiner = db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string } | undefined;
    const username = joiner?.username ?? 'Someone';
    const insertAlert = db.prepare('INSERT INTO user_alerts (id, user_id, message, created_at) VALUES (?, ?, ?, ?)');
    for (const admin of admins) {
      insertAlert.run(crypto.randomUUID(), admin.user_id, `${username} joined group: ${group.name}`, Date.now());
    }
  } catch (err) {
    console.error('[groups/join] Failed to send admin notifications:', err);
  }
});

// POST /api/groups/invite/:token/accept  — accept a group invite (authenticated user)
router.post('/invite/:token/accept', (req: Request, res: Response): void => {
  const { token } = req.params;
  const userId = req.user!.id;
  const userEmail = req.user!.email;
  const { xp_share } = req.body;

  const invite = db.prepare('SELECT * FROM group_invites WHERE token = ?').get(token) as
    | { token: string; group_id: string; invited_email: string | null; multi_use: number; used: number; expires_at: number }
    | undefined;

  if (!invite) {
    res.status(404).json({ error: 'Invite not found' });
    return;
  }

  if (invite.used === 1 || invite.expires_at < Date.now()) {
    res.status(410).json({ error: 'Invite has expired or already been used' });
    return;
  }

  // If invite is tied to an email, only that email can use it
  if (invite.invited_email && invite.invited_email.toLowerCase() !== userEmail.toLowerCase()) {
    res.status(403).json({ error: 'This invite was sent to a different email address' });
    return;
  }

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(invite.group_id) as
    | { id: string; name: string }
    | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group no longer exists' });
    return;
  }

  const existing = db.prepare(
    'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(group.id, userId);

  if (existing) {
    // Already a member — return the group anyway (idempotent)
    res.json({ group, alreadyMember: true });
    return;
  }

  // xp_share defaults to 1 (share); pass false/0 to opt out
  const xpShareVal = (xp_share === false || xp_share === 0) ? 0 : 1;

  db.prepare(
    'INSERT INTO group_members (group_id, user_id, role, joined_at, xp_share) VALUES (?, ?, ?, ?, ?)'
  ).run(group.id, userId, 'member', Date.now(), xpShareVal);

  // Mark single-use invites as used
  if (!invite.multi_use) {
    db.prepare('UPDATE group_invites SET used = 1 WHERE token = ?').run(token);
  }

  res.json({ group });
});

// GET /api/groups/:id/members
router.get('/:id/members', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;

  const membership = db.prepare(
    'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId);

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }

  const members = db.prepare(`
    SELECT u.id, u.username, u.email, gm.role, gm.joined_at, gm.xp_share,
           CASE WHEN gm.xp_share = 1 OR u.id = ?
                THEN COALESCE(xp_totals.total_xp, 0)
                ELSE NULL
           END AS total_xp
    FROM users u
    JOIN group_members gm ON gm.user_id = u.id
    LEFT JOIN (
      SELECT user_id, SUM(xp) AS total_xp
      FROM user_skills
      GROUP BY user_id
    ) xp_totals ON xp_totals.user_id = u.id AND (gm.xp_share = 1 OR u.id = ?)
    WHERE gm.group_id = ?
    ORDER BY gm.joined_at ASC
  `).all(userId, userId, groupId);

  res.json(members);
});

// PATCH /api/groups/:id/members/me/xp-share  — update the requesting user's XP sharing preference
router.patch('/:id/members/me/xp-share', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;
  const { xp_share } = req.body;

  if (typeof xp_share !== 'boolean' && xp_share !== 0 && xp_share !== 1) {
    res.status(400).json({ error: '`xp_share` must be a boolean or 0/1' });
    return;
  }

  const membership = db.prepare(
    'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId);

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }

  const xpShareVal = (xp_share === false || xp_share === 0) ? 0 : 1;
  db.prepare(
    'UPDATE group_members SET xp_share = ? WHERE group_id = ? AND user_id = ?'
  ).run(xpShareVal, groupId, userId);

  res.json({ message: 'XP sharing preference updated', xp_share: xpShareVal === 1 });
});

// POST /api/groups/:id/invite  — create an invite (email or generic/QR)
router.post('/:id/invite', async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const groupId = req.params.id;
  const { email, multi_use } = req.body;

  const membership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId) as { role: string } | undefined;

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }
  if (membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can invite members' });
    return;
  }

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as
    | { id: string; name: string }
    | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group not found' });
    return;
  }

  const invitedEmail: string | null = email && typeof email === 'string' ? email.trim().toLowerCase() : null;

  if (invitedEmail && !isValidEmail(invitedEmail)) {
    res.status(400).json({ error: 'Invalid email address' });
    return;
  }

  // Invalidate any unused previous invites for the same group+email
  if (invitedEmail) {
    db.prepare(
      'UPDATE group_invites SET used = 1 WHERE group_id = ? AND invited_email = ? AND used = 0'
    ).run(groupId, invitedEmail);
  }

  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 days
  const isMultiUse = multi_use ? 1 : 0;

  db.prepare(
    'INSERT INTO group_invites (token, group_id, invited_email, multi_use, created_by, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
  ).run(token, groupId, invitedEmail, isMultiUse, userId, expiresAt, now);

  const baseUrl = getBaseUrl(req);
  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to generate invite links.' });
    return;
  }
  const inviteUrl = `${baseUrl}?invite=${token}`;

  if (invitedEmail) {
    const inviter = db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string } | undefined;
    try {
      await sendGroupInvite(invitedEmail, group.name, inviteUrl, inviter?.username);
    } catch (err) {
      console.error('[groups] Failed to send invite email:', err);
    }
  }

  // Award send_group_invite XP (non-critical)
  try {
    awardEventXp(userId, 'send_group_invite');
  } catch (xpErr) {
    console.error('[groups/invite] Failed to award send_group_invite XP:', xpErr);
  }

  res.status(201).json({ token, invite_url: inviteUrl, expires_at: expiresAt });
});

// GET /api/groups/:id/qr  — generate a multi-use invite link (QR rendered client-side)
router.get('/:id/qr', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;

  const membership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId) as { role: string } | undefined;

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }
  if (membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can generate QR codes' });
    return;
  }

  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as
    | { id: string; name: string }
    | undefined;

  if (!group) {
    res.status(404).json({ error: 'Group not found' });
    return;
  }

  // Invalidate any previous QR invite tokens for this group
  db.prepare(
    "UPDATE group_invites SET used = 1 WHERE group_id = ? AND multi_use = 1 AND invited_email IS NULL AND used = 0"
  ).run(groupId);

  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000; // 30 days

  db.prepare(
    'INSERT INTO group_invites (token, group_id, invited_email, multi_use, created_by, expires_at, used, created_at) VALUES (?, ?, NULL, 1, ?, ?, 0, ?)'
  ).run(token, groupId, userId, expiresAt, now);

  const baseUrl = getBaseUrl(req);
  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to generate invite links.' });
    return;
  }
  const inviteUrl = `${baseUrl}?invite=${token}`;

  // Award send_group_invite XP for generating the QR link (non-critical)
  try {
    awardEventXp(userId, 'send_group_invite');
  } catch (xpErr) {
    console.error('[groups/qr] Failed to award send_group_invite XP:', xpErr);
  }

  res.json({ invite_url: inviteUrl, expires_at: expiresAt });
});

// PATCH /api/groups/:id/name
router.patch('/:id/name', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;
  const { name } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }

  if (name.trim().length > 200) {
    res.status(400).json({ error: 'Group name must not exceed 200 characters' });
    return;
  }

  const membership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId) as { role: string } | undefined;

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }
  if (membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can rename the group' });
    return;
  }

  db.prepare('UPDATE groups SET name = ? WHERE id = ?').run(name.trim(), groupId);
  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  res.json(group);
});

// PATCH /api/groups/:id/gamification-enhanced
// Toggle the gamification enhancements feature for a group (admin only).
// When enabled, task creators in the group can set an XP multiplier on tasks.
router.patch('/:id/gamification-enhanced', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;
  const { enabled } = req.body;

  if (typeof enabled !== 'boolean') {
    res.status(400).json({ error: '`enabled` must be a boolean' });
    return;
  }

  const membership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId) as { role: string } | undefined;

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }
  if (membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can change gamification settings' });
    return;
  }

  db.prepare('UPDATE groups SET gamification_enhanced = ? WHERE id = ?').run(enabled ? 1 : 0, groupId);
  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  res.json({ message: `Gamification enhancements ${enabled ? 'enabled' : 'disabled'}`, group });
});

// DELETE /api/groups/:id
router.delete('/:id', (req: Request, res: Response): void => {
  const userId = req.user!.id;
  const groupId = req.params.id;

  const membership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, userId) as { role: string } | undefined;

  if (!membership) {
    res.status(403).json({ error: 'Not a member of this group' });
    return;
  }
  if (membership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can delete the group' });
    return;
  }

  db.transaction(() => {
    for (const table of ['task_reminders_sent', 'task_push_reminders_sent', 'task_notes', 'task_history', 'task_subtasks', 'task_assignees']) {
      db.prepare(`DELETE FROM ${table} WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)`).run(groupId);
    }
    db.prepare('DELETE FROM tasks WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM group_invites WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
    // A former member may still own a personal task using a group-specific type.
    db.prepare('UPDATE task_types SET group_id = NULL WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
  })();

  res.json({ message: 'Group deleted' });
});

// POST /api/groups/:id/members/:userId/promote — promote a member to admin
router.post('/:id/members/:userId/promote', (req: Request, res: Response): void => {
  const requesterId = req.user!.id;
  const groupId = req.params.id;
  const targetUserId = req.params.userId;

  const requesterMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, requesterId) as { role: string } | undefined;

  if (!requesterMembership || requesterMembership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can change member roles' });
    return;
  }

  const targetMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, targetUserId);

  if (!targetMembership) {
    res.status(404).json({ error: 'User is not a member of this group' });
    return;
  }

  db.prepare(
    'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?'
  ).run('admin', groupId, targetUserId);

  res.json({ message: 'Member promoted to admin' });
});

// POST /api/groups/:id/members/:userId/demote — demote an admin to member
router.post('/:id/members/:userId/demote', (req: Request, res: Response): void => {
  const requesterId = req.user!.id;
  const groupId = req.params.id;
  const targetUserId = req.params.userId;

  const requesterMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, requesterId) as { role: string } | undefined;

  if (!requesterMembership || requesterMembership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can change member roles' });
    return;
  }

  const targetMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, targetUserId);

  if (!targetMembership) {
    res.status(404).json({ error: 'User is not a member of this group' });
    return;
  }

  if (isLastAdmin(routeParam(groupId), routeParam(targetUserId))) {
    res.status(409).json({ error: 'Promote another admin before demoting the last admin' }); return;
  }
  db.prepare(
    'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?'
  ).run('member', groupId, targetUserId);
  refreshGroupInvitations();

  res.json({ message: 'Admin demoted to member' });
});

// PATCH /api/groups/:id/members/:userId/role
router.patch('/:id/members/:userId/role', (req: Request, res: Response): void => {
  const requesterId = req.user!.id;
  const groupId = req.params.id;
  const targetUserId = req.params.userId;
  const { role } = req.body;

  if (role !== 'admin' && role !== 'member') {
    res.status(400).json({ error: 'role must be "admin" or "member"' });
    return;
  }

  const requesterMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, requesterId) as { role: string } | undefined;

  if (!requesterMembership || requesterMembership.role !== 'admin') {
    res.status(403).json({ error: 'Only group admins can change member roles' });
    return;
  }

  const targetMembership = db.prepare(
    'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?'
  ).get(groupId, targetUserId);

  if (!targetMembership) {
    res.status(404).json({ error: 'User is not a member of this group' });
    return;
  }

  if (role === 'member' && isLastAdmin(routeParam(groupId), routeParam(targetUserId))) {
    res.status(409).json({ error: 'Promote another admin before demoting the last admin' }); return;
  }
  db.prepare(
    'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?'
  ).run(role, groupId, targetUserId);
  refreshGroupInvitations();

  res.json({ message: 'Role updated' });
});

export default router;
