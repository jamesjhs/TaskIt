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

let server;
function preview(name, result) {
  if (process.env.ALEXA_NOTE_PREVIEWS !== '1') return;
  const fs = require('node:fs'); fs.mkdirSync('outputs/alexa-prompt08', { recursive: true });
  fs.writeFileSync('outputs/alexa-prompt08/' + name + '.json', JSON.stringify(screen(result), null, 2) + '\n');
}
async function main() {
  const { HELP_EXAMPLES: examples } = require('../server/dist/services/alexa-help');
  const { noteParts, NOTE_PART_BUDGET, ALEXA_NOTE_LIMIT } = require('../server/dist/services/alexa-notes');
  const { escapeAlexa } = require('../server/dist/services/alexa-presentation');
  for (const user of ['owner', 'other']) db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at, push_time_zone)
    VALUES (?, ?, ?, 'unused', ?, 'Europe/London')`).run(user, user, user + '@example.test', Date.now());
  access = issueAlexaTokens('owner', 0).access_token;
  const otherAccess = issueAlexaTokens('other', 0).access_token;
  const row = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  const notes = id => db.prepare('SELECT * FROM task_notes WHERE task_id = ? ORDER BY created_at, id').all(id);
  const express = require('express'), jwt = require('jsonwebtoken');
  const app = express(); app.use(express.json()); app.use('/tasks', require('../server/dist/routes/tasks').default);
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  async function web(path, method = 'GET', body, expected = method === 'POST' ? 201 : 200) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/tasks/${path}`, { method,
      headers: { Authorization: 'Bearer ' + jwt.sign({ id: 'owner', token_version: 0 }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.equal(response.status, expected); return response.json();
  }
  const example = key => invoke(examples[key].intent, examples[key].slots);
  const privateText = 'Private note content must not be read automatically';
  const bills = task('pay bills'); const existing = await web(bills + '/notes', 'POST', { note: privateText });
  db.prepare("UPDATE tasks SET details = 'Separate private description' WHERE id = ?").run(bills);
  // Launch, lists, ordinary details, help and append success never read existing note bodies.
  let result = await invoke('ListTasksIntent', {}, { screen: true }); assert(!JSON.stringify(result).includes(privateText));
  result = await invoke('OpenTaskIntent', { taskName: 'pay bills' }, { screen: true }); assert(!JSON.stringify(result).includes(privateText));
  assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'notes')); assert(screen(result).datasources.taskwhack.actions.some(a => a.action === 'addNote'));
  await invoke('HelpTopicIntent', { topic: 'notes' }); result = await example('notesRead');
  assert.match(speech(result), /Task notes for.*pay bills/); assert(speech(result).includes(privateText)); assert(!JSON.stringify(result).includes('Separate private description'));
  assert.match(speech(result), /By owner, added today/); assert(!result.sessionAttributes?.taskwhack);
  // Exact taught append -> capture -> repeat/help -> confirmation -> shared append, no overwrite.
  await invoke('HelpTopicIntent', { topic: 'adding notes' }); result = await example('noteAdd'); assert.match(speech(result), /up to 300 characters/);
  assert.equal(notes(bills).length, 1); result = await example('noteText'); assert.equal(notes(bills).length, 1);
  await invoke('AMAZON.HelpIntent'); result = await invoke('AMAZON.RepeatIntent', {}, { screen: true });
  assert.match(speech(result), /the electricity payment has been made/); preview('note-confirmation-preview-input', result);
  const event = touch(screen(result), 'confirm'); const taskBefore = row(bills);
  result = await skill.invoke(event); attrs = storedAttributes(); assert.match(speech(result), /Added the task note/);
  assert(!JSON.stringify(result).includes(privateText)); assert.equal(notes(bills).length, 2);
  assert.deepEqual(notes(bills).find(n => n.id === existing.id).note, privateText); assert.equal(row(bills).details, 'Separate private description');
  assert.deepEqual(row(bills), taskBefore); const added = notes(bills).find(n => n.id !== existing.id);
  assert.equal(added.note, 'the electricity payment has been made'); assert.equal(added.user_id, 'owner'); assert(Number.isFinite(added.created_at));
  await skill.invoke(event); await invoke('AMAZON.YesIntent'); assert.equal(notes(bills).length, 2);
  // Selected voice/touch and real web append all preserve author/content/other task fields.
  for (const mode of ['web', 'voice', 'touch']) {
    fresh(); const id = task('Note parity ' + mode), text = 'Exact & literal <b>task note</b> ' + mode, before = row(id);
    if (mode === 'web') await web(id + '/notes', 'POST', { note: text });
    else {
      result = await invoke('OpenTaskIntent', { taskName: before.title }, { screen: true });
      result = mode === 'touch' ? await tap(screen(result), 'addNote') : await invoke('AddSelectedNoteIntent');
      result = await invoke('CaptureNoteIntent', { noteText: text }, { screen: true }); assert.equal(notes(id).length, 0);
      assert(speech(result).includes('&lt;b&gt;')); assert.doesNotMatch(speech(result), /<b>/);
      await tap(screen(result), 'confirm');
    }
    assert.equal(notes(id).length, 1); assert.equal(notes(id)[0].note, text); assert.equal(notes(id)[0].user_id, 'owner'); assert.deepEqual(row(id), before);
  }
  // A bounded 300-character voice append is exact. The existing 5,000-character web limit remains intact.
  const limit = task('Note limit'); await invoke('AddNoteIntent', { taskName: 'Note limit' });
  const maximum = '&'.repeat(ALEXA_NOTE_LIMIT); result = await invoke('CaptureNoteIntent', { noteText: maximum }); assert(speech(result).length < 4000);
  await invoke('AMAZON.YesIntent'); assert.equal(notes(limit)[0].note, maximum);
  for (const invalid of ['', '   ', 'x'.repeat(301), '😀'.repeat(151), 'Text\u0000control', '\ud800']) {
    await invoke('AddNoteIntent', { taskName: 'Note limit' }); await invoke('CaptureNoteIntent', { noteText: 'Old unsaved draft' });
    result = await invoke('CaptureNoteIntent', { noteText: invalid }); assert.match(speech(result), /Nothing was saved/);
    await invoke('AMAZON.YesIntent'); assert.equal(notes(limit).length, 1); assert(!attrs.taskwhack.pendingAction);
  }
  const long = '&<b>😀'.repeat(625).slice(0, 5000); assert(long.length > 300 && long.length <= 5000);
  const longNote = await web(limit + '/notes', 'POST', { note: long });
  await web(limit + '/notes', 'POST', { note: 'x'.repeat(5000) }); await web(limit + '/notes', 'POST', { note: 'x'.repeat(5001) }, 400);
  // Long existing notes are losslessly split by escaped SSML cost, with stable note IDs and usable part/next-note controls.
  assert.equal(noteParts('Legacy\u0000text').join(''), 'Legacy\uFFFDtext');
  const parts = noteParts(long); assert.equal(parts.join(''), long); assert(parts.length > 1); assert(parts.every(p => escapeAlexa(p).length <= NOTE_PART_BUDGET));
  result = await invoke('ReadNotesIntent', { taskName: 'Note limit' }, { screen: true });
  while (attrs.taskwhack.notesView.noteId !== longNote.id) result = await invoke('ReadNextNoteIntent', {}, { screen: true });
  for (let i = 0; i < parts.length; i++) {
    assert.equal(attrs.taskwhack.notesView.noteId, longNote.id); assert.equal(attrs.taskwhack.notesView.part, i);
    assert(speech(result).includes(escapeAlexa(parts[i]))); assert(speech(result).length < 4000); assert(!JSON.stringify(result).includes('Separate private description'));
    if (i < parts.length - 1) result = await invoke('AMAZON.NextIntent', {}, { screen: true });
  }
  preview('note-history-preview-input', result);
  await invoke('AMAZON.PreviousIntent'); assert.equal(attrs.taskwhack.notesView.part, parts.length - 2);
  await invoke('ReadNextNoteIntent'); assert.notEqual(attrs.taskwhack.notesView.noteId, longNote.id);
  // Exact registry read-next and selected-reader paths read different actual stored notes.
  const first = notes(bills)[0].id; await invoke('OpenTaskIntent', { taskName: 'pay bills' }); result = await example('notesSelected');
  assert.equal(attrs.taskwhack.notesView.noteId, first); result = await example('notesNext'); assert.notEqual(attrs.taskwhack.notesView.noteId, first);
  // Empty notes distinguish the description and do not invent paging choices.
  const empty = task('Empty notes'); db.prepare("UPDATE tasks SET details = 'Do not read this description' WHERE id = ?").run(empty);
  result = await invoke('ReadNotesIntent', { taskName: 'Empty notes' }, { screen: true });
  assert.match(speech(result), /no task notes.*description is separate/); assert(!JSON.stringify(result).includes('Do not read this description'));
  assert(!screen(result).datasources.taskwhack.actions.some(a => ['next', 'noteNext', 'previous'].includes(a.action)));
  result = await invoke('AMAZON.HelpIntent'); assert.doesNotMatch(speech(result), /Say next|Say previous/);
  await example('noteSelected'); await invoke('CaptureNoteIntent', { noteText: 'Replace me' }); await example('noteRevise'); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, 0);
  await invoke('CaptureNoteIntent', { noteText: 'Final draft' }); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty)[0].note, 'Final draft');
  // Corrections and ambiguous dictation cannot save the previous pending text.
  await invoke('AddNoteIntent', { taskName: 'Empty notes' }); await invoke('CaptureNoteIntent', { noteText: 'Obsolete draft' });
  await invoke('AMAZON.FallbackIntent'); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, 1);
  await invoke('CaptureNoteIntent', { noteText: 'Corrected draft' }); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, 2); assert(!notes(empty).some(n => n.note === 'Obsolete draft'));
  // Cancel/Back/new concrete commands all invalidate held appends, including context-dependent invalid commands.
  for (const exit of ['AMAZON.NoIntent', 'BackIntent', 'AMAZON.CancelIntent', 'CreateTaskIntent', 'ClearFiltersIntent', 'CompleteSelectedSubtaskIntent', 'DueDateIntent', 'ReadNextNoteIntent']) {
    fresh(); await invoke('AddNoteIntent', { taskName: 'Empty notes' }); await invoke('CaptureNoteIntent', { noteText: 'Discard ' + exit });
    await invoke(exit); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, 2);
  }
  // Guide yes/no never appends; Resume reconstructs the exact draft and fresh controls.
  result = await invoke('AddNoteIntent', { taskName: 'Empty notes' }, { screen: true }); result = await invoke('CaptureNoteIntent', { noteText: 'Guide-resumed note' }, { screen: true });
  const oldScreen = screen(result); await invoke('WhatCanIDoIntent'); await invoke('AMAZON.YesIntent'); await invoke('AMAZON.NoIntent'); assert.equal(notes(empty).length, 2);
  result = await invoke('ResumeHelpIntent', {}, { screen: true }); assert.match(speech(result), /Guide-resumed note/);
  await skill.invoke(touch(oldScreen, 'confirm')); await skill.invoke(touch(screen(result), 'confirm', bills));
  await skill.invoke(touch(screen(result), 'confirm', '', { access: otherAccess })); assert.equal(notes(empty).length, 2);
  await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, 3);
  // Duplicate parent names retain notes/add-note purpose; stable choices cannot append to a different parent.
  const d1 = task('Duplicate notes'), d2 = task('Duplicate notes'); await invoke('AddNoteIntent', { taskName: 'Duplicate notes' }, { screen: true });
  const target = attrs.taskwhack.choices.items[1].id; result = await invoke('AMAZON.RepeatIntent', {}, { screen: true }); await tap(screen(result), 'select', target);
  await invoke('CaptureNoteIntent', { noteText: 'Bound to second stable parent' }); await invoke('AMAZON.YesIntent'); assert.equal(notes(target).length, 1); assert.equal(notes(target === d1 ? d2 : d1).length, 0);
  // Closed/sporadic/goal task notes retain shared web permission rules and never reopen or complete their parents.
  for (const kind of ['closed', 'sporadic', 'goal']) {
    const id = task('Notes ' + kind);
    if (kind === 'closed') db.prepare("UPDATE tasks SET status = 'complete', archived = 1 WHERE id = ?").run(id);
    else db.prepare(`UPDATE tasks SET ${kind === 'sporadic' ? 'is_sporadic' : 'is_long_term_goal'} = 1 WHERE id = ?`).run(id);
    const before = row(id); await invoke('AddNoteIntent', { taskName: row(id).title }); await invoke('CaptureNoteIntent', { noteText: 'Allowed task note' }); await invoke('AMAZON.YesIntent');
    result = await invoke('ReadNotesIntent', { taskName: row(id).title }); assert(speech(result).includes('Allowed task note')); assert.deepEqual(row(id), before);
  }
  // Inaccessible private/group tasks cannot expose content; assignment and membership are rechecked before committing.
  const foreign = task('Foreign notes', 'other'); await web(empty + '/notes', 'POST', { note: 'A separate safe note' });
  db.prepare("INSERT INTO task_notes (id, task_id, user_id, note, created_at) VALUES (?, ?, 'other', 'Foreign secret', ?)").run(randomUUID(), foreign, Date.now());
  result = await invoke('ReadNotesIntent', { taskName: 'Foreign notes' }); assert(!JSON.stringify(result).includes('Foreign secret'));
  db.prepare("INSERT INTO groups (id, name, shared_key, created_by, created_at) VALUES ('house', 'Household', 'key', 'other', ?)").run(Date.now());
  db.prepare("INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('house', 'owner', ?)").run(Date.now());
  db.prepare("UPDATE tasks SET group_id = 'house' WHERE id = ?").run(foreign);
  result = await invoke('ReadNotesIntent', { taskName: 'Foreign notes' }); assert(!JSON.stringify(result).includes('Foreign secret'));
  db.prepare("INSERT INTO task_assignees (task_id, user_id) VALUES (?, 'owner')").run(foreign);
  result = await invoke('ReadNotesIntent', { taskName: 'Foreign notes' }); assert(speech(result).includes('Foreign secret')); assert.match(speech(result), /By other/);
  await invoke('AddNoteIntent', { taskName: 'Foreign notes' }); await invoke('CaptureNoteIntent', { noteText: 'Must fail after access loss' });
  db.prepare("DELETE FROM group_members WHERE user_id = 'owner'").run(); result = await invoke('AMAZON.YesIntent'); assert.match(speech(result), /changed|no longer/); assert.equal(notes(foreign).length, 1);
  // Current note edits/deletion cannot replay stale text, including after guide suspension.
  await invoke('ReadNotesIntent', { taskName: 'pay bills' }); const currentId = attrs.taskwhack.notesView.noteId; await invoke('WhatCanIDoIntent');
  db.prepare("UPDATE task_notes SET note = 'Changed externally' WHERE id = ?").run(currentId);
  result = await invoke('ResumeHelpIntent'); assert.match(speech(result), /changed|no longer/); assert(!JSON.stringify(result).includes(privateText));
  await invoke('ReadNotesIntent', { taskName: 'pay bills' }); db.prepare('DELETE FROM task_notes WHERE id = ?').run(attrs.taskwhack.notesView.noteId);
  result = await invoke('ReadNextNoteIntent'); assert.match(speech(result), /changed|no longer/);
  for (const change of ['rename', 'delete', 'expiry']) {
    fresh(); const id = task('Stale note ' + change); await invoke('AddNoteIntent', { taskName: row(id).title }); await invoke('CaptureNoteIntent', { noteText: 'Do not save stale text' });
    if (change === 'rename') db.prepare("UPDATE tasks SET title = 'Changed parent' WHERE id = ?").run(id);
    if (change === 'delete') db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (change === 'expiry') db.prepare('UPDATE alexa_dialogues SET expires_at = 0 WHERE session_id = ?').run(sessionId);
    await invoke('AMAZON.YesIntent'); assert.equal(notes(id).length, 0);
  }
  // An intentional new action may append identical content again; retries alone cannot.
  await invoke('AddNoteIntent', { taskName: 'Empty notes' }); await invoke('CaptureNoteIntent', { noteText: 'Intentional later note' }); await invoke('AMAZON.YesIntent');
  const repeatedBefore = notes(empty).length; await invoke('AddNoteIntent', { taskName: 'Empty notes' }); await invoke('CaptureNoteIntent', { noteText: 'Intentional later note' }); await invoke('AMAZON.YesIntent'); assert.equal(notes(empty).length, repeatedBefore + 1);
  // Failure messages/logs contain no note body and the shared transaction rolls back.
  const rollback = task('Rollback note'), secret = 'Sensitive draft not for diagnostic logs'; await invoke('AddNoteIntent', { taskName: row(rollback).title }); await invoke('CaptureNoteIntent', { noteText: secret });
  const logged = [], oldError = console.error; console.error = (...args) => logged.push(args.join(' '));
  db.exec("CREATE TRIGGER fail_note BEFORE INSERT ON task_notes BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  try { result = await invoke('AMAZON.YesIntent'); } finally { console.error = oldError; db.exec('DROP TRIGGER fail_note'); }
  assert.match(speech(result), /could not confirm/); assert.equal(notes(rollback).length, 0); assert(!logged.join(' ').includes(secret)); assert(!JSON.stringify(result).includes(secret));
  const revoked = task('Revoked note'); await invoke('AddNoteIntent', { taskName: row(revoked).title }); await invoke('CaptureNoteIntent', { noteText: 'Revoked draft' });
  db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = 'owner'").run(); await invoke('AMAZON.YesIntent'); assert.equal(notes(revoked).length, 0);
  assert.equal(reminders.length, 0); assert(db.prepare('SELECT result FROM alexa_requests').all().every(r => r.result === 'processed'));
  console.log('Alexa notes: shared web/voice/touch append, explicit paged reading, full previews/corrections, limits, no automatic exposure, retries, stale state, category/access isolation and privacy passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { server?.close(); db.close(); });
