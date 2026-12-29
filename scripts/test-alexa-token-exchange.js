const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'alexa-token-format-test-only';
const db = require('../server/dist/db').default;
const { saveAlexaSettings } = require('../server/dist/services/alexa-settings');
const { resolveAlexaUser } = require('../server/dist/services/alexa-account-linking');
const { recentAlexaLinkDiagnostics } = require('../server/dist/services/alexa-link-diagnostics');
const config = { enabled: true, skillId: 'amzn1.ask.skill.token-exchange-test', clientId: 'taskwhack-test',
  clientSecret: 'test-only-secret-at-least-32-characters', redirectUris: ['https://layla.amazon.com/api/skill/link/test-vendor'] };
saveAlexaSettings(config);
const app = express();
app.use(express.json({ limit: '50kb' }));
app.use('/alexa', express.urlencoded({ extended: false, limit: '10kb' }), require('../server/dist/routes/alexa').default);
app.use('/api/admin', require('../server/dist/routes/admin').default);
const auth = id => 'Bearer ' + jwt.sign({ id, token_version: 0 }, process.env.JWT_SECRET);
const basic = (id = config.clientId, secret = config.clientSecret, scheme = 'Basic') => scheme + ' ' + Buffer.from(id + ':' + secret).toString('base64');
let server, base;
async function request(route, { method = 'GET', body, format = 'json', authorization } = {}) {
  const response = await fetch(base + route, { method, redirect: 'manual', headers: {
    ...(authorization ? { Authorization: authorization } : {}),
    ...(body === undefined ? {} : { 'Content-Type': format === 'form' ? 'application/x-www-form-urlencoded;charset=UTF-8' : 'application/json' }),
  }, body: body === undefined ? undefined : format === 'form' ? new URLSearchParams(body).toString() : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, headers: response.headers,
    data: text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text };
}
async function code() {
  const query = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUris[0],
    response_type: 'code', state: 'sensitive-state-never-store-in-diagnostics', scope: 'tasks:read tasks:write' });
  const start = await request('/alexa/authorize?' + query);
  assert.equal(start.status, 302);
  const id = new URL(start.headers.get('location'), base).searchParams.get('request');
  const consent = await request('/alexa/consent', { method: 'POST', authorization: auth('owner'), body: { requestId: id, allow: true } });
  assert.equal(consent.status, 200);
  return new URL(consent.data.redirect).searchParams.get('code');
}
async function exchange(value, extra = {}, authorization = basic(), format = 'form') {
  return request('/alexa/token', { method: 'POST', format, authorization, body: {
    grant_type: 'authorization_code', code: value, redirect_uri: config.redirectUris[0], ...extra } });
}
const lastReason = () => recentAlexaLinkDiagnostics()[0].reason;

async function main() {
  for (const id of ['owner', 'admin']) db.prepare(`INSERT INTO users (id, username, email, password_hash, role, created_at)
    VALUES (?, ?, ?, 'unused', ?, ?)`).run(id, id, id + '@example.test', id === 'admin' ? 'admin' : 'user', Date.now());
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  // Amazon sends form-encoded bodies, unlike the original JSON-only exchange test.
  for (const [format, authorization] of [['form', basic()], ['form', basic(undefined, undefined, 'basic')], ['json', basic()]]) {
    const authorizationCode = await code();
    assert.equal(lastReason(), 'consent_code_issued');
    const result = await exchange(authorizationCode, {}, authorization, format);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.expires_in, 3600);
    assert.equal(resolveAlexaUser(result.data.access_token).id, 'owner');
    assert.equal(result.headers.get('pragma'), 'no-cache');
    assert.equal(lastReason(), 'token_issued');
    const refresh = await request('/alexa/token', { method: 'POST', format, authorization,
      body: { grant_type: 'refresh_token', refresh_token: result.data.refresh_token } });
    assert.equal(refresh.status, 200); assert.equal(lastReason(), 'token_refreshed');
    assert.equal((await exchange(authorizationCode)).status, 400); assert.equal(lastReason(), 'token_unknown_code');
  }
  let result = await request('/alexa/token', { method: 'POST', format: 'form', body: { grant_type: 'authorization_code' } });
  assert.equal(result.status, 401); assert.equal(lastReason(), 'token_missing_credentials');
  result = await exchange('never-log-this-code', {}, basic('wrong-client'));
  assert.equal(result.status, 401); assert.equal(lastReason(), 'token_client_mismatch');
  result = await exchange('never-log-this-code', {}, basic(undefined, 'never-log-this-secret'));
  assert.equal(result.status, 401); assert.equal(lastReason(), 'token_secret_mismatch');
  result = await exchange('never-log-this-code', {}, 'Basic ' + Buffer.from('no-colon').toString('base64'));
  assert.equal(result.status, 401); assert.equal(lastReason(), 'token_bad_basic_header');
  result = await exchange('never-log-this-code', { grant_type: 'wrong-grant' });
  assert.equal(result.status, 400); assert.equal(lastReason(), 'token_unsupported_grant');
  const value = await code();
  result = await exchange(value, { redirect_uri: 'https://example.test/wrong-callback' });
  assert.equal(result.status, 400); assert.equal(lastReason(), 'token_redirect_mismatch');
  assert.equal((await exchange(value)).status, 200, 'Failed callback checks do not consume the code');
  const expired = await code();
  db.prepare('UPDATE alexa_oauth_codes SET expires_at = 0').run();
  assert.equal((await exchange(expired)).status, 400); assert.equal(lastReason(), 'token_expired_code');
  const locked = await code();
  db.prepare("UPDATE users SET locked_until = ? WHERE id = 'owner'").run(Date.now() + 60000);
  assert.equal((await exchange(locked)).status, 400); assert.equal(lastReason(), 'token_account_unavailable');
  db.prepare("UPDATE users SET locked_until = NULL WHERE id = 'owner'").run();
  const retry = await code();
  db.exec("CREATE TRIGGER fail_alexa_token_insert BEFORE INSERT ON alexa_oauth_grants BEGIN SELECT RAISE(ABORT, 'private-database-error-never-expose'); END");
  result = await exchange(retry);
  assert.equal(result.status, 500); assert.equal(result.data.error, 'server_error'); assert.equal(lastReason(), 'token_internal_error');
  db.exec('DROP TRIGGER fail_alexa_token_insert');
  assert.equal((await exchange(retry)).status, 200, 'An internal failure rolls back code consumption');
  const rows = db.prepare('SELECT * FROM alexa_link_diagnostics').all();
  const serialized = JSON.stringify(rows);
  for (const secret of [config.clientSecret, 'sensitive-state-never-store-in-diagnostics', 'never-log-this-code', 'never-log-this-secret', retry, 'private-database-error-never-expose']) {
    assert(!serialized.includes(secret), 'Diagnostic storage must not contain credential/request data');
  }
  assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'id', 'reason']);
  assert.equal((await request('/api/admin/alexa')).status, 401);
  assert.equal((await request('/api/admin/alexa', { authorization: auth('owner') })).status, 403);
  result = await request('/api/admin/alexa', { authorization: auth('admin') });
  assert.equal(result.status, 200); assert(result.data.diagnostics.some(entry => entry.reason === 'token_issued'));
  assert.equal(result.headers.get('cache-control'), 'no-store');
  for (let i = 0; i < 25; i++) await exchange('never-log-this-code');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_link_diagnostics').get().n, 40);
  db.prepare('UPDATE alexa_link_diagnostics SET created_at = ?').run(Date.now() - 2 * 86400000);
  assert.equal(recentAlexaLinkDiagnostics().length, 0);
  await exchange('never-log-this-code');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_link_diagnostics').get().n, 2, 'Expired diagnostics are pruned on the next event');
  console.log('Alexa token exchange: Amazon form encoding, HTTP Basic compatibility, refresh, failure diagnostics, privacy, retention and transaction rollback passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
