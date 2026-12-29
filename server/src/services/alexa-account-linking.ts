import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import db from '../db';

export const ALEXA_SCOPE = 'tasks:read tasks:write';
export const opaqueToken = () => randomBytes(32).toString('hex');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function alexaConfig() {
  return {
    skillId: process.env.ALEXA_SKILL_ID || '',
    clientId: process.env.ALEXA_CLIENT_ID || '',
    clientSecret: process.env.ALEXA_CLIENT_SECRET || '',
    redirectUris: (process.env.ALEXA_REDIRECT_URIS || '').split(',').map(s => s.trim()).filter(Boolean),
  };
}

export function alexaConfigured(): boolean {
  const c = alexaConfig();
  return !!(c.skillId && c.clientId && c.clientSecret && c.redirectUris.length &&
    c.redirectUris.every(uri => {
      try { const u = new URL(uri); return u.protocol === 'https:' && !u.username && !u.password && !u.hash; }
      catch { return false; }
    }));
}

export function matchesSecret(actual: string, expected: string): boolean {
  return !!expected && timingSafeEqual(Buffer.from(tokenHash(actual)), Buffer.from(tokenHash(expected)));
}

export interface AlexaUser { id: string; token_version: number; push_time_zone: string; }
export function activeAlexaUser(id: string, version: number): AlexaUser | undefined {
  const row = db.prepare(`SELECT id, token_version, push_time_zone, email_verified, locked_until
    FROM users WHERE id = ?`).get(id) as (AlexaUser & { email_verified: number; locked_until: number | null }) | undefined;
  return row && row.email_verified && row.token_version === version &&
    (!row.locked_until || row.locked_until <= Date.now()) ? row : undefined;
}

export function resolveAlexaUser(accessToken: string | undefined): AlexaUser | undefined {
  if (!accessToken || accessToken.length > 512) return undefined;
  const grant = db.prepare(`SELECT user_id, token_version FROM alexa_oauth_grants
    WHERE access_hash = ? AND access_expires_at > ? AND refresh_expires_at > ?`)
    .get(tokenHash(accessToken), Date.now(), Date.now()) as { user_id: string; token_version: number } | undefined;
  return grant ? activeAlexaUser(grant.user_id, grant.token_version) : undefined;
}

export function issueAlexaTokens(userId: string, version: number, grantId = opaqueToken()) {
  const access = opaqueToken(), refresh = opaqueToken(), now = Date.now();
  db.prepare(`INSERT INTO alexa_oauth_grants
    (id, user_id, token_version, access_hash, refresh_hash, access_expires_at, refresh_expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET access_hash = excluded.access_hash,
      refresh_hash = excluded.refresh_hash, access_expires_at = excluded.access_expires_at,
      refresh_expires_at = excluded.refresh_expires_at`)
    .run(grantId, userId, version, tokenHash(access), tokenHash(refresh), now + 3600000, now + 90 * 86400000);
  return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600, scope: ALEXA_SCOPE };
}
