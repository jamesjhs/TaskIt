import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import db from '../db';
import { authMiddleware, verifyAuthToken } from '../middleware/auth';
import { activeAlexaUser, alexaConfig, alexaConfigured, ALEXA_SCOPE, issueAlexaTokens, matchesSecret, opaqueToken, tokenHash } from '../services/alexa-account-linking';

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
  if (client_id !== c.clientId || typeof redirect_uri !== 'string' || !c.redirectUris.includes(redirect_uri) ||
      typeof state !== 'string' || !state || state.length > 2048 || response_type !== 'code' ||
      typeof scope !== 'string' || [...new Set(scope.split(' '))].sort().join(' ') !== ALEXA_SCOPE) {
    res.status(400).json({ error: 'invalid_request' }); return;
  }
  const now = Date.now(), id = opaqueToken();
  db.prepare('DELETE FROM alexa_link_requests WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM alexa_oauth_codes WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM alexa_oauth_grants WHERE refresh_expires_at < ?').run(now);
  db.prepare('INSERT INTO alexa_link_requests (id, redirect_uri, state, expires_at) VALUES (?, ?, ?, ?)')
    .run(id, redirect_uri, state, now + 10 * 60000);
  res.redirect('/alexa/link?request=' + id);
});

router.get('/link', (_req, res) => { res.sendFile(path.join(__dirname, '../../../public/alexa-link.html')); });

router.get('/account', authMiddleware, (req, res) => {
  try {
    const user = verifyAuthToken(req.headers.authorization!.slice(7));
    res.json({ username: user.username });
  } catch { res.sendStatus(401); }
});

router.post('/consent', authMiddleware, (req, res): void => {
  // Enforce the same verified-account checks as the public sign-in session.
  try { verifyAuthToken(req.headers.authorization!.slice(7)); } catch { res.sendStatus(401); return; }
  const { requestId, allow } = req.body || {};
  if (typeof requestId !== 'string' || typeof allow !== 'boolean') { res.sendStatus(400); return; }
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
  if (!result) { res.status(400).json({ error: 'Link request expired. Start again in the Alexa app.' }); return; }
  res.json({ redirect: result });
});

router.post('/token', (req, res): void => {
  const body = req.body || {};
  let clientId = body.client_id, secret = body.client_secret;
  if (req.headers.authorization?.startsWith('Basic ')) {
    const decoded = Buffer.from(req.headers.authorization.slice(6), 'base64').toString('utf8');
    const index = decoded.indexOf(':');
    if (index < 1) { res.status(401).json({ error: 'invalid_client' }); return; }
    try {
      clientId = decodeURIComponent(decoded.slice(0, index));
      secret = decodeURIComponent(decoded.slice(index + 1));
    } catch { res.status(401).json({ error: 'invalid_client' }); return; }
  }
  const c = alexaConfig();
  if (clientId !== c.clientId || typeof secret !== 'string' || !matchesSecret(secret, c.clientSecret)) {
    res.status(401).json({ error: 'invalid_client' }); return;
  }
  if (!['authorization_code', 'refresh_token'].includes(body.grant_type)) {
    res.status(400).json({ error: 'unsupported_grant_type' }); return;
  }
  const tokens = db.transaction(() => {
    if (body.grant_type === 'authorization_code' && typeof body.code === 'string') {
      const hash = tokenHash(body.code);
      const code = db.prepare('SELECT * FROM alexa_oauth_codes WHERE code_hash = ? AND expires_at > ?')
        .get(hash, Date.now()) as { user_id: string; redirect_uri: string; token_version: number } | undefined;
      if (!code || code.redirect_uri !== body.redirect_uri || !activeAlexaUser(code.user_id, code.token_version)) return null;
      db.prepare('DELETE FROM alexa_oauth_codes WHERE code_hash = ?').run(hash);
      return issueAlexaTokens(code.user_id, code.token_version);
    }
    if (body.grant_type === 'refresh_token' && typeof body.refresh_token === 'string') {
      const grant = db.prepare('SELECT * FROM alexa_oauth_grants WHERE refresh_hash = ? AND refresh_expires_at > ?')
        .get(tokenHash(body.refresh_token), Date.now()) as { id: string; user_id: string; token_version: number } | undefined;
      if (!grant || !activeAlexaUser(grant.user_id, grant.token_version)) return null;
      return issueAlexaTokens(grant.user_id, grant.token_version, grant.id);
    }
    return null;
  })();
  if (!tokens) { res.status(400).json({ error: 'invalid_grant' }); return; }
  res.json(tokens);
});

router.delete('/connection', authMiddleware, (req, res) => {
  db.transaction(() => {
    db.prepare('DELETE FROM alexa_oauth_grants WHERE user_id = ?').run(req.user!.id);
    db.prepare('DELETE FROM alexa_oauth_codes WHERE user_id = ?').run(req.user!.id);
    db.prepare('DELETE FROM alexa_requests WHERE user_id = ?').run(req.user!.id);
  })();
  res.sendStatus(204);
});

export default router;
