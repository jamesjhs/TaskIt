import crypto from 'crypto';
import db from '../db';
import { checkAndGrantAchievements } from './gamification';

// Three distinct words, sampled cryptographically; the database enforces uniqueness.
const WORDS = ('acorn amber apple aqua arch ash aster atlas autumn azure basil bay beach bean birch bird bloom blue boat bolt brook bud cloud clover coast coral cove crane creek dawn deer delta dew dove dune dusk earth elm fern field finch fire flame flax flint flora flow fog forest fox frost gale garden gem glade glow gold grape grass green grove gull haze hazel hill holly honey ice iris ivy jade jay jet kite lake lark leaf lemon light lilac lily lime lion lotus maple marsh mint moon moss nest north oak ocean olive opal orbit otter owl palm panda peach pearl pebble pine pink plum pond poppy rain raven reed reef ridge river robin rock rose ruby rush sage sand seed shade shell shore sky slate snow solar spark spring star stone storm sun surf swift teal thorn thyme tide tiger trail tree tulip vale vine violet wave west wheat wild willow wind wing wolf wood wren').split(' ');

export function getReferralCode(userId: string): string {
  return db.transaction(() => {
    const user = db.prepare('SELECT referral_code FROM users WHERE id = ?').get(userId) as
      { referral_code: string | null } | undefined;
    if (!user) throw new Error('User not found');
    if (user.referral_code) return user.referral_code;
    for (let attempt = 0; attempt < 100; attempt++) {
      const words = new Set<string>();
      while (words.size < 3) words.add(WORDS[crypto.randomInt(WORDS.length)]);
      const code = [...words].join('-');
      const result = db.prepare('UPDATE OR IGNORE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL')
        .run(code, userId);
      if (result.changes) return code;
    }
    throw new Error('Could not allocate referral code');
  })();
}

export function recordReferral(inviteeId: string, code: unknown): void {
  if (typeof code !== 'string' || !/^[a-z]{2,8}-[a-z]{2,8}-[a-z]{2,8}$/.test(code)) return;
  // Bind attribution only while creating an unverified account. It cannot be reassigned.
  db.prepare(`INSERT OR IGNORE INTO referrals (invitee_id, referrer_id, created_at)
    SELECT invitee.id, referrer.id, ? FROM users invitee, users referrer
    WHERE invitee.id = ? AND invitee.email_verified = 0
      AND referrer.referral_code = ? AND referrer.email_verified = 1
      AND referrer.id != invitee.id AND lower(referrer.email) != lower(invitee.email)`)
    .run(Date.now(), inviteeId, code);
}

export function creditVerifiedReferral(inviteeId: string): void {
  db.transaction(() => {
    const referral = db.prepare(`SELECT referrer_id FROM referrals WHERE invitee_id = ? AND credited_at IS NULL
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND email_verified = 1)`)
      .get(inviteeId, inviteeId) as { referrer_id: string } | undefined;
    if (!referral) return;
    db.prepare('UPDATE referrals SET credited_at = ? WHERE invitee_id = ? AND credited_at IS NULL')
      .run(Date.now(), inviteeId);
    checkAndGrantAchievements(referral.referrer_id);
  })();
}
