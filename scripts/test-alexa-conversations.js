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
let locale='en-GB';
let attrs = {}, sessionId = randomUUID(), access;
const reminders = [];
const skill = createAlexaSkill(appId, async (url, options) => {
  if (url.endsWith('/settings/System.timeZone')) return { ok: true, json: async () => 'Europe/London' };
  reminders.push(JSON.parse(options.body));
  return { ok: true, status: 201, json: async () => ({alertToken:'adversarial-'+reminders.length}) };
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
    request: { type: 'IntentRequest', requestId: options.requestId || randomUUID(), locale: locale,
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
    locale: locale, timestamp: new Date().toISOString() };
  return e;
}
async function tap(render, action, id = '') {
  const result = await skill.invoke(touch(render, action, id)); attrs = storedAttributes(); return result;
}
function fresh() { sessionId = randomUUID(); attrs = {}; }

const observations=[];
async function scenario(name, run) {
  fresh();
  db.prepare("UPDATE tasks SET status='not_started',archived=0").run();
  try { await run(); observations.push({locale,name,result:'passed'}); }
  catch(error) { observations.push({locale,name,result:'failed',message:error.message}); }
}
async function main() {
  for(const user of ['owner','other'])db.prepare(`INSERT INTO users(id,username,email,password_hash,created_at,push_time_zone) VALUES(?,?,?,'unused',?,'Europe/London')`).run(user,user,user+'@example.test',Date.now());
  access=issueAlexaTokens('owner',0).access_token;
  const count=()=>db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  const notes=id=>db.prepare('SELECT COUNT(*) n FROM task_notes WHERE task_id=?').get(id).n;
  for(locale of ['en-GB','en-US']) {
    const ordinary=task('conversation ordinary '+locale);
    const emptyGoal=task('empty goal '+locale);db.prepare('UPDATE tasks SET is_long_term_goal=1 WHERE id=?').run(emptyGoal);
    const doneGoal=task('done goal '+locale);db.prepare('UPDATE tasks SET is_long_term_goal=1 WHERE id=?').run(doneGoal);
    db.prepare("INSERT INTO task_subtasks(id,task_id,title,completed,sort_order,created_at) VALUES(?,?,'Saved completed goal item',1,0,?)").run(randomUUID(),doneGoal,Date.now());
    async function createPreview() {await invoke('CreateTaskIntent');await invoke('CaptureTextIntent',{title:'draft '+randomUUID()});await invoke('AMAZON.NoIntent');await invoke('AMAZON.NoIntent');return invoke('AMAZON.NoIntent',{}, {screen:true});}
    async function reminderPreview() {const name='reminder correction '+randomUUID();task(name);await invoke('SetReminderIntent',{taskName:name});return invoke('ReminderTimeIntent',{time:'09:00'}, {screen:true});}
    await scenario('I change my mind from creating to an unavailable completion',async()=>{
      const before=count();await createPreview();await invoke('CompleteSelectedTaskIntent');await invoke('AMAZON.YesIntent');assert.equal(count(),before,'A failed different command must discard the old create confirmation');
    });
    await scenario('I request an out-of-range completion while another completion waits',async()=>{
      await invoke('CompleteTaskIntent',{taskName:'conversation ordinary '+locale});await invoke('CompleteOrdinalTaskIntent',{ordinal:'tenth'});await invoke('AMAZON.YesIntent');assert.notEqual(db.prepare('SELECT status FROM tasks WHERE id=?').get(ordinary).status,'complete','The old completion must not survive the failed new request');
    });
    await scenario('I correct the reminder time before confirming',async()=>{
      const old=await reminderPreview();let result=await invoke('ReminderTimeIntent',{time:'10:00'}, {screen:true});assert.match(speech(result),/10:00/);assert.doesNotMatch(speech(result),/09:00/);const before=reminders.length;await tap(screen(old),'confirm');assert.equal(reminders.length,before);result=await invoke('AMAZON.RepeatIntent');assert.match(speech(result),/10:00/);await invoke('AMAZON.NoIntent');
    });
    await scenario('I give an invalid replacement time then say yes',async()=>{
      await reminderPreview();const before=reminders.length;await invoke('ReminderTimeIntent',{time:'nonsense'});await invoke('AMAZON.YesIntent');assert.equal(reminders.length,before,'Invalid correction must disarm the earlier time');
    });
    await scenario('I ask for help on an empty goal checklist',async()=>{
      await invoke('OpenGoalIntent',{taskName:'empty goal '+locale});await invoke('ReadGoalChecklistIntent');const result=await invoke('AMAZON.HelpIntent');assert.doesNotMatch(speech(result),/add another subtask|start this task|complete this/);assert.match(speech(result),/goal|website/i);
    });
    await scenario('I ask for help on a completed goal item',async()=>{
      await invoke('OpenGoalIntent',{taskName:'done goal '+locale});await invoke('ReadGoalChecklistIntent');await invoke('SelectOrdinalIntent',{ordinal:'first'});const result=await invoke('AMAZON.HelpIntent');assert.doesNotMatch(speech(result),/changed|no longer available/);assert.match(speech(result),/back.*checklist/);
    });
    await scenario('I ask help, then repeat, while setting a reminder',async()=>{
      const id=task('repeat reminder '+locale);await invoke('SetReminderIntent',{taskName:'repeat reminder '+locale});await invoke('ReminderTimeIntent',{time:'11:00'});await invoke('AMAZON.HelpIntent');const result=await invoke('AMAZON.RepeatIntent');assert.match(speech(result),/Set one Alexa reminder.*11:00/);assert.equal(attrs.taskwhack.selectedTask.id,id);await invoke('AMAZON.NoIntent');
    });
    await scenario('I switch away from a note draft into the wrong goal command',async()=>{
      await invoke('AddNoteIntent',{taskName:'conversation ordinary '+locale});await invoke('CaptureNoteIntent',{noteText:'Do not append after switching'});const before=notes(ordinary);await invoke('ReadGoalChecklistIntent');await invoke('AMAZON.YesIntent');assert.equal(notes(ordinary),before);
    });
    await scenario('I listen to help and try an old note-confirm button',async()=>{
      const id=task('held note '+locale);await invoke('AddNoteIntent',{taskName:'held note '+locale});const proposal=await invoke('CaptureNoteIntent',{noteText:'Only a fresh confirmation can append'}, {screen:true});await invoke('WhatCanIDoIntent');await tap(screen(proposal),'confirm');await invoke('AMAZON.YesIntent');assert.equal(notes(id),0);const resumed=await invoke('ResumeHelpIntent',{}, {screen:true});await tap(screen(resumed),'confirm');assert.equal(notes(id),1);await tap(screen(resumed),'confirm');assert.equal(notes(id),1);
    });
    await scenario('I stop in a draft and return with yes',async()=>{
      const before=count();await createPreview();await invoke('AMAZON.StopIntent');await invoke('AMAZON.YesIntent');assert.equal(count(),before);
    });
    await scenario('The selected task is changed while I read help',async()=>{
      const id=task('stale conversation '+locale);await invoke('CompleteTaskIntent',{taskName:'stale conversation '+locale});await invoke('WhatCanIDoIntent');db.prepare("UPDATE tasks SET title='changed elsewhere' WHERE id=?").run(id);await invoke('ResumeHelpIntent');await invoke('AMAZON.YesIntent');assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(id).status,'not_started');
    });
    await scenario('I repeat after reopening a completed goal',async()=>{
      db.prepare("UPDATE tasks SET status='complete' WHERE id=?").run(doneGoal);await invoke('OpenGoalIntent',{taskName:'done goal '+locale});const result=await invoke('AMAZON.RepeatIntent');assert.match(speech(result),/Long-term goal/);assert.doesNotMatch(speech(result),/changed/);
    });
    await scenario('I correct the new task name and date in the final review',async()=>{
      const before=count(), old=await createPreview(), title='corrected creation '+locale;
      let result=await invoke('CaptureTextIntent',{title}, {screen:true});assert.match(speech(result),/Create corrected creation/);await tap(screen(old),'confirm');assert.equal(count(),before);
      result=await invoke('DueDateIntent',{date:'2099-02-03'});assert.match(speech(result),/2099-02-03/);await invoke('RecurrenceIntent',{interval:'2',unit:'weeks'});await invoke('AMAZON.YesIntent');
      const saved=db.prepare('SELECT * FROM tasks WHERE title=?').get(title);assert(saved);assert.equal(saved.recur_interval,2);assert.equal(saved.recur_unit,'weeks');assert.equal(new Date(saved.due_date).toISOString().slice(0,10),'2099-02-03');
    });
    await scenario('I try another command from help, then repeat and yes',async()=>{
      const before=count();await createPreview();await invoke('WhatCanIDoIntent');await invoke('CompleteSelectedTaskIntent');await invoke('AMAZON.RepeatIntent');await invoke('AMAZON.YesIntent');assert.equal(count(),before,'Repeat must not revive an abandoned creation');
    });
    await scenario('I use one ordinary task from list through start, dates, checklist, notes and recurrence',async()=>{
      const name='complete journey '+locale,id=task(name,'owner',{date:'2000-01-01',interval:1,unit:'weeks',subtasks:['existing checklist item']});
      const remoteBefore=reminders.length;
      await invoke('HelpTopicIntent',{topic:'tasks'});await invoke('ListTasksIntent');await invoke('SelectOrdinalIntent',{ordinal:'first'});assert.equal(attrs.taskwhack.selectedTask.id,id);
      await invoke('StartTaskIntent',{taskName:name+' for fifteen minutes'});assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(id).status,'not_started');await invoke('AMAZON.YesIntent');let saved=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);assert.equal(saved.status,'started');assert.equal(saved.time_limit_expires_at-saved.started_at,15*60000);
      await invoke('ChangeSelectedDateIntent');await invoke('DueDateIntent',{date:'2099-02-03'});await invoke('AMAZON.HelpIntent');await invoke('AMAZON.RepeatIntent');await invoke('AMAZON.YesIntent');assert.equal(new Date(db.prepare('SELECT due_date FROM tasks WHERE id=?').get(id).due_date).toISOString().slice(0,10),'2099-02-03');
      await invoke('AddSelectedSubtaskIntent');await invoke('CaptureTextIntent',{title:'save the receipts'});await invoke('AMAZON.YesIntent');assert.equal(db.prepare('SELECT COUNT(*) n FROM task_subtasks WHERE task_id=?').get(id).n,2);
      await invoke('CompleteSubtaskIntent',{subtaskName:'save the receipts'});await invoke('AMAZON.YesIntent');assert.equal(db.prepare("SELECT completed FROM task_subtasks WHERE task_id=? AND title='save the receipts'").get(id).completed,1);assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(id).status,'started');
      await invoke('AddSelectedNoteIntent');await invoke('CaptureNoteIntent',{noteText:'The receipts are safely filed'});await invoke('AMAZON.YesIntent');let result=await invoke('ReadSelectedNotesIntent');if(!speech(result).includes('The receipts are safely filed'))result=await invoke('ReadNextNoteIntent');assert.match(speech(result),/The receipts are safely filed/);await invoke('BackIntent');
      await invoke('CompleteSelectedTaskIntent');await invoke('WhatCanIDoIntent');await invoke('AMAZON.YesIntent');assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(id).status,'started');await invoke('ResumeHelpIntent');await invoke('AMAZON.YesIntent');saved=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);assert.equal(saved.status,'complete');assert.equal(saved.archived,1);
      const next=db.prepare('SELECT * FROM tasks WHERE title=? AND id!=?').get(name,id);assert(next);assert.equal(new Date(next.due_date).toISOString().slice(0,10),'2099-02-10');assert.equal(reminders.length,remoteBefore,'Ordinary work never creates an unrequested reminder');
    });
    await scenario('I record two genuine sporadic completions and inspect history',async()=>{
      const name='sporadic journey '+locale,id=task(name);db.prepare('UPDATE tasks SET is_sporadic=1,due_date=NULL WHERE id=?').run(id);
      await invoke('HelpTopicIntent',{topic:'sporadic tasks'});await invoke('ListSporadicTasksIntent');await invoke('OpenSporadicTaskIntent',{taskName:name});let result=await invoke('AMAZON.RepeatIntent');assert.match(speech(result),/not recorded yet/);
      const events=()=>db.prepare("SELECT COUNT(*) n FROM task_history WHERE task_id=? AND action='completed_sporadic'").get(id).n;
      for(let i=0;i<2;i++){await invoke('CompleteSelectedSporadicIntent');assert.equal(events(),i);await invoke('WhatCanIDoIntent');await invoke('AMAZON.YesIntent');assert.equal(events(),i);const preview=await invoke('ResumeHelpIntent',{}, {screen:true});await tap(screen(preview),'confirm');await tap(screen(preview),'confirm');assert.equal(events(),i+1);}
      result=await invoke('SelectedSporadicHistoryIntent');assert.match(speech(result),/completion|history/);assert.equal(db.prepare('SELECT archived FROM tasks WHERE id=?').get(id).archived,0);
    });
    await scenario('The reminder is replaced while I listen to cancellation help',async()=>{
      const name='replacement reminder '+locale,id=task(name);await invoke('SetReminderIntent',{taskName:name});await invoke('ReminderTimeIntent',{time:'09:00'});await invoke('AMAZON.YesIntent');await invoke('CancelSelectedReminderIntent');await invoke('WhatCanIDoIntent');
      const service=require('../server/dist/services/alexa-reminders');
      db.prepare("UPDATE alexa_reminder_links SET status='cancelled',cancelled=1,version=version+1 WHERE task_id=?").run(id);
      await service.createTrackedReminder('owner',id,'amazon-test','https://api.eu.amazonalexa.com',Date.UTC(2099,0,10,10),'Europe/London',locale,'mock-api-token',async()=>({ok:true,status:201,json:async()=>({alertToken:'replacement-'+locale})}));
      let result=await invoke('ResumeHelpIntent');assert.match(speech(result),/changed|no longer/);await invoke('AMAZON.YesIntent');assert.equal(service.reminderForTask('owner',id).cancelled,0,'A confirmation for the old provider reminder must not cancel its replacement');
    });
    await scenario('I reject an invalid title correction, then choose no deadline and no repeat',async()=>{
      await createPreview();await invoke('DueDateIntent',{date:'2099-02-03'});await invoke('RecurrenceIntent',{interval:'2',unit:'weeks'});await invoke('CaptureTextIntent',{title:'x'.repeat(256)});const name='corrected one off '+locale;
      await invoke('CaptureTextIntent',{title:name});await invoke('AMAZON.NoIntent');await invoke('AMAZON.NoIntent');await invoke('AMAZON.NoIntent');await invoke('AMAZON.YesIntent');const saved=db.prepare('SELECT * FROM tasks WHERE title=?').get(name);assert(saved);assert.equal(saved.due_date,null,'No deadline must clear the old date');assert.equal(saved.recur_interval,null,'No repeat must clear the old recurrence');assert.equal(saved.recur_unit,null);
    });
    await scenario('I have no available goals and ask what to do next',async()=>{
      db.prepare('UPDATE tasks SET archived=1 WHERE is_long_term_goal=1').run();await invoke('ListGoalsIntent');const result=await invoke('AMAZON.HelpIntent');assert.match(speech(result),/goal.*website/i);assert.doesNotMatch(speech(result),/create a task|first one|clear the filters/);
    });
  }
  if(process.env.ALEXA_CONVERSATION_REPORT==='1') {const fs=require('node:fs');fs.mkdirSync('outputs/alexa-oppositional',{recursive:true});fs.writeFileSync('outputs/alexa-oppositional/conversations.json',JSON.stringify({scope:'Isolated real SDK conversations; mocked Amazon; no device or deployment claim',observations},null,2)+'\n');}
  for(const result of observations)console.log(`${result.result}: ${result.locale}: ${result.name}${result.message ? ': '+result.message.split('\n')[0] : ''}`);
  assert.equal(observations.filter(o=>o.result==='failed').length,0,'Every adversarial conversation must pass');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.close());

