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
  return { ok: true, status: 201, json: async () => ({ alertToken: 'mock-alert-' + Math.random() }) };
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
  const fs = require('node:fs');
  const { HELP_EXAMPLES: examples, HELP_PAGES, helpTopicPage } = require('../server/dist/services/alexa-help');
  const { dateInZone } = require('../server/dist/services/alexa-tasks');
  const tomorrow = new Date(Date.parse(dateInZone(Date.now(), 'Europe/London')) + 86400000).toISOString().slice(0, 10);
  const taskCount = () => db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  const children = id => db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY sort_order').all(id);
  const example = (key, slots) => invoke(examples[key].intent, { ...(examples[key].slots || {}), ...slots });
  // Every quoted example has a matching intent/sample in both locale models.
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const locale of ['en-GB', 'en-US']) {
    const language = JSON.parse(fs.readFileSync(`alexa/skill-package/interactionModels/custom/${locale}.json`)).interactionModel.languageModel;
    for (const e of Object.values(examples)) {
      const intent = language.intents.find(i => i.name === e.intent); assert(intent, e.intent);
      assert(intent.samples.some(sample => new RegExp('^' + sample.split(/(\{[^}]+\})/).map(p => p.startsWith('{') ? '.+?' : escape(p)).join('') + '$', 'i').test(e.spoken)), e.spoken);
    }
    for (const [intent, sample] of [['WhatCanIDoIntent', 'what can i do'], ['MoreHelpIntent', 'more help'], ['ResumeHelpIntent', 'resume']]) assert(language.intents.find(i => i.name === intent).samples.includes(sample));
    assert.equal(language.types.find(t => t.name === 'HELP_TOPIC').values.length, HELP_PAGES.length);
  }
  const unlinked = await skill.invoke(envelope('WhatCanIDoIntent', {}, { access: 'invalid-test-token' }));
  assert.match(speech(unlinked), /link your TaskWhack account.*After linking/); assert.equal(unlinked.response.card.type, 'LinkAccount');
  assert.equal(taskCount(), 0);
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users
    (id, username, email, password_hash, created_at, push_time_zone) VALUES (?, ?, ?, 'unused', ?, 'Europe/London')`).run(user, user, user + '@example.test', Date.now());
  access = issueAlexaTokens('owner', 0).access_token; const otherAccess = issueAlexaTokens('other', 0).access_token;
  const launch = envelope('unused', {}, { screen: true }); launch.request = { ...launch.request, type: 'LaunchRequest' }; delete launch.request.intent;
  let result = await skill.invoke(launch); attrs = storedAttributes(); assert.match(speech(result), /what can I do/);
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /clear the filters|create a task/); assert.doesNotMatch(speech(result), /first one/);
  result = await invoke('WhatCanIDoIntent', {}, { screen: true });
  for (let page = 0; page < HELP_PAGES.length; page++) {
    assert.equal(attrs.taskwhack.help.page, page); assert(speech(result).includes(HELP_PAGES[page].title)); assert(speech(result).length < 1800);
    assert(!screen(result).datasources.taskwhack.actions.some(a => a.action === 'confirm'));
    if (page < HELP_PAGES.length - 1) result = await tap(screen(result), 'helpMore');
  }
  await invoke('MoreHelpIntent'); assert.equal(attrs.taskwhack.help.page, HELP_PAGES.length - 1);
  await invoke('AMAZON.PreviousIntent'); assert.equal(attrs.taskwhack.help.page, HELP_PAGES.length - 2);
  await invoke('AMAZON.YesIntent'); await invoke('AMAZON.NoIntent'); assert.equal(taskCount(), 0); assert.equal(reminders.length, 0);
  // Follow the creation instructions, asking for help at each question.
  await invoke('HelpTopicIntent', { topic: 'creating tasks' }); assert.equal(attrs.taskwhack.help.page, helpTopicPage('creation'));
  await example('create'); assert.equal(attrs.taskwhack.help, undefined); assert.equal(attrs.taskwhack.stage, 'title');
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /called followed/);
  await example('title'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /due followed/);
  await example('due', { date: tomorrow }); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /repeat.*yes.*no/);
  await invoke('AMAZON.NoIntent'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /checklist item.*yes.*no/);
  result = await invoke('AMAZON.NoIntent', {}, { screen: true }); const oldCreateScreen = screen(result);
  await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); assert.equal(taskCount(), 0);
  await tap(oldCreateScreen, 'confirm'); assert.equal(taskCount(), 0);
  await invoke('ResumeHelpIntent'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /yes to create/);
  result = await invoke('AMAZON.RepeatIntent'); assert.match(speech(result), /Create water plants/);
  await invoke('AMAZON.YesIntent'); assert.equal(taskCount(), 1);
  const parent = db.prepare("SELECT id FROM tasks WHERE title = 'water plants'").get().id;
  // Follow task-list and checklist examples through a real saved child.
  await invoke('WhatCanIDoIntent'); await example('list'); await example('openFirst');
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /add another subtask/); assert.doesNotMatch(speech(result), /first one/);
  await example('add'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /Say subtask/);
  result = await example('childTitle'); assert.match(speech(result), /Add save the receipts to water plants/);
  await invoke('HelpTopicIntent', { topic: 'checklists' }); await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 0);
  result = await invoke('ResumeHelpIntent'); assert.match(speech(result), /Add save the receipts to water plants/);
  await invoke('AMAZON.YesIntent'); assert.equal(children(parent).length, 1);
  await example('openFirst'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /complete this subtask/);
  await example('completeChild'); await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); assert.equal(children(parent)[0].completed, 0);
  await invoke('ResumeHelpIntent'); await invoke('AMAZON.YesIntent'); assert.equal(children(parent)[0].completed, 1);
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(parent).status, 'started');
  // Reminder examples reach explicit confirmation, and help cannot send a reminder.
  await invoke('HelpTopicIntent', { topic: 'alexa reminders' }); await example('reminder');
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /at nine/);
  await example('time'); await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 0);
  result = await invoke('ResumeHelpIntent', {}, { screen: true }); assert.match(speech(result), /Set one Alexa reminder.*water plants/);
  assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'confirm'));
  await invoke('AMAZON.YesIntent'); assert.equal(reminders.length, 1);
  // Completing the first ordinary task after the guide still requires a new confirmation.
  await invoke('HelpTopicIntent', { topic: 'completing tasks' }); await example('list'); await example('complete');
  assert.equal(attrs.taskwhack.pendingAction.taskId, parent);
  await invoke('WhatCanIDoIntent'); result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /Nothing has been changed/);
  assert.notEqual(db.prepare('SELECT status FROM tasks WHERE id = ?').get(parent).status, 'complete');
  await invoke('ResumeHelpIntent'); await invoke('AMAZON.YesIntent'); assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(parent).status, 'complete');
  // Empty options/full checklists never suggest an impossible first selection or addition.
  await invoke('HelpTopicIntent', { topic: 'filters' }); await example('overdue');
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /clear the filters/); await example('clear');
  await example('groups'); result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /no available options/); assert.doesNotMatch(speech(result), /first one/);
  await invoke('HelpTopicIntent', { topic: 'filters' }); await example('types');
  const picker = structuredClone(attrs.taskwhack.filterPicker);
  result = await invoke('AMAZON.HelpIntent'); assert.match(speech(result), /first one/);
  await example('openFirst'); assert.equal(attrs.taskwhack.filters.typeId, picker.items[0].id);
  const full = task('Full checklist', 'owner', { subtasks: Array.from({ length: 50 }, (_, i) => 'Done ' + i) });
  db.prepare('UPDATE task_subtasks SET completed = 1 WHERE task_id = ?').run(full);
  await invoke('OpenTaskIntent', { taskName: 'Full checklist' }); result = await invoke('AMAZON.HelpIntent'); assert.doesNotMatch(speech(result), /add another|first one/);
  const sporadic = task('Sporadic checklist', 'owner', { subtasks: ['Read me'] }); db.prepare('UPDATE tasks SET is_sporadic = 1 WHERE id = ?').run(sporadic);
  await invoke('OpenTaskIntent', { taskName: 'Sporadic checklist' }); await example('openFirst');
  result = await invoke('AMAZON.HelpIntent'); assert.doesNotMatch(speech(result), /Say complete this subtask/); assert.match(speech(result), /website/);
  // Stale/resumed confirmations, action changes, unknown intents and isolation fail safely.
  const guarded = task('Guarded task');
  await invoke('CompleteTaskIntent', { taskName: 'Guarded task' }); await invoke('WhatCanIDoIntent');
  db.prepare('UPDATE tasks SET due_date = due_date + 1 WHERE id = ?').run(guarded);
  result = await invoke('ResumeHelpIntent'); assert.match(speech(result), /changed|no longer/); await invoke('AMAZON.YesIntent');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(guarded).status, 'not_started');
  await invoke('CompleteTaskIntent', { taskName: 'Guarded task' }); await invoke('WhatCanIDoIntent');
  await invoke('UnknownIntent'); await invoke('AMAZON.YesIntent'); assert(attrs.taskwhack.help);
  // A context-dependent example at the wrong moment cannot re-arm an old completion.
  await example('openFirst'); await invoke('AMAZON.YesIntent'); assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(guarded).status, 'not_started');
  await invoke('CompleteTaskIntent', { taskName: 'Guarded task' }); result = await invoke('WhatCanIDoIntent', {}, { screen: true });
  const guideScreen = screen(result);
  result = await skill.invoke(touch(guideScreen, 'helpResume', '', { access: otherAccess })); assert.match(speech(result), /no longer/);
  await invoke('AMAZON.CancelIntent'); await invoke('AMAZON.YesIntent'); assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(guarded).status, 'not_started');
  await invoke('CompleteTaskIntent', { taskName: 'Guarded task' }); await invoke('WhatCanIDoIntent');
  db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
  await invoke('ResumeHelpIntent'); await invoke('AMAZON.YesIntent'); assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(guarded).status, 'not_started');
  assert.equal(reminders.length, 1);
  console.log('Alexa help: every example matches both models and works through real SDK flows; context, empty/full/unsupported cases, pause/resume, explicit confirmation, stale state, tokens and isolation passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());


