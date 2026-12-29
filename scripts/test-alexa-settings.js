const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'alexa-settings-tests-only';
// Legacy environment values must not enable or override database settings.
process.env.ALEXA_SKILL_ID = 'amzn1.ask.skill.ignored-environment';
process.env.ALEXA_CLIENT_ID = 'ignored-client';
process.env.ALEXA_CLIENT_SECRET = 'ignored-environment-secret-32-characters';
process.env.ALEXA_REDIRECT_URIS = 'https://example.test/ignored';
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../server/dist/db').default;
const { alexaConfig, alexaConfigured, saveAlexaSettings } = require('../server/dist/services/alexa-settings');
const { issueAlexaTokens, resolveAlexaUser } = require('../server/dist/services/alexa-account-linking');
const app = express();
// Use the same lazy adapter and middleware ordering as production.
app.use('/api/alexa/skill', require('../server/dist/routes/alexa-skill').createAlexaSkillRouter());
app.use(express.json());
app.use('/api/admin', require('../server/dist/routes/admin').default);
app.use('/alexa', require('../server/dist/routes/alexa').default);
const config = { enabled: true, skillId: 'amzn1.ask.skill.settings-test', clientId: 'taskwhack-alexa-test',
  clientSecret: 'a-secret-with-at-least-32-characters', redirectUris: ['https://layla.amazon.com/api/skill/link/settings-test'] };
let server, base;
const token = id => jwt.sign({ id, token_version: 0 }, process.env.JWT_SECRET);
async function request(route, method = 'GET', body, id = 'admin', headers = {}) {
  const response = await fetch(base + route, { method, redirect: 'manual', headers: {
    ...(id ? { Authorization: 'Bearer ' + token(id) } : {}), ...headers,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, text, headers: response.headers };
}

async function main() {
  for (const id of ['admin', 'ordinary']) db.prepare(`INSERT INTO users (id, username, email, password_hash, role, created_at)
    VALUES (?, ?, ?, 'unused', ?, ?)`).run(id, id, id + '@example.test', id === 'admin' ? 'admin' : 'user', Date.now());
  assert.equal(alexaConfig().enabled, false);
  assert.equal(alexaConfig().skillId, '');
  assert.equal(alexaConfig().clientSecret, '');
  assert.equal(alexaConfig().clientId, 'taskwhack-alexa');
  assert.equal(alexaConfigured(), false);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const method of ['GET', 'PUT']) {
    assert.equal((await request('/api/admin/alexa', method, method === 'PUT' ? config : undefined, null)).status, 401);
    assert.equal((await request('/api/admin/alexa', method, method === 'PUT' ? config : undefined, 'ordinary')).status, 403);
  }
  assert.equal((await request('/api/admin/alexa/client-secret', 'GET', undefined, null)).status, 401);
  assert.equal((await request('/api/admin/alexa/client-secret', 'GET', undefined, 'ordinary')).status, 403);
  assert.equal((await request('/api/admin/alexa/client-secret')).data.clientSecret, '');
  assert.equal((await request('/api/alexa/skill', 'POST', {}, null)).status, 503);
  assert.equal((await request('/alexa/authorize', 'GET', undefined, null)).status, 503);
  let result = await request('/api/admin/alexa');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.data.clientSecretConfigured, false);
  assert.equal((await request('/api/admin/alexa', 'PUT', { enabled: true })).status, 400);
  result = await request('/api/admin/alexa', 'PUT', config);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.configured, true);
  assert.equal(result.data.clientSecretConfigured, true);
  assert.equal(result.data.clientSecret, undefined);
  assert(!result.text.includes(config.clientSecret));
  const revealed = await request('/api/admin/alexa/client-secret');
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.clientSecret, config.clientSecret);
  assert.equal(revealed.headers.get('cache-control'), 'private, no-store');
  assert.equal(revealed.headers.get('pragma'), 'no-cache');
  assert.equal(alexaConfig().skillId, config.skillId);
  assert.equal(alexaConfigured(), true);
  result = await request('/api/admin/alexa');
  assert(!result.text.includes(config.clientSecret));
  // The adapter was mounted while disabled, but becomes available without restart.
  assert.equal((await request('/api/alexa/skill', 'POST', {}, null)).status, 400, 'Configured endpoint rejects unsigned requests through the SDK');
  const original = alexaConfig();
  for (const body of [
    { enabled: 'true' }, { skillId: 'not-a-skill-id' }, { clientId: 'client with spaces' },
    { clientSecret: 'too-short' }, { redirectUris: 'https://example.test/callback' },
    { redirectUris: ['http://example.test/callback'] }, { redirectUris: ['https://user:pass@example.test/callback'] },
    { redirectUris: ['https://example.test/callback#fragment'] }, { redirectUris: ['https://example.test/callback?code=stolen'] },
    { redirectUris: [null] }, { redirectUris: [] }, { skillId: '' },
  ]) {
    assert.equal((await request('/api/admin/alexa', 'PUT', body)).status, 400, JSON.stringify(body));
    assert.deepEqual(alexaConfig(), original, 'Invalid saves must not change configuration');
  }
  const linked = issueAlexaTokens('ordinary', 0);
  result = await request('/api/admin/alexa', 'PUT', { clientSecret: '' });
  assert.equal(result.status, 200); assert.equal(alexaConfig().clientSecret, config.clientSecret);
  assert.equal(resolveAlexaUser(linked.access_token).id, 'ordinary', 'Unchanged settings preserve account links');
  const newSecret = 'replacement-secret-at-least-32-characters';
  await request('/api/admin/alexa', 'PUT', { clientSecret: newSecret });
  assert.equal(alexaConfig().clientSecret, newSecret);
  assert.equal((await request('/api/admin/alexa/client-secret')).data.clientSecret, newSecret);
  result = await request('/alexa/token', 'POST', { grant_type: 'refresh_token', refresh_token: linked.refresh_token }, null,
    { Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64') });
  assert.equal(result.status, 401, 'Old client secret stops working immediately');
  result = await request('/alexa/token', 'POST', { grant_type: 'refresh_token', refresh_token: linked.refresh_token }, null,
    { Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + newSecret).toString('base64') });
  assert.equal(result.status, 200, 'New secret is active without restarting the server');
  await request('/api/admin/alexa', 'PUT', { enabled: false });
  assert.equal((await request('/api/alexa/skill', 'POST', {}, null)).status, 503);
  await request('/api/admin/alexa', 'PUT', { enabled: true });
  assert.equal((await request('/api/alexa/skill', 'POST', {}, null)).status, 400);
  const query = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUris[0],
    scope: 'tasks:read tasks:write', response_type: 'code', state: 'settings-test' });
  assert.equal((await request('/alexa/authorize?' + query, 'GET', undefined, null)).status, 302);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_link_requests').get().n, 1);
  result = await request('/api/admin/alexa', 'PUT', { redirectUris: ['https://pitangui.amazon.com/api/skill/link/settings-test'] });
  assert.equal(result.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_link_requests').get().n, 0);
  assert.equal((await request('/alexa/authorize?' + query, 'GET', undefined, null)).status, 400, 'Old redirects stop being accepted immediately');
  const grants = db.prepare('SELECT COUNT(*) n FROM alexa_oauth_grants').get().n;
  assert(grants > 0);
  await request('/api/admin/alexa', 'PUT', { skillId: 'amzn1.ask.skill.replacement' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_oauth_grants').get().n, 0, 'Changing the skill identity revokes old account links');
  issueAlexaTokens('ordinary', 0);
  await request('/api/admin/alexa', 'PUT', { clientId: 'replacement-client' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_oauth_grants').get().n, 0, 'Changing client identity also revokes links');
  db.prepare("UPDATE users SET role = 'user' WHERE id = 'admin'").run();
  assert.equal((await request('/api/admin/alexa')).status, 403, 'Demoted admin cannot read settings with an old token');
  assert.equal((await request('/api/admin/alexa', 'PUT', { enabled: false })).status, 403);

  assert.equal((await request('/api/admin/alexa/client-secret')).status, 403, 'Demoted admin cannot reveal the secret');

  // Persist settings in a real SQLite file and reopen it across server processes.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'taskit-alexa-settings-'));
  const filename = path.join(folder, 'settings.db');
  const root = path.resolve(__dirname, '..');
  const child = source => spawnSync(process.execPath, ['-e', source], { cwd: root,
    env: { ...process.env, DB_PATH: filename }, encoding: 'utf8' });
  try {
    let run = child(`const db=require('./server/dist/db').default;
      require('./server/dist/services/alexa-settings').saveAlexaSettings(${JSON.stringify(config)}); db.close();`);
    assert.equal(run.status, 0, run.stderr);
    run = child(`const assert=require('node:assert/strict'); const db=require('./server/dist/db').default;
      const config=require('./server/dist/services/alexa-settings').alexaConfig();
      assert.equal(config.skillId,${JSON.stringify(config.skillId)}); assert.equal(config.clientSecret,${JSON.stringify(config.clientSecret)});
      assert.equal(config.enabled,true); assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_settings').get().n,1); db.close();`);
    assert.equal(run.status, 0, run.stderr);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  console.log('Alexa admin settings: authorization, secret handling, validation, persistence, live routing and identity-change revocation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
