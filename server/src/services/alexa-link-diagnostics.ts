import db from '../db';

// Only fixed outcome codes and timestamps are stored. Never pass request data,
// OAuth codes/state, user identifiers, headers, secrets or tokens to this logger.
const reasons = {
  authorize_client_mismatch: ['Authorization', 'failed', 'The client ID from Alexa does not match the client ID saved in TaskWhack.'],
  authorize_redirect_mismatch: ['Authorization', 'failed', 'The callback URL from Alexa is not in the saved redirect URL list.'],
  authorize_invalid_state: ['Authorization', 'failed', 'Alexa supplied a missing or invalid state parameter. Start a fresh linking attempt.'],
  authorize_wrong_grant: ['Authorization', 'failed', 'The request is not using Authorization Code Grant.'],
  authorize_missing_scopes: ['Authorization', 'failed', 'Both scopes must be configured in Amazon: tasks:read and tasks:write.'],
  authorize_ready: ['Authorization', 'passed', 'The authorization request was accepted; waiting for TaskWhack login and consent.'],
  consent_invalid_request: ['Consent', 'failed', 'The consent request is malformed. Start a fresh linking attempt.'],
  consent_expired: ['Consent', 'failed', 'The linking request expired or was already used. Start again from the Alexa app.'],
  consent_denied: ['Consent', 'cancelled', 'The user declined the account link.'],
  consent_code_issued: ['Consent', 'passed', 'TaskWhack issued an authorization code and redirected to Amazon. A token request should follow.'],
  token_received: ['Token exchange', 'received', 'A request reached the access token endpoint.'],
  token_bad_basic_header: ['Token exchange', 'failed', 'The HTTP Basic credentials could not be decoded. Check the authentication scheme in Amazon.'],
  token_missing_credentials: ['Token exchange', 'failed', 'No complete client credentials reached TaskWhack. Check HTTP Basic in Amazon and that the proxy forwards Authorization headers.'],
  token_client_mismatch: ['Token exchange', 'failed', 'The token request client ID does not match the client ID saved in TaskWhack.'],
  token_secret_mismatch: ['Token exchange', 'failed', 'The client ID matched, but the client secret did not. Enter the same secret in TaskWhack and Amazon, then save both.'],
  token_unsupported_grant: ['Token exchange', 'failed', 'Amazon requested an unsupported grant type. Use Authorization Code Grant.'],
  token_missing_code: ['Token exchange', 'failed', 'The token request did not contain an authorization code.'],
  token_unknown_code: ['Token exchange', 'failed', 'The authorization code was unknown or already used. Start a fresh linking attempt.'],
  token_expired_code: ['Token exchange', 'failed', 'The authorization code expired before the token request. Start a fresh linking attempt.'],
  token_redirect_mismatch: ['Token exchange', 'failed', 'The token request callback URL did not exactly match the original authorization request.'],
  token_account_unavailable: ['Token exchange', 'failed', 'The TaskWhack account is unavailable or its sign-in credentials changed. Sign in again and restart linking.'],
  token_invalid_refresh: ['Token refresh', 'failed', 'The refresh token was missing, expired or already used. Link the account again.'],
  token_issued: ['Token exchange', 'passed', 'TaskWhack returned HTTP 200 with access and refresh tokens to Amazon.'],
  token_refreshed: ['Token refresh', 'passed', 'TaskWhack returned a new access and refresh token pair.'],
  token_internal_error: ['Token exchange', 'failed', 'The server could not complete the token exchange. Check the server error log and database availability.'],
} as const;
export type AlexaLinkReason = keyof typeof reasons;

export function recordAlexaLinkDiagnostic(reason: AlexaLinkReason): void {
  try {
    db.transaction(() => {
      db.prepare('INSERT INTO alexa_link_diagnostics (created_at, reason) VALUES (?, ?)').run(Date.now(), reason);
      db.prepare(`DELETE FROM alexa_link_diagnostics WHERE created_at < ? OR id NOT IN
        (SELECT id FROM alexa_link_diagnostics ORDER BY id DESC LIMIT 40)`).run(Date.now() - 86400000);
    })();
  } catch { console.error('[alexa] Could not record account-linking diagnostic.'); }
}

export function recentAlexaLinkDiagnostics() {
  const rows = db.prepare(`SELECT created_at, reason FROM alexa_link_diagnostics WHERE created_at >= ? ORDER BY id DESC LIMIT 40`)
    .all(Date.now() - 86400000) as Array<{ created_at: number; reason: string }>;
  return rows.flatMap(row => {
    if (!Object.prototype.hasOwnProperty.call(reasons, row.reason)) return [];
    const [stage, outcome, message] = reasons[row.reason as AlexaLinkReason];
    return [{ at: row.created_at, reason: row.reason, stage, outcome, message }];
  });
}
