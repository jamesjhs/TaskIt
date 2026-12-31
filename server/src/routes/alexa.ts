import { acceptReciprocal, disconnectAmazonReminders, reminderStatus, setReminderMode } from '../services/alexa-reminders';
import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import db from '../db';
import { authMiddleware, verifyAuthToken } from '../middleware/auth';
import { activeAlexaUser, alexaConfig, alexaConfigured, ALEXA_SCOPE, issueAlexaTokens, matchesSecret, opaqueToken, tokenHash } from '../services/alexa-account-linking';
import { AlexaLinkReason, recordAlexaLinkDiagnostic } from '../services/alexa-link-diagnostics';

function oauthFailure(res: Response, status: number, error: string, reason: AlexaLinkReason): void {
  recordAlexaLinkDiagnostic(reason);
  if (status === 401) res.setHeader('WWW-Authenticate', 'Basic realm="TaskWhack Alexa"');
  res.status(status).json({ error, error_description: 'See Admin > Superuser > Alexa > Recent linking attempts for details.' });
}

const router = Router();
router.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!alexaConfigured()) { res.status(503).json({ error: 'Alexa integration is not configured' }); return; }
  next();
});

// Mounted at /alexa; only exact redirect URIs copied from the developer console are accepted.
router.get('/authorize', (req, res): void => {
  const { client_id, redirect_uri, state, response_type, scope } = req.query;
  const c = alexaConfig();
  if (client_id !== c.clientId) { oauthFailure(res, 400, 'invalid_request', 'authorize_client_mismatch'); return; }
  if (typeof redirect_uri !== 'string' || !c.redirectUris.includes(redirect_uri)) { oauthFailure(res, 400, 'invalid_request', 'authorize_redirect_mismatch'); return; }
  if (typeof state !== 'string' || !state || state.length > 2048) { oauthFailure(res, 400, 'invalid_request', 'authorize_invalid_state'); return; }
  if (response_type !== 'code') { oauthFailure(res, 400, 'invalid_request', 'authorize_wrong_grant'); return; }
  if (typeof scope !== 'string' || [...new Set(scope.split(' '))].sort().join(' ') !== ALEXA_SCOPE) {
    oauthFailure(res, 400, 'invalid_request', 'authorize_missing_scopes'); return;
  }
  const now = Date.now(), id = opaqueToken();
  db.prepare('DELETE FROM alexa_link_requests WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM alexa_oauth_codes WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM alexa_oauth_grants WHERE refresh_expires_at < ?').run(now);
  db.prepare('INSERT INTO alexa_link_requests (id, redirect_uri, state, expires_at) VALUES (?, ?, ?, ?)')
    .run(id, redirect_uri, state, now + 10 * 60000);
  recordAlexaLinkDiagnostic('authorize_ready');
  res.redirect('/alexa/link?request=' + id);
});

router.get('/link', (_req, res) => { res.sendFile(path.join(__dirname, '../../../public/alexa-link.html')); });

router.post('/reciprocal', async (req, res) => {
  const bearer = /^Bearer ([^ ]+)$/i.exec(req.headers.authorization || '');
  const body = req.body || {};
  if (!bearer || body.grant_type !== 'reciprocal_authorization_code' || body.client_id !== alexaConfig().clientId || typeof body.code !== 'string' || !body.code || body.code.length > 8192) { res.sendStatus(400); return; }
  try { await acceptReciprocal(bearer[1], body.code); res.sendStatus(200); }
  catch { res.status(400).json({ error: 'authorization_unavailable' }); }
});
router.get('/reminders', authMiddleware, (req, res) => { res.json(reminderStatus(req.user!.id)); });
router.delete('/reminders', authMiddleware, async (req, res) => {
  await disconnectAmazonReminders(req.user!.id); res.json(reminderStatus(req.user!.id));
});
router.post('/reminders/:id/cancel', authMiddleware, (req, res) => {
  const row = reminderStatus(req.user!.id).reminders.find(r => r.id === req.params.id);
  try { if (!row?.taskId) throw new Error(); setReminderMode(req.user!.id,row.taskId,'cancel'); res.json(reminderStatus(req.user!.id)); }
  catch { res.status(409).json({ error: 'Reminder unavailable. Remove it in the Alexa app.' }); }
});

router.get('/account' , authMiddleware, (req, res) => {
  try {
    const user = verifyAuthToken(req.headers.authorization!.slice(7));
    res.json({ username: user.username });
  } catch { res.sendStatus(401); }
});

router.post('/consent', authMiddleware, (req, res): void => {
  // Enforce the same verified-account checks as the public sign-in session.
  try { verifyAuthToken(req.headers.authorization!.slice(7)); } catch { res.sendStatus(401); return; }
  const { requestId, allow } = req.body || {};
  if (typeof requestId !== 'string' || typeof allow !== 'boolean') { oauthFailure(res, 400, 'invalid_request', 'consent_invalid_request'); return; }
  const result = db.transaction(() => {
    const request = db.prepare('SELECT * FROM alexa_link_requests WHERE id = ? AND expires_at > ?')
      .get(requestId, Date.now()) as { redirect_uri: string; state: string } | undefined;
    if (!request) return null;
    db.prepare('DELETE FROM alexa_link_requests WHERE id = ?').run(requestId);
    const redirect = new URL(request.redirect_uri);
    redirect.searchParams.set('state', request.state);
    if (allow) {
      const code = opaqueToken();
      db.prepare(`INSERT INTO alexa_oauth_codes (code_hash, user_id, redirect_uri, token_version, expires_at)
        VALUES (?, ?, ?, ?, ?)`).run(tokenHash(code), req.user!.id, request.redirect_uri, req.user!.token_version, Date.now() + 60000);
      redirect.searchParams.set('code', code);
    } else { redirect.searchParams.set('error', 'access_denied'); }
    return redirect.toString();
  })();
  if (!result) { recordAlexaLinkDiagnostic('consent_expired'); res.status(400).json({ error: 'Link request expired. Start again in the Alexa app.' }); return; }
  recordAlexaLinkDiagnostic(allow ? 'consent_code_issued' : 'consent_denied');
  res.json({ redirect: result });
});

router.post('/token', (req, res): void => {
  recordAlexaLinkDiagnostic('token_received');
  const body = req.body || {};
  let clientId = body.client_id, secret = body.client_secret;
  const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
  if (basic) {
    const decoded = Buffer.from(basic[1], 'base64').toString('utf8');
    const index = decoded.indexOf(':');
    if (index < 1) { oauthFailure(res, 401, 'invalid_client', 'token_bad_basic_header'); return; }
    try {
      clientId = decodeURIComponent(decoded.slice(0, index));
      secret = decodeURIComponent(decoded.slice(index + 1));
    } catch { oauthFailure(res, 401, 'invalid_client', 'token_bad_basic_header'); return; }
  }
  const c = alexaConfig();
  if (typeof clientId !== 'string' || !clientId || typeof secret !== 'string' || !secret) { oauthFailure(res, 401, 'invalid_client', 'token_missing_credentials'); return; }
  if (clientId !== c.clientId) { oauthFailure(res, 401, 'invalid_client', 'token_client_mismatch'); return; }
  if (!matchesSecret(secret, c.clientSecret)) { oauthFailure(res, 401, 'invalid_client', 'token_secret_mismatch'); return; }
  if (!['authorization_code', 'refresh_token'].includes(body.grant_type)) {
    oauthFailure(res, 400, 'unsupported_grant_type', 'token_unsupported_grant'); return;
  }
  let failureReason: AlexaLinkReason = 'token_missing_code';
  try {
    const tokens = db.transaction(() => {
      if (body.grant_type === 'authorization_code' && typeof body.code === 'string') {
        const hash = tokenHash(body.code);
        const code = db.prepare('SELECT * FROM alexa_oauth_codes WHERE code_hash = ?')
          .get(hash) as { user_id: string; redirect_uri: string; token_version: number; expires_at: number } | undefined;
        if (!code) { failureReason = 'token_unknown_code'; return null; }
        if (code.expires_at <= Date.now()) { failureReason = 'token_expired_code'; return null; }
        if (code.redirect_uri !== body.redirect_uri) { failureReason = 'token_redirect_mismatch'; return null; }
        if (!activeAlexaUser(code.user_id, code.token_version)) { failureReason = 'token_account_unavailable'; return null; }
        db.prepare('DELETE FROM alexa_oauth_codes WHERE code_hash = ?').run(hash);
        return issueAlexaTokens(code.user_id, code.token_version);
      }
      if (body.grant_type === 'refresh_token') {
        failureReason = 'token_invalid_refresh';
        if (typeof body.refresh_token !== 'string') return null;
        const grant = db.prepare('SELECT * FROM alexa_oauth_grants WHERE refresh_hash = ? AND refresh_expires_at > ?')
          .get(tokenHash(body.refresh_token), Date.now()) as { id: string; user_id: string; token_version: number } | undefined;
        if (!grant) return null;
        if (!activeAlexaUser(grant.user_id, grant.token_version)) { failureReason = 'token_account_unavailable'; return null; }
        return issueAlexaTokens(grant.user_id, grant.token_version, grant.id);
      }
      return null;
    })();
    if (!tokens) { oauthFailure(res, 400, 'invalid_grant', failureReason); return; }
    recordAlexaLinkDiagnostic(body.grant_type === 'refresh_token' ? 'token_refreshed' : 'token_issued');
    res.setHeader('Pragma', 'no-cache');
    res.json(tokens);
  } catch {
    console.error('[alexa] Account-linking token exchange could not be completed.');
    oauthFailure(res, 500, 'server_error', 'token_internal_error');
  }
});

router.delete('/connection', authMiddleware, async (req, res) => {
  await disconnectAmazonReminders(req.user!.id);
  db.transaction(() => {
    db.prepare('DELETE FROM alexa_oauth_grants WHERE user_id = ?').run(req.user!.id);
    db.prepare('DELETE FROM alexa_oauth_codes WHERE user_id = ?').run(req.user!.id);
    db.prepare('DELETE FROM alexa_requests WHERE user_id = ?').run(req.user!.id);
    db.prepare('DELETE FROM alexa_dialogues WHERE user_id = ?').run(req.user!.id);
  })();
  res.sendStatus(204);
});

export default router;
