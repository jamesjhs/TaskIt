const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.DB_PATH = ':memory:';
process.env.DB_ENCRYPTION_KEY = '';
process.env.JWT_SECRET = 'selection-test-only';
const db = require('../server/dist/db').default;
const { createAlexaSkill } = require('../server/dist/services/alexa-skill');
const { issueAlexaTokens } = require('../server/dist/services/alexa-account-linking');
const { saveAlexaTask } = require('../server/dist/services/alexa-tasks');
const appId = 'amzn1.ask.skill.selection-test';
let attrs = {}, sessionId = randomUUID(), access;
const reminders = [];
const skill = createAlexaSkill(appId, async (url, options) => {
  if (url.endsWith('/settings/System.timeZone')) return { ok: true, json: async () => 'Europe/London' };
  reminders.push(JSON.parse(options.body));
  return { ok: true, status: 201 };
});
const draft = { date: '2099-01-10', timeZone: 'Europe/London', interval: null, unit: null, subtasks: [] };
const task = (title, user = 'owner', extra = {}) => saveAlexaTask(user, { ...draft, title, ...extra });
const speech = result => result.response.outputSpeech?.ssml || '';
const screen = result => result.response.directives?.find(d => d.type === 'Alexa.Presentation.APL.RenderDocument');
function envelope(name, slots = {}, options = {}) {
  const user = { userId: 'amazon-test', accessToken: options.access || access,
    permissions: { scopes: { 'alexa::alerts:reminders:skill:readwrite': { status: 'GRANTED' } } } };
  return { version: '1.0', session: { new: false, sessionId: options.sessionId || sessionId,
    application: { applicationId: appId }, user, attributes: structuredClone(attrs) },
    context: { System: { application: { applicationId: appId }, user,
      device: { deviceId: 'test-device', supportedInterfaces: options.screen ? { 'Alexa.Presentation.APL': {} } : {} },
      apiEndpoint: 'https://api.eu.amazonalexa.com', apiAccessToken: 'mock-api-token' } },
    request: { type: 'IntentRequest', requestId: options.requestId || randomUUID(), locale: 'en-GB',
      timestamp: new Date().toISOString(), intent: { name,
        slots: Object.fromEntries(Object.entries(slots).map(([name, value]) => [name, { name, value }])) } } };
}
function storedAttributes() {
  const row = db.prepare("SELECT state FROM alexa_dialogues WHERE session_id = ? AND user_id = 'owner'").get(sessionId);
  return { taskwhack: row ? JSON.parse(row.state) : {} };
}
async function invoke(name, slots, options) {
  const result = await skill.invoke(envelope(name, slots, options)); attrs = storedAttributes(); return result;
}
function touch(render, action, id = '', options = {}) {
  const e = envelope('unused', {}, { ...options, screen: true });
  e.context['Alexa.Presentation.APL'] = { token: render.token };
  e.request = { type: 'Alexa.Presentation.APL.UserEvent', token: render.token,
    arguments: [render.token, action, id], requestId: options.requestId || randomUUID(),
    locale: 'en-GB', timestamp: new Date().toISOString() };
  return e;
}
async function tap(render, action, id = '') {
  const result = await skill.invoke(touch(render, action, id)); attrs = storedAttributes(); return result;
}
function fresh() { sessionId = randomUUID(); attrs = {}; }

async function main() {
  const { relativeDueDate } = require('../server/dist/services/alexa-dates');
  const { zonedTimestamp } = require('../server/dist/services/alexa-tasks');
  const zone = 'Europe/London', noon = zonedTimestamp('2026-03-29', '12:00', zone);
  for (const [date, expected] of [
    [null, 'no due date'], ['2026-03-29', 'due today'], ['2026-03-30', 'due in 1 day'],
    ['2026-04-04', 'due in 6 days'], ['2026-04-05', 'due in 1 week'], ['2026-04-07', 'due in 1 week and 2 days'],
    ['2026-04-12', 'due in 2 weeks'], ['2026-03-28', 'overdue by 1 day'], ['2026-03-23', 'overdue by 6 days'],
    ['2026-03-22', 'overdue by 1 week'], ['2026-03-20', 'overdue by 1 week and 2 days'], ['2026-03-15', 'overdue by 2 weeks'],
  ]) assert.equal(relativeDueDate(date ? zonedTimestamp(date, '00:00', zone) : null, zone, noon), expected);
  for (const [day, next] of [['2026-03-29', '2026-03-30'], ['2026-10-25', '2026-10-26']]) {
    const now = zonedTimestamp(day, '23:30', zone), due = zonedTimestamp(day, '00:00', zone);
    assert.equal(relativeDueDate(due, zone, now), 'due today');
    assert.equal(relativeDueDate(zonedTimestamp(next, '00:00', zone), zone, now), 'due in 1 day');
    assert.equal(relativeDueDate(due, zone, zonedTimestamp(next, '00:01', zone)), 'overdue by 1 day');
  }
  const sameInstant = Date.parse('2026-03-29T00:30:00Z'), nextInstant = Date.parse('2026-03-29T12:00:00Z');
  assert.equal(relativeDueDate(nextInstant, 'America/Los_Angeles', sameInstant), 'due in 1 day');
  assert.equal(relativeDueDate(nextInstant, 'Pacific/Auckland', sameInstant), 'due in 1 day');
  assert.equal(relativeDueDate(Date.parse('2027-01-01T00:00:00Z'), 'UTC', Date.parse('2026-12-31T12:00:00Z')), 'due in 1 day');
  const realNow = Date.now; let clock = zonedTimestamp('2026-03-29', '23:59', zone); Date.now = () => clock;
  try {
    db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at, push_time_zone)
      VALUES ('owner', 'owner', 'owner@example.test', 'unused', ?, ?)`).run(clock, zone);
    access = issueAlexaTokens('owner', 0).access_token;
    const today = task('Today sample', 'owner', { date: '2026-03-29', timeZone: zone });
    task('Late sample', 'owner', { date: '2026-03-20', timeZone: zone });
    task('Future sample', 'owner', { date: '2026-04-05', timeZone: zone });
    const launch = envelope('unused', {}, { screen: true }); launch.request = { ...launch.request, type: 'LaunchRequest' }; delete launch.request.intent;
    let result = await skill.invoke(launch); attrs = storedAttributes();
    assert.match(speech(result), /overdue by 1 week and 2 days/); assert.match(speech(result), /due today/); assert.match(speech(result), /due in 1 week/);
    const spoken = speech(result), displayed = JSON.stringify(screen(result).datasources);
    for (const text of [spoken, displayed]) assert.doesNotMatch(text, /Europe\/London|en-GB|en-US|UTC|2026|29 Mar|5 Apr/);
    assert(screen(result).datasources.taskwhack.actions.some(a => a.label.includes('due today') && a.taskId === today));
    // Refresh old stored presentation strings without changing the saved IDs/revisions.
    const row = db.prepare('SELECT state FROM alexa_dialogues WHERE session_id = ?').get(sessionId), state = JSON.parse(row.state);
    state.choices.items[0].speechLabel = 'Old absolute date 20 March 2026 in Europe/London';
    state.choices.items[0].label = state.choices.items[0].speechLabel;
    db.prepare('UPDATE alexa_dialogues SET state = ? WHERE session_id = ?').run(JSON.stringify(state), sessionId);
    result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); assert.doesNotMatch(speech(result), /March|2026|Europe\/London/);
    await invoke('SelectContextIntent', { choice: 'due today' }); assert.equal(attrs.taskwhack.selectedTask.id, today);
    result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /due today/); assert.doesNotMatch(speech(result), /Europe\/London|2026/);
    await invoke('ListTasksIntent'); clock = zonedTimestamp('2026-03-30', '00:01', zone);
    result = await invoke('SelectContextIntent', { choice: 'due today' }); assert.match(speech(result), /changed|no longer/);
    result = await invoke('ListTasksIntent'); assert.match(speech(result), /overdue by 1 day/);
    assert.doesNotMatch(speech(result), /Europe\/London|2026|en-GB/);
    // Exact scheduling details remain in a requested reminder confirmation.
    task('Reminder sample', 'owner', { date: '2099-01-10', timeZone: zone });
    await invoke('SetReminderIntent', { taskName: 'Reminder sample' });
    result = await invoke('ReminderTimeIntent', { time: '09:00' }); assert.match(speech(result), /2099-01-10.*Europe\/London/);
    assert.equal(reminders.length, 0);
  } finally { Date.now = realNow; }
  console.log('Alexa relative dates: launch/screen/detail readouts, singular/plural weeks/days, DST, local/year boundaries, old labels, stale date choices and reminder confirmation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());


