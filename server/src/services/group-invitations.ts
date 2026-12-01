import db from '../db';

// Refresh derived state before listing, sending or responding. A notification's
// read state never determines whether an invitation can be accepted.
export function refreshGroupInvitations(): void {
  const now = Date.now();
  db.prepare(`UPDATE group_friend_invites SET status = 'expired', responded_at = ?
    WHERE status = 'pending' AND expires_at <= ?`).run(now, now);
  db.prepare(`UPDATE group_friend_invites AS i SET status = 'cancelled', responded_at = ?
    WHERE status = 'pending' AND (
      NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = i.group_id AND user_id = i.created_by AND role = 'admin')
      OR NOT EXISTS (SELECT 1 FROM user_friends WHERE user_id = i.created_by AND friend_id = i.invited_user_id)
      OR EXISTS (SELECT 1 FROM user_blocks WHERE
        (blocker_id = i.created_by AND blocked_id = i.invited_user_id) OR
        (blocker_id = i.invited_user_id AND blocked_id = i.created_by))
      OR EXISTS (SELECT 1 FROM group_members WHERE group_id = i.group_id AND user_id = i.invited_user_id)
    )`).run(now);
}

export function pendingGroupInvitationAlerts(userId: string): unknown[] {
  refreshGroupInvitations();
  return db.prepare(`SELECT i.id, i.id AS invite_id, 'group_invite' AS type,
    i.group_id, g.name AS group_name, u.username AS inviter_username,
    u.username || ' invited you to join ' || g.name AS message,
    NULL AS read_at, i.created_at, i.expires_at
    FROM group_friend_invites i JOIN groups g ON g.id = i.group_id
    JOIN users u ON u.id = i.created_by
    WHERE i.invited_user_id = ? AND i.status = 'pending'
    ORDER BY i.created_at DESC`).all(userId);
}
