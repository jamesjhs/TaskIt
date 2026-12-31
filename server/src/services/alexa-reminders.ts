import { taskRevision } from './alexa-selection';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'crypto';
import db from '../db';
import { DB_ENCRYPTION_KEY } from '../config';
import { alexaConfig, alexaConfigured } from './alexa-settings';
import { activeAlexaUser, resolveAlexaUser } from './alexa-account-linking';
import { accessibleTask, dateInZone, zonedTimestamp } from './alexa-tasks';

export const AMAZON_REGIONS = new Set(['https://api.amazonalexa.com', 'https://api.eu.amazonalexa.com', 'https://api.fe.amazonalexa.com']);
type Link = { id: string; user_id: string; task_id: string; amazon_user_id: string; region: string; alert_token: string | null;
  local_time: string; time_zone: string; locale: string; enabled: number; future: number; cancelled: number;
  version: number; status: string; reason: string; applied: string | null; sent: string | null; event_at: number };
const link = (id: string) => db.prepare('SELECT * FROM alexa_reminder_links WHERE id=?').get(id) as Link | undefined;
const status = (id: string, value: string, reason = '') => db.prepare('UPDATE alexa_reminder_links SET status=?,reason=? WHERE id=?').run(value, reason, id);
const key = () => {
  if (!DB_ENCRYPTION_KEY) throw new Error('Protected Amazon credential storage is unavailable');
  return createHash('sha256').update('TaskWhack Alexa credentials v1\0' + DB_ENCRYPTION_KEY).digest();
};
function seal(value: unknown): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
function unseal(value: string): any {
  const [iv, tag, data] = value.split('.').map(v => Buffer.from(v, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key(), iv); cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
}
export function reminderSetupReady(): boolean {
  const c = alexaConfig(); return alexaConfigured(c) && !!DB_ENCRYPTION_KEY && !!c.amazonClientId && !!c.amazonClientSecret;
}
async function exchange(values: Record<string, string>, apiFetch: typeof fetch): Promise<any> {
  const c = alexaConfig();
  const response = await apiFetch('https://api.amazon.com/auth/o2/token', { method: 'POST', redirect: 'error',
    signal: AbortSignal.timeout(3500), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...values, client_id: c.amazonClientId, client_secret: c.amazonClientSecret }).toString() });
  if (!response.ok) throw new Error(response.status === 400 || response.status === 401 || response.status === 403 ? 'authorization_required' : 'provider_unavailable');
  const data: any = await response.json();
  if (typeof data.access_token !== 'string' || !data.access_token || data.access_token.length > 16384 ||
      !Number.isFinite(data.expires_in) || data.expires_in <= 0 || data.expires_in > 86400) throw new Error('provider_unavailable');
  return data;
}
// Reciprocal authorization uses a TaskWhack bearer only to identify the account.
// Amazon's code is exchanged for separate LWA credentials; request-envelope
// apiAccessTokens are never saved or used by the worker.
export async function acceptReciprocal(access: string, code: string, apiFetch: typeof fetch = fetch): Promise<void> {
  const user = resolveAlexaUser(access), identity = alexaConfig();
  if (!user || !reminderSetupReady()) throw new Error('authorization_required');
  const data = await exchange({ grant_type: 'authorization_code', code }, apiFetch);
  if (typeof data.refresh_token !== 'string' || !data.refresh_token || data.refresh_token.length > 16384) throw new Error('authorization_required');
  db.transaction(() => {
    if (resolveAlexaUser(access)?.id !== user.id || identity.amazonClientId !== alexaConfig().amazonClientId || identity.amazonClientSecret !== alexaConfig().amazonClientSecret) throw new Error('authorization_required');
    db.prepare(`INSERT INTO alexa_amazon_credentials(user_id,sealed,expires_at,generation) VALUES(?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET sealed=excluded.sealed, expires_at=excluded.expires_at,generation=excluded.generation`)
      .run(user.id, seal({ access: data.access_token, refresh: data.refresh_token }), Date.now() + data.expires_in * 1000, randomUUID());
    db.prepare('UPDATE alexa_reminder_links SET version=version+1 WHERE user_id=? AND enabled=1').run(user.id);
  })();
}
const refreshing = new Map<string, Promise<string>>();
async function amazonToken(userId: string, apiFetch: typeof fetch): Promise<string> {
  if (!reminderSetupReady()) throw new Error('authorization_required');
  const current = refreshing.get(userId); if (current) return current;
  const work = (async () => {
    const row = db.prepare('SELECT * FROM alexa_amazon_credentials WHERE user_id=?').get(userId) as { sealed: string; expires_at: number; generation: string } | undefined;
    if (!row) throw new Error('authorization_required');
    const saved = unseal(row.sealed);
    if (row.expires_at > Date.now() + 60000) return saved.access as string;
    const data = await exchange({ grant_type: 'refresh_token', refresh_token: saved.refresh }, apiFetch);
    const result = db.prepare('UPDATE alexa_amazon_credentials SET sealed=?,expires_at=? WHERE user_id=? AND generation=?')
      .run(seal({ access: data.access_token, refresh: data.refresh_token || saved.refresh }), Date.now() + data.expires_in * 1000, userId, row.generation);
    if (!result.changes) throw new Error('authorization_required');
    return data.access_token as string;
  })();
  refreshing.set(userId, work); try { return await work; } finally { refreshing.delete(userId); }
}
export function reminderPayload(title: string, timestamp: number, zone: string, locale: string) {
  return { requestTime: new Date().toISOString(), trigger: { type: 'SCHEDULED_ABSOLUTE', scheduledTime: new Date(timestamp).toISOString(), timeZoneId: zone },
    alertInfo: { spokenInfo: { content: [{ locale, text: `Your TaskWhack task ${title} is due.` }] } }, pushNotification: { status: 'ENABLED' } };
}
function fingerprint(payload: any): string {
  const trigger = payload.trigger || {};
  let timestamp=Date.parse(trigger.scheduledTime);
  if (typeof trigger.scheduledTime==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trigger.scheduledTime) && trigger.timeZoneId) {
    try { timestamp=zonedTimestamp(trigger.scheduledTime.slice(0,10),trigger.scheduledTime.slice(11),trigger.timeZoneId); } catch { timestamp=NaN; }
  }
  return JSON.stringify([trigger.type, timestamp, trigger.timeZoneId,
    payload.alertInfo?.spokenInfo?.content?.map((c: any) => [c.locale, c.text]), payload.pushNotification?.status]);
}
export function reminderForTask(userId: string, taskId: string): Link | undefined {
  return db.prepare('SELECT * FROM alexa_reminder_links WHERE user_id=? AND task_id=?').get(userId, taskId) as Link | undefined;
}
export function reminderStatus(userId: string) {
  return { setupReady: reminderSetupReady(), authorized: !!db.prepare('SELECT 1 FROM alexa_amazon_credentials WHERE user_id=?').get(userId),
    reminders: (db.prepare('SELECT * FROM alexa_reminder_links WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(userId) as Link[]).map(l => {
      const task = accessibleTask(userId, l.task_id);
      return { id: l.id, taskId: task?.id, title: task?.title || 'Unavailable task', enabled: !!l.enabled, future: !!l.future,
        status: l.status, reason: l.reason, localTime: l.local_time, timeZone: l.time_zone };
    }) };
}
export function setReminderMode(userId: string, taskId: string, mode: 'sync' | 'future' | 'cancel'): void {
  const task = accessibleTask(userId, taskId), l = reminderForTask(userId, taskId);
  if (!task || !l || l.cancelled || !l.alert_token || !(mode === 'cancel' ? ['set','synced','pending','authorization_required','failed','unschedulable','manual_change','manual_cleanup'] : ['set','synced','pending','authorization_required','failed','unschedulable']).includes(l.status)) throw new Error('reminder_unavailable');
  if (mode !== 'cancel' && (!reminderSetupReady() || !db.prepare('SELECT 1 FROM alexa_amazon_credentials WHERE user_id=?').get(userId))) throw new Error('authorization_required');
  db.prepare(`UPDATE alexa_reminder_links SET enabled=1, future=?, cancelled=?, status='pending', reason='', version=version+1 WHERE id=?`)
    .run(mode === 'future' ? 1 : mode === 'cancel' ? 0 : l.future, mode === 'cancel' ? 1 : 0, l.id);
}
// Claim before creating. Unknown remote outcomes remain blocked for this task;
// no retry (including a new dialogue) can blindly POST a second reminder.
export async function createTrackedReminder(userId: string, taskId: string, amazonUserId: string, region: string,
    timestamp: number, zone: string, locale: string, token: string, apiFetch: typeof fetch): Promise<string> {
  if (!AMAZON_REGIONS.has(region) || !amazonUserId || !token) throw new Error('reminder_unavailable');
  const task = accessibleTask(userId, taskId); if (!task) throw new Error('reminder_unavailable');
  const payload = reminderPayload(task.title, timestamp, zone, locale), id = randomUUID();
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(timestamp);
  db.transaction(() => {
    const old = reminderForTask(userId, taskId);
    if (old && !['needs_session','cancelled','deleted'].includes(old.status)) throw new Error('reminder_exists');
    if (old) db.prepare('DELETE FROM alexa_reminder_links WHERE id=?').run(old.id);
    db.prepare(`INSERT INTO alexa_reminder_links(id,user_id,task_id,amazon_user_id,region,local_time,time_zone,locale,status,sent,created_at,enabled,future)
      VALUES(?,?,?,?,?,?,?,?,'creating',?,?,?,?)`).run(id,userId,taskId,amazonUserId,region,time,zone,locale,fingerprint(payload),Date.now(),old?.enabled || 0,old?.future || 0);
  })();
  try {
    const response = await apiFetch(region + '/v1/alerts/reminders', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!response.ok) {
      if ([400,401,403,429].includes(response.status)) { db.prepare('DELETE FROM alexa_reminder_links WHERE id=?').run(id); throw new Error(response.status === 401 || response.status === 403 ? 'permission_required' : 'provider_rejected'); }
      throw new Error('uncertain');
    }
    const body: any = await response.json();
    if (typeof body.alertToken !== 'string' || !body.alertToken || body.alertToken.length > 2048) throw new Error('uncertain');
    const current=link(id), target=accessibleTask(userId,taskId);
    if (!current) throw new Error('changed_target');
    if (current.cancelled || !eligible(current) || !target || taskRevision(target)!==taskRevision(task)) {
      const canCancel=reminderSetupReady() && !!db.prepare('SELECT 1 FROM alexa_amazon_credentials WHERE user_id=?').get(userId);
      db.prepare(`UPDATE alexa_reminder_links SET alert_token=?,applied=sent,sent=NULL,enabled=?,cancelled=1,future=0,status=?,reason=?,version=version+1 WHERE id=?`)
        .run(body.alertToken,canCancel ? 1 : 0,canCancel ? 'pending' : 'manual_cleanup',canCancel ? 'The task or connection changed during creation; cancellation is queued.' : 'The connection changed during creation. Remove this reminder in the Alexa app.',id);
      throw new Error('changed_target');
    }
    db.prepare(`UPDATE alexa_reminder_links SET alert_token=?,applied=sent,sent=NULL,status='set',version=version+1 WHERE id=?`)
      .run(body.alertToken, id);
    return id;
  } catch (error) { if (link(id)?.status==='creating') status(id,'uncertain','Check the Alexa app before requesting another reminder.'); throw error; }
}
export function reminderSuccessor(predecessor: string, successor: string): void {
  db.prepare(`INSERT OR IGNORE INTO alexa_reminder_links(id,user_id,task_id,predecessor_id,amazon_user_id,region,local_time,time_zone,locale,enabled,future,status,reason,created_at)
    SELECT lower(hex(randomblob(16))),user_id,?,id,amazon_user_id,region,local_time,time_zone,locale,1,1,'needs_session',
      'Open Alexa and explicitly set a reminder for this occurrence.',? FROM alexa_reminder_links
      WHERE task_id=? AND enabled=1 AND future=1 AND cancelled=0 AND status NOT IN ('manual_change','deleted','uncertain','creating')`)
    .run(successor,Date.now(),predecessor);
}
export function reminderEvent(userId: string, amazonUserId: string, type: string, tokens: string[], timestamp: number): void {
  if (!Number.isFinite(timestamp) || !['Reminders.ReminderDeleted','Reminders.ReminderUpdated','Reminders.ReminderStarted'].includes(type)) return;
  db.transaction(() => {
    for (const token of tokens.slice(0,100)) {
      const l = db.prepare('SELECT * FROM alexa_reminder_links WHERE user_id=? AND amazon_user_id=? AND alert_token=?').get(userId,amazonUserId,token) as Link | undefined;
      if (!l || timestamp <= l.event_at) continue;
      if (type === 'Reminders.ReminderDeleted') db.prepare(`UPDATE alexa_reminder_links SET enabled=0,future=0,cancelled=1,status='deleted',reason='Deleted in Alexa; never recreated.',event_at=?,version=version+1 WHERE id=?`).run(timestamp,l.id);
      else db.prepare('UPDATE alexa_reminder_links SET event_at=?,version=version+1 WHERE id=?').run(timestamp,l.id);
    }
  })();
}
function eligible(l: Link): boolean {
  const row = db.prepare('SELECT token_version FROM users WHERE id=?').get(l.user_id) as { token_version: number } | undefined;
  return !!row && !!activeAlexaUser(l.user_id,row.token_version) && !!db.prepare('SELECT 1 FROM alexa_oauth_grants WHERE user_id=? AND token_version=? AND refresh_expires_at>?').get(l.user_id,row.token_version,Date.now());
}
export async function reconcileReminders(apiFetch: typeof fetch = fetch, onlyUser?: string): Promise<void> {
  const jobs = db.prepare(`SELECT j.link_id FROM alexa_reminder_jobs j JOIN alexa_reminder_links l ON l.id=j.link_id
    WHERE j.next_at<=? AND j.lease_until<? ${onlyUser ? 'AND l.user_id=?' : ''} ORDER BY j.next_at LIMIT 20`).all(Date.now(),Date.now(),...(onlyUser ? [onlyUser] : [])) as { link_id: string }[];
  for (const job of jobs) {
    const claimed = db.prepare('UPDATE alexa_reminder_jobs SET lease_until=? WHERE link_id=? AND lease_until<?').run(Date.now()+30000,job.link_id,Date.now());
    if (!claimed.changes) continue;
    const l = link(job.link_id); if (!l) continue;
    let done = false;
    try {
      if (!l.enabled || l.status === 'deleted' || !l.alert_token) { done=true; continue; }
      if (!AMAZON_REGIONS.has(l.region)) throw new Error('authorization_required');
      const token = await amazonToken(l.user_id,apiFetch);
      if (link(l.id)?.version!==l.version) continue;
      const task = accessibleTask(l.user_id,l.task_id);
      const cancelling = l.cancelled || !eligible(l) || !task || task.archived || task.status === 'complete' || task.is_sporadic || task.is_long_term_goal || task.due_date == null;
      const url = l.region + '/v1/alerts/reminders/' + encodeURIComponent(l.alert_token);
      const call = (method: string, body?: unknown) => apiFetch(url,{ method,redirect:'error',signal:AbortSignal.timeout(3500),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {}) });
      const remote = await call('GET');
      if (link(l.id)?.version!==l.version) continue;
      if ([401,403].includes(remote.status)) throw new Error('authorization_required');
      if (remote.status===404) { db.prepare("UPDATE alexa_reminder_links SET enabled=0,future=0,cancelled=1,status='deleted',reason='No longer present in Alexa.' WHERE id=?").run(l.id); done=true; continue; }
      if (!remote.ok) throw new Error('provider_unavailable');
      const body: any = await remote.json(), observed = fingerprint(body);
      // Read before write: a manual edit is authoritative even if event delivery
      // is delayed or reordered. Our durable sent fingerprint covers PUT timeout.
      if (!l.cancelled && observed !== l.applied && observed !== l.sent) { db.prepare("UPDATE alexa_reminder_links SET enabled=0,future=0,status='manual_change',reason='Changed in Alexa; synchronization paused.' WHERE id=?").run(l.id); done=true; continue; }
      if (link(l.id)?.version !== l.version || !reminderSetupReady()) continue;
      if (cancelling) {
        const response = await call('DELETE');
        if ([401,403].includes(response.status)) throw new Error('authorization_required');
        if (!response.ok && response.status!==404) throw new Error('provider_unavailable');
        db.prepare("UPDATE alexa_reminder_links SET enabled=0,future=0,cancelled=1,status='cancelled',reason='' WHERE id=?").run(l.id); done=true; continue;
      }
      let timestamp: number;
      try { timestamp=zonedTimestamp(dateInZone(task!.due_date!,l.time_zone),l.local_time,l.time_zone); }
      catch { status(l.id,'unschedulable','The saved local time does not exist on this due day. Choose a new reminder time in Alexa.'); done=true; continue; }
      if (timestamp<=Date.now()) { status(l.id,'unschedulable','The saved reminder time has passed. Choose a new reminder time in Alexa.'); done=true; continue; }
      const desired = reminderPayload(task!.title,timestamp,l.time_zone,l.locale), signature=fingerprint(desired);
      if (observed!==signature) {
        db.prepare('UPDATE alexa_reminder_links SET sent=?,status=\'pending\' WHERE id=?').run(signature,l.id);
        const response=await call('PUT',desired);
        if ([401,403].includes(response.status)) throw new Error('authorization_required');
        if (!response.ok) throw new Error('provider_unavailable');
      }
      db.prepare("UPDATE alexa_reminder_links SET applied=?,sent=NULL,status='synced',reason='' WHERE id=? AND version=?").run(signature,l.id,l.version); done=true;
    } catch (error) {
      if (link(l.id)?.version!==l.version) continue;
      const reason = error instanceof Error && error.message==='authorization_required' ? 'authorization_required' : 'provider_unavailable';
      const attempt = db.prepare('SELECT attempts FROM alexa_reminder_jobs WHERE link_id=?').get(l.id) as { attempts: number } | undefined;
      const attempts=(attempt?.attempts || 0)+1;
      status(l.id,reason==='authorization_required' ? reason : attempts>=6 ? 'failed' : 'pending',reason==='authorization_required' ? 'Allow reminders and relink Alexa. Remove pending reminders manually if access was revoked.' : 'Amazon is unavailable; task changes are saved.');
      db.prepare('UPDATE alexa_reminder_jobs SET attempts=?,next_at=? WHERE link_id=?').run(attempts,Date.now()+Math.min(3600000,30000*2**Math.min(attempts,7)),l.id);
      if (attempts>=6 || reason==='authorization_required') done=true;
    } finally {
      const current=link(l.id);
      if (done && current?.version===l.version) db.prepare('DELETE FROM alexa_reminder_jobs WHERE link_id=?').run(l.id);
      else db.prepare('UPDATE alexa_reminder_jobs SET lease_until=0 WHERE link_id=?').run(l.id);
    }
  }
}
export async function disconnectAmazonReminders(userId: string, apiFetch: typeof fetch = fetch): Promise<void> {
  db.prepare("UPDATE alexa_reminder_links SET enabled=1,cancelled=1,future=0,version=version+1 WHERE user_id=? AND alert_token IS NOT NULL AND status NOT IN ('cancelled','deleted')").run(userId);
  await reconcileReminders(apiFetch,userId);
  db.transaction(() => {
    db.prepare("UPDATE alexa_reminder_links SET enabled=0,future=0,cancelled=1,status=CASE WHEN status IN ('cancelled','deleted') THEN status ELSE 'manual_cleanup' END,reason=CASE WHEN status IN ('cancelled','deleted') THEN reason ELSE 'Remove any remaining skill reminders in the Alexa app.' END WHERE user_id=?").run(userId);
    db.prepare('DELETE FROM alexa_amazon_credentials WHERE user_id=?').run(userId);
  })();
}
