const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'alexa-integration-test-only';
const alexaSettings = { enabled: true, skillId: 'amzn1.ask.skill.test-taskwhack', clientId: 'taskwhack-test',
  clientSecret: 'test-client-secret-at-least-32-characters', redirectUris: ['https://layla.amazon.com/api/skill/link/test-vendor'] };
const express = require('express');
const jwt = require('jsonwebtoken');
const { TimestampVerifier } = require('ask-sdk-express-adapter');
const db = require('../server/dist/db').default;
const { createAlexaSkill } = require('../server/dist/services/alexa-skill');
const { resolveAlexaUser, tokenHash } = require('../server/dist/services/alexa-account-linking');
const { saveAlexaSettings } = require('../server/dist/services/alexa-settings');
saveAlexaSettings(alexaSettings);
const { saveAlexaTask, zonedTimestamp, dateInZone } = require('../server/dist/services/alexa-tasks');
let server, base, attrs = {}, access;
const reminderCalls = [];
const fakeApi = async (url, options) => {
  if (url.endsWith('/settings/System.timeZone')) return { ok: true, json: async () => 'Europe/London' };
  reminderCalls.push({ url, options, body: JSON.parse(options.body) });
  return { ok: true, status: 201, json: async () => ({ alertToken: 'test-alert' }) };
};
const skill = createAlexaSkill(alexaSettings.skillId, fakeApi);
const app = express();
// Match production ordering: no body parser before Amazon's verification adapter.
app.use('/api/alexa/skill', require('../server/dist/routes/alexa-skill').createAlexaSkillRouter());
app.use(express.json()); app.use(express.urlencoded({ extended: false }));
app.use('/alexa', require('../server/dist/routes/alexa').default);
app.use('/api/tasks', require('../server/dist/routes/tasks').default);
const webToken = id => jwt.sign({ id, username: id, token_version: 0 }, process.env.JWT_SECRET);
async function http(route, { method = 'GET', body, token, basic } = {}) {
  const response = await fetch(base + route, { method, redirect: 'manual', headers: {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
    ...(basic ? { Authorization: 'Basic ' + basic } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, location: response.headers.get('location'), data };
}
const basic = Buffer.from(alexaSettings.clientId + ':' + alexaSettings.clientSecret).toString('base64');
const authorizationQuery = (extra = {}) => new URLSearchParams({ client_id: alexaSettings.clientId,
  redirect_uri: alexaSettings.redirectUris[0], response_type: 'code', state: 'original-amazon-state', scope: 'tasks:read tasks:write', ...extra });
async function link(id = 'owner') {
  const start = await http('/alexa/authorize?' + authorizationQuery());
  assert.equal(start.status, 302);
  const requestId = new URL(start.location, base).searchParams.get('request');
  const consent = await http('/alexa/consent', { method: 'POST', token: webToken(id), body: { requestId, allow: true } });
  assert.equal(consent.status, 200);
  const redirect = new URL(consent.data.redirect);
  assert.equal(redirect.searchParams.get('state'), 'original-amazon-state');
  const code = redirect.searchParams.get('code');
  assert.equal(db.prepare('SELECT code_hash FROM alexa_oauth_codes WHERE code_hash = ?').get(tokenHash(code)).code_hash, tokenHash(code));
  return { code, requestId };
}
async function exchange(code, extra = {}) {
  return http('/alexa/token', { method: 'POST', basic, body: { grant_type: 'authorization_code', code,
    redirect_uri: alexaSettings.redirectUris[0], ...extra } });
}
function envelope(name, slots = {}, options = {}) {
  const user = { userId: 'alexa-user', accessToken: access,
    permissions: options.permissions === false ? {} : { scopes: { 'alexa::alerts:reminders:skill:readwrite': { status: 'GRANTED' } } } };
  return { version: '1.0', session: { new: false, sessionId: 'test-session', application: { applicationId: alexaSettings.skillId },
    user, attributes: structuredClone(attrs) },
    context: { System: { application: { applicationId: alexaSettings.skillId }, user,
      device: { deviceId: 'echo-test', supportedInterfaces: options.screen ? { 'Alexa.Presentation.APL': {} } : {} },
      apiEndpoint: options.endpoint || 'https://api.eu.amazonalexa.com', apiAccessToken: 'amazon-api-token' } },
    request: { type: name === 'LaunchRequest' ? name : 'IntentRequest', requestId: options.requestId || randomUUID(),
      timestamp: new Date().toISOString(), locale: 'en-GB', intent: { name,
        slots: Object.fromEntries(Object.entries(slots).map(([name, value]) => [name, { name, value }])) } } };
}
async function invoke(name, slots, options) {
  const result = await skill.invoke(envelope(name, slots, options));
  attrs = result.sessionAttributes;
  return result;
}
const speech = result => result.response.outputSpeech?.ssml || '';

async function main() {
  for (const id of ['owner', 'other']) db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at)
    VALUES (?, ?, ?, 'unused', ?)`).run(id, id, id + '@example.test', Date.now());
  db.prepare("UPDATE users SET push_time_zone = 'Europe/London' WHERE id = 'owner'").run();
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await http('/alexa/authorize?' + authorizationQuery({ redirect_uri: 'https://evil.test/steal' }))).status, 400);
  assert.equal((await http('/alexa/authorize?' + authorizationQuery({ scope: 'admin' }))).status, 400);
  const { code, requestId } = await link();
  assert.equal((await http('/alexa/consent', { method: 'POST', token: webToken('owner'), body: { requestId, allow: true } })).status, 400, 'Consent is single use');
  assert.equal((await exchange(code, { redirect_uri: 'https://evil.test' })).status, 400);
  const tokens = await exchange(code); assert.equal(tokens.status, 200); access = tokens.data.access_token;
  assert.equal(resolveAlexaUser(access).id, 'owner');
  assert.equal((await exchange(code)).status, 400, 'Authorization codes are single use');
  assert.equal((await http('/api/tasks', { token: access })).status, 401, 'Alexa tokens cannot access general APIs');
  assert.equal((await http('/alexa/token', { method: 'POST', body: { client_id: alexaSettings.clientId, client_secret: 'wrong', grant_type: 'refresh_token', refresh_token: tokens.data.refresh_token } })).status, 401);
  const refreshed = await http('/alexa/token', { method: 'POST', basic, body: { grant_type: 'refresh_token', refresh_token: tokens.data.refresh_token } });
  assert.equal(refreshed.status, 200); assert.equal(resolveAlexaUser(access), undefined); access = refreshed.data.access_token;
  assert.equal((await http('/alexa/token', { method: 'POST', basic, body: { grant_type: 'refresh_token', refresh_token: tokens.data.refresh_token } })).status, 400);
  const expired = await link(); db.prepare('UPDATE alexa_oauth_codes SET expires_at = 0').run();
  assert.equal((await exchange(expired.code)).status, 400);
  const cancelStart = await http('/alexa/authorize?' + authorizationQuery());
  const cancelled = await http('/alexa/consent', { method: 'POST', token: webToken('owner'), body: {
    requestId: new URL(cancelStart.location, base).searchParams.get('request'), allow: false } });
  assert.equal(new URL(cancelled.data.redirect).searchParams.get('error'), 'access_denied');

  const draft = { title: 'Private task', date: '2099-01-10', timeZone: 'Europe/London', interval: null, unit: null, subtasks: [] };
  saveAlexaTask('other', draft);
  const shared = saveAlexaTask('other', { ...draft, title: 'Assigned task' });
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('group', 'Group', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES ('group', 'owner', 'member', ?)").run(Date.now());
  db.prepare("UPDATE tasks SET group_id = 'group' WHERE created_by = 'other'").run();
  db.prepare('INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)').run(shared, 'owner');
  const own = saveAlexaTask('owner', { ...draft, title: 'Pay bills', subtasks: ['Check balance', 'Paid item'] });
  db.prepare("UPDATE task_subtasks SET completed = 1 WHERE title = 'Paid item'").run();
  let result = await invoke('ListTasksIntent', {}, { screen: true });
  assert.match(speech(result), /Pay bills/); assert.match(speech(result), /Check balance/);
  assert.match(speech(result), /Assigned task/); assert.doesNotMatch(speech(result), /Private task|Paid item/);
  assert.equal(result.response.directives[0].type, 'Alexa.Presentation.APL.RenderDocument');
  result = await invoke('ListTasksIntent'); assert.equal(result.response.directives, undefined, 'Voice-only Echo receives no APL');
  result = await invoke('ListSubtasksIntent', { taskName: 'Private task' }); assert.match(speech(result), /could not find/);
  for (let i = 0; i < 7; i++) saveAlexaTask('owner', { ...draft, title: 'Page task ' + i });
  await invoke('ListTasksIntent'); result = await invoke('AMAZON.NextIntent'); assert.equal(result.sessionAttributes.taskwhack.listOffset, 3);
  result = await invoke('ListSubtasksIntent', { taskName: 'Pay bills' }); assert.match(speech(result), /1 outstanding subtasks/);

  let count = db.prepare("SELECT COUNT(*) n FROM tasks WHERE created_by = 'owner'").get().n;
  await invoke('CreateTaskIntent'); await invoke('CaptureTextIntent', { title: 'Wash dishes' });
  await invoke('DueDateIntent', { date: '2099-W02' }); assert.equal(attrs.taskwhack.stage, 'date');
  await invoke('DueDateIntent', { date: '2099-02-28' }); await invoke('AMAZON.YesIntent');
  await invoke('RecurrenceIntent', { interval: '2', unit: 'weeks' }); await invoke('AMAZON.YesIntent');
  await invoke('CaptureTextIntent', { title: 'Rinse plates' }); await invoke('AMAZON.NoIntent');
  assert.equal(attrs.taskwhack.stage, 'confirm');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE created_by = 'owner'").get().n, count, 'Draft is not saved until confirmed');
  const confirmation = envelope('AMAZON.YesIntent');
  result = await skill.invoke(confirmation); attrs = result.sessionAttributes;
  assert.match(speech(result), /Created Wash dishes/);
  const saved = db.prepare("SELECT * FROM tasks WHERE title = 'Wash dishes'").get();
  assert.equal(saved.created_by, 'owner'); assert.equal(saved.recur_interval, 2); assert.equal(saved.recur_unit, 'weeks');
  assert.equal(db.prepare('SELECT title FROM task_subtasks WHERE task_id = ?').get(saved.id).title, 'Rinse plates');
  await skill.invoke(confirmation);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE title = 'Wash dishes'").get().n, 1, 'Retries cannot create duplicate tasks');
  await invoke('CreateTaskIntent', { title: 'Discard me' }); await invoke('AMAZON.NoIntent');
  await invoke('AMAZON.NoIntent'); await invoke('AMAZON.NoIntent'); await invoke('AMAZON.NoIntent');
  assert.equal(db.prepare("SELECT id FROM tasks WHERE title = 'Discard me'").get(), undefined);

  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('ReminderTimeIntent', { time: '09:00' });
  result = await invoke('AMAZON.YesIntent', {}, { permissions: false });
  assert.equal(result.response.card.type, 'AskForPermissionsConsent'); assert.equal(reminderCalls.length, 0);
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('ReminderTimeIntent', { time: '09:00' });
  const reminderConfirmation = envelope('AMAZON.YesIntent');
  result = await skill.invoke(reminderConfirmation); attrs = result.sessionAttributes;
  assert.match(speech(result), /reminder for Pay bills is set/); assert.equal(reminderCalls.length, 1);
  assert.equal(reminderCalls[0].body.trigger.scheduledTime, '2099-01-10T09:00:00.000Z');
  assert.equal(reminderCalls[0].body.trigger.timeZoneId, 'Europe/London');
  await skill.invoke(reminderConfirmation); assert.equal(reminderCalls.length, 1, 'Retries cannot create duplicate reminders');
  await invoke('SetReminderIntent', { taskName: 'Pay bills' }); await invoke('ReminderTimeIntent', { time: '09:00' });
  db.prepare('UPDATE tasks SET due_date = due_date + 86400000 WHERE id = ?').run(own);
  result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed/); assert.equal(reminderCalls.length, 1);
  await invoke('SetReminderIntent', { taskName: 'Assigned task' });
  await invoke('ReminderTimeIntent', { time: '09:00' });
  result = await invoke('AMAZON.YesIntent', {}, { endpoint: 'https://attacker.test' });
  assert.match(speech(result), /unavailable/); assert.equal(reminderCalls.length, 1);

  assert.equal(zonedTimestamp('2027-07-01', '09:00', 'Europe/London'), Date.parse('2027-07-01T08:00:00Z'));
  assert.throws(() => zonedTimestamp('2027-03-28', '01:30', 'Europe/London'), /clocks change/);
  assert.throws(() => zonedTimestamp('2027-02-30', '09:00', 'Europe/London'), /invalid/);
  assert.equal(dateInZone(zonedTimestamp('2027-07-01', '00:00', 'America/New_York'), 'America/New_York'), '2027-07-01');
  const wrongSkill = envelope('ListTasksIntent'); wrongSkill.context.System.application.applicationId = 'wrong-skill';
  await assert.rejects(() => skill.invoke(wrongSkill), /ID verification/);
  assert.equal((await http('/api/alexa/skill', { method: 'POST', body: envelope('CreateTaskIntent') })).status, 400, 'Unsigned requests rejected by Amazon SDK');
  await assert.rejects(() => new TimestampVerifier().verify(JSON.stringify({ request: { timestamp: '2000-01-01T00:00:00Z' } })));
  db.prepare("UPDATE users SET locked_until = ? WHERE id = 'owner'").run(Date.now() + 60000);
  assert.equal(resolveAlexaUser(access), undefined);
  db.prepare("UPDATE users SET locked_until = NULL, token_version = 1 WHERE id = 'owner'").run();
  assert.equal(resolveAlexaUser(access), undefined, 'Password/session-version changes invalidate Alexa');
  db.prepare("UPDATE users SET token_version = 0 WHERE id = 'owner'").run();
  assert.equal((await http('/alexa/connection', { method: 'DELETE', token: webToken('owner') })).status, 204);
  assert.equal(resolveAlexaUser(access), undefined); assert.equal(db.prepare("SELECT * FROM alexa_requests WHERE user_id = 'owner'").get(), undefined);
  result = await invoke('ListTasksIntent'); assert.equal(result.response.card.type, 'LinkAccount');
  const retained = await link('other'); await exchange(retained.code);
  db.prepare("DELETE FROM alexa_requests WHERE user_id = 'other'").run();
  // Foreign keys cascade new integration data when an account is deleted.
  db.prepare('DELETE FROM task_subtasks WHERE task_id IN (SELECT id FROM tasks)').run();
  db.prepare('DELETE FROM task_assignees').run(); db.prepare('DELETE FROM tasks').run();
  db.prepare('DELETE FROM group_members').run(); db.prepare('DELETE FROM groups').run();
  db.prepare("DELETE FROM user_skills WHERE user_id = 'other'").run();
  db.prepare("DELETE FROM user_achievements WHERE user_id = 'other'").run();
  db.prepare("DELETE FROM users WHERE id = 'other'").run();
  assert.equal(db.prepare("SELECT * FROM alexa_oauth_grants WHERE user_id = 'other'").get(), undefined);
  saveAlexaSettings({ enabled: false });
  assert.equal((await http('/alexa/authorize?' + authorizationQuery())).status, 503);
  console.log('Alexa OAuth, isolation, dialogues, recurrence, reminders, deduplication, request verification and revocation tests passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
