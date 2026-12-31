const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const testDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'taskwhack-alexa-reminders-'));
process.env.DB_PATH = path.join(testDirectory,'test.db');
process.env.DB_ENCRYPTION_KEY = 'test-only-alexa-encryption-key-32-bytes';
process.env.JWT_SECRET = 'selection-test-only';
const db = require('../server/dist/db').default;
const { createAlexaSkill } = require('../server/dist/services/alexa-skill');
const { issueAlexaTokens } = require('../server/dist/services/alexa-account-linking');
const { saveAlexaTask } = require('../server/dist/services/alexa-tasks');
const appId = 'amzn1.ask.skill.selection-test';
let attrs = {}, sessionId = randomUUID(), access;
const remote = new Map(), calls=[];
let sequence=0, failPut=false, failCreate=false, deny=false, rate=false;
async function amazon(url, options={}) {
  const method=options.method || 'GET'; calls.push({url,method});
  if (url.endsWith('/settings/System.timeZone')) return {ok:true,json:async()=> 'Europe/London'};
  if (url.includes('/auth/o2/token')) return {ok:true,status:200,json:async()=>({access_token:'lwa-access-secret',refresh_token:'lwa-refresh-secret',expires_in:3600})};
  if (deny) return {ok:false,status:403};
  if (rate) return {ok:false,status:429};
  const id=decodeURIComponent(url.split('/').pop());
  if (method==='POST') { const alertToken='alert-'+(++sequence); remote.set(alertToken,JSON.parse(options.body)); if(failCreate)throw Error('Timeout'); return {ok:true,status:201,json:async()=>({alertToken})}; }
  if (method==='GET') return {ok:remote.has(id),status:remote.has(id)?200:404,json:async()=>structuredClone(remote.get(id))};
  if (method==='PUT') {remote.set(id,JSON.parse(options.body)); if(failPut)throw Error('Timeout after acceptance'); return {ok:true,status:200};}
  if (method==='DELETE') {remote.delete(id);return {ok:true,status:200};}
  throw Error('Unexpected Amazon request');
}
const skill=createAlexaSkill(appId,amazon);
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
  const service=require('../server/dist/services/alexa-reminders');
  const {changeTaskStatus,deferTask,readLongTermGoals}=require('../server/dist/services/task-operations');
  const {saveAlexaSettings}=require('../server/dist/services/alexa-settings');
  for(const user of ['owner','other'])db.prepare(`INSERT INTO users(id,username,email,password_hash,created_at,push_time_zone) VALUES(?,?,?,'unused',?,'Europe/London')`).run(user,user,user+'@example.test',Date.now());
  saveAlexaSettings({enabled:true,skillId:appId,clientId:'test-client',clientSecret:'a'.repeat(40),redirectUris:['https://example.test/redirect'],amazonClientId:'amazon-client',amazonClientSecret:'amazon-client-secret'});
  access=issueAlexaTokens('owner',0).access_token;
  const row=id=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  const goal=(title,details='',user='owner')=>{const id=task(title,user);db.prepare('UPDATE tasks SET is_long_term_goal=1,due_date=NULL,details=? WHERE id=?').run(details,id);return id;};
  let result=await invoke('ListGoalsIntent');assert.match(speech(result),/No long-term goals/);
  const one=goal('learn spanish','Stored description <safe> & '+ 'word '.repeat(600));
  db.prepare("INSERT INTO task_subtasks(id,task_id,title,completed,sort_order,created_at) VALUES('goal-child',?,'Previously finished goal item',1,0,?)").run(one,Date.now());
  const two=goal('second goal'); const complete=goal('completed goal');db.prepare("UPDATE tasks SET status='complete' WHERE id=?").run(complete);
  const archived=goal('archived goal');db.prepare('UPDATE tasks SET archived=1 WHERE id=?').run(archived);
  const hidden=goal('private other goal','Secret description','other');
  const same=task('learn spanish');const sporadic=task('maintenance');db.prepare('UPDATE tasks SET is_sporadic=1 WHERE id=?').run(sporadic);
  assert.deepEqual(readLongTermGoals('owner').map(x=>x.id),[one,two,complete]);
  await invoke('HelpTopicIntent',{topic:'goals'}); result=await invoke('ListGoalsIntent',{}, {screen:true});assert.match(speech(result),/3 long-term goal/);assert(!JSON.stringify(result).includes('Stored description'));assert(!speech(result).includes('private other goal'));
  const list=screen(result);result=await tap(list,'select',one);assert.match(speech(result),/Stored description &lt;safe&gt; &amp;/);assert(!speech(result).includes('Secret description'));
  let description='';for(let i=0;i<5;i++){ description+=speech(result);if(!screen(result)?.datasources.taskwhack.actions.some(a=>a.action==='next'))break;result=await invoke('AMAZON.NextIntent',{}, {screen:true});assert(speech(result).length<4000);}
  assert.match(description,/part 3/);result=await invoke('AMAZON.PreviousIntent');assert.match(speech(result),/part 2/);
  await invoke('WhatCanIDoIntent');await invoke('AMAZON.YesIntent');result=await invoke('ResumeHelpIntent');assert.match(speech(result),/part 2/);
  await invoke('BackIntent');result=await invoke('OpenOrdinalGoalIntent',{ordinal:'second'});assert.match(speech(result),/second goal/);
  result=await invoke('OpenGoalIntent',{taskName:'learn spanish'}, {screen:true});assert.equal(attrs.taskwhack.selectedTask.id,one);assert(!screen(result).datasources.taskwhack.actions.some(a=>/complete|addNote|addSubtask/.test(a.action)));
  result=await invoke('ReadGoalChecklistIntent',{}, {screen:true});assert.match(speech(result),/unfinished|outstanding/);assert(!screen(result).datasources.taskwhack.actions.some(a=>/completeTask|addSubtask/.test(a.action)));
  assert.match(speech(result),/Previously finished goal item/);result=await invoke('SelectOrdinalIntent',{ordinal:'first'}, {screen:true});assert.match(speech(result),/completed checklist item/);assert(!screen(result).datasources.taskwhack.actions.some(a=>a.action==='completeSubtask'));await invoke('BackIntent');
  await invoke('BackIntent');result=await invoke('ReadSelectedNotesIntent');assert.match(speech(result),/no task notes/);await invoke('BackIntent');assert.equal(attrs.taskwhack.goalView.taskId,one);
  await invoke('WhatCanIDoIntent');db.prepare("UPDATE tasks SET details='Changed while listening' WHERE id=?").run(one);result=await invoke('ResumeHelpIntent');assert.match(speech(result),/changed/);
  goal('duplicate');goal('duplicate');result=await invoke('OpenGoalIntent',{taskName:'duplicate'});assert.match(speech(result),/matching tasks/);assert(!attrs.taskwhack.selectedTask);
  result=await invoke('OpenGoalIntent',{taskName:'private other goal'});assert(!speech(result).includes('Secret description'));
  db.prepare("INSERT INTO groups(id,name,shared_key,created_by,created_at) VALUES('goal-house','Goal household','key','other',?)").run(Date.now());
  db.prepare("INSERT INTO group_members(group_id,user_id,joined_at) VALUES('goal-house','owner',?)").run(Date.now());
  const sharedGoal=goal('assigned group goal','Group description','other');db.prepare("UPDATE tasks SET group_id='goal-house' WHERE id=?").run(sharedGoal);
  result=await invoke('OpenGoalIntent',{taskName:'assigned group goal'});assert(!speech(result).includes('Group description'),'Membership alone is insufficient');
  db.prepare("INSERT INTO task_assignees(task_id,user_id) VALUES(?,'owner')").run(sharedGoal);result=await invoke('OpenGoalIntent',{taskName:'assigned group goal'});assert.match(speech(result),/Group description/);
  await invoke('WhatCanIDoIntent');db.prepare("DELETE FROM group_members WHERE group_id='goal-house' AND user_id='owner'").run();result=await invoke('ResumeHelpIntent');assert.match(speech(result),/changed/);
  // Real HTTP tasks update and delete enqueue durable work in the same transaction.
  const express=require('express'),jwt=require('jsonwebtoken');const app=express();app.use(express.json());app.use('/tasks',require('../server/dist/routes/tasks').default);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  async function web(id,method,body){const response=await fetch(`http://127.0.0.1:${server.address().port}/tasks/${id}`,{method,headers:{Authorization:'Bearer '+jwt.sign({id:'owner',token_version:0},process.env.JWT_SECRET),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,method==='DELETE'?204:200);return response.status===204?{}:response.json();}
  try {
    const bills=task('pay bills');
    await invoke('SetReminderIntent',{taskName:'pay bills'});await invoke('ReminderTimeIntent',{time:'09:00'});result=await invoke('AMAZON.YesIntent',{}, {screen:true});assert.match(speech(result),/is set/);
    let l=service.reminderForTask('owner',bills);assert(l.alert_token);assert.equal(l.enabled,0);
    result=await tap(screen(result),'reminderSync');assert.match(speech(result),/incomplete/);assert.equal(service.reminderForTask('owner',bills).enabled,0);
    await service.acceptReciprocal(access,'fictitious-code',amazon);
    assert(!JSON.stringify(service.reminderStatus('owner')).includes('lwa-'));assert(!db.prepare('SELECT sealed FROM alexa_amazon_credentials').get().sealed.includes('lwa-'));
    await invoke('SetReminderIntent',{taskName:'pay bills'});await invoke('ReminderTimeIntent',{time:'09:00'});await invoke('AMAZON.YesIntent');assert.equal(sequence,1,'existing tracked reminder cannot be blindly duplicated');
    await invoke('OpenTaskIntent',{taskName:'pay bills'});result=await invoke('SyncReminderIntent',{}, {screen:true});assert.match(speech(result),/Say yes/);
    await invoke('WhatCanIDoIntent');await invoke('AMAZON.YesIntent');assert.equal(service.reminderForTask('owner',bills).enabled,0);
    result=await invoke('ResumeHelpIntent',{}, {screen:true});const confirm=touch(screen(result),'confirm');await skill.invoke(confirm);await skill.invoke(confirm);assert.equal(service.reminderForTask('owner',bills).enabled,1);
    await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',bills).status,'synced');
    await web(bills,'PATCH',{title:'pay bills renamed'});assert(db.prepare('SELECT 1 FROM alexa_reminder_jobs WHERE link_id=?').get(l.id));
    await service.reconcileReminders(amazon);assert.match(remote.get(l.alert_token).alertInfo.spokenInfo.content[0].text,/renamed/);
    deferTask('owner',bills,{dueDate:Date.UTC(2099,0,13)});failPut=true;await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',bills).status,'pending');const puts=calls.filter(c=>c.method==='PUT').length;
    failPut=false;db.prepare('UPDATE alexa_reminder_jobs SET next_at=0').run();await service.reconcileReminders(amazon);assert.equal(calls.filter(c=>c.method==='PUT').length,puts,'GET reconciles successful timed-out PUT');assert.equal(service.reminderForTask('owner',bills).status,'synced');
    deferTask('owner',bills,{dueDate:Date.UTC(2099,0,14)});rate=true;await service.reconcileReminders(amazon);assert.equal(row(bills).due_date,Date.UTC(2099,0,14));assert.equal(service.reminderForTask('owner',bills).status,'pending');rate=false;db.prepare('UPDATE alexa_reminder_jobs SET next_at=0').run();await service.reconcileReminders(amazon);
    // Manual provider edits are respected even without event delivery.
    remote.get(l.alert_token).alertInfo.spokenInfo.content[0].text='User manual edit';await web(bills,'PATCH',{title:'another edit'});await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',bills).status,'manual_change');assert.equal(remote.get(l.alert_token).alertInfo.spokenInfo.content[0].text,'User manual edit');
    service.setReminderMode('owner',bills,'cancel');await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',bills).status,'cancelled','Explicit cancellation can remove a manually edited skill reminder');
    const recurring=task('recurring reminder','owner',{interval:1,unit:'days'});
    async function create(id){return service.createTrackedReminder('owner',id,'amazon-test','https://api.eu.amazonalexa.com',Date.UTC(2099,0,10,9),'Europe/London','en-GB','session-only-token',amazon);}
    const rid=await create(recurring);service.setReminderMode('owner',recurring,'future');await service.reconcileReminders(amazon);
    const before=sequence;const effect=changeTaskStatus('owner',recurring,{status:'complete'});const next=service.reminderForTask('owner',effect.nextOccurrenceId);assert(next);assert.equal(next.status,'needs_session');assert.equal(next.predecessor_id,rid);
    await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',recurring).status,'cancelled');assert.equal(sequence,before,'future occurrences never POST outside a session');
    const deleted=task('delete reminder');await create(deleted);service.setReminderMode('owner',deleted,'sync');await service.reconcileReminders(amazon);const dl=service.reminderForTask('owner',deleted);await web(deleted,'DELETE');await service.reconcileReminders(amazon);assert(!remote.has(dl.alert_token));
    const removed=task('manual deletion');await create(removed);service.setReminderMode('owner',removed,'future');const ml=service.reminderForTask('owner',removed);remote.delete(ml.alert_token);
    service.reminderEvent('owner','amazon-test','Reminders.ReminderDeleted',[ml.alert_token],Date.now());service.reminderEvent('owner','amazon-test','Reminders.ReminderUpdated',[ml.alert_token],Date.now()-1000);await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',removed).status,'deleted');assert.equal(service.reminderForTask('owner',removed).future,0);
    const uncertain=task('uncertain create');failCreate=true;await assert.rejects(create(uncertain));failCreate=false;const after=sequence;await assert.rejects(create(uncertain));assert.equal(sequence,after);assert.equal(service.reminderForTask('owner',uncertain).status,'uncertain');
    const cancelled=task('cancel target');await create(cancelled);await invoke('HelpTopicIntent',{topic:'reminder synchronization'});await invoke('CancelReminderIntent',{taskName:'cancel target'});result=await invoke('AMAZON.NoIntent');assert.match(speech(result),/discarded/);assert.equal(service.reminderForTask('owner',cancelled).cancelled,0);
    await invoke('OpenTaskIntent',{taskName:'cancel target'});await invoke('SyncReminderIntent');await invoke('AMAZON.YesIntent');await invoke('FutureReminderIntent');await invoke('AMAZON.YesIntent');assert.equal(service.reminderForTask('owner',cancelled).future,1);
    await invoke('CancelReminderIntent',{taskName:'cancel target'});await invoke('AMAZON.YesIntent');await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',cancelled).status,'cancelled');
    await invoke('HelpTopicIntent',{topic:'reminder status'});result=await invoke('ReminderStatusIntent',{}, {screen:true});assert.match(speech(result),/Alexa reminder status/);assert.match(speech(result),/cancelled/);
    const selectedCancel=task('selected cancellation');await create(selectedCancel);await invoke('OpenTaskIntent',{taskName:'selected cancellation'});await invoke('CancelSelectedReminderIntent');await invoke('AMAZON.YesIntent');await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',selectedCancel).status,'cancelled');
    assert.equal(service.reminderStatus('other').reminders.length,0);await assert.rejects(service.acceptReciprocal('bad-token','code',amazon));assert.throws(()=>service.setReminderMode('other',recurring,'sync'));
    // The next process can resume committed work with protected credentials.
    const restart=task('restart pending');await create(restart);service.setReminderMode('owner',restart,'sync');
    const rl=service.reminderForTask('owner',restart);await web(restart,'PATCH',{title:'restart desired title'});
    const child=require('node:child_process').spawnSync(process.execPath,['-e',`
      const assert=require('node:assert/strict'); const db=require('./server/dist/db').default;
      const service=require('./server/dist/services/alexa-reminders'); const body=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
      service.reconcileReminders(async (url,options)=>{ if(options.method==='GET')return {ok:true,status:200,json:async()=>body};
        assert.equal(options.method,'PUT');assert.match(JSON.parse(options.body).alertInfo.spokenInfo.content[0].text,/restart desired title/);return {ok:true,status:200}; })
      .then(()=>{assert.equal(service.reminderForTask('owner','${restart}').status,'synced');db.close();}).catch(e=>{console.error(e);process.exitCode=1;});
    `],{encoding:'utf8',input:JSON.stringify(remote.get(rl.alert_token))});assert.equal(child.status,0,child.stderr);
    // Atomic enqueue rolls back with failed writes, and expired leases recover.
    db.exec("CREATE TRIGGER test_task_failure BEFORE UPDATE OF title ON tasks BEGIN SELECT RAISE(ABORT,'Test rollback'); END");
    assert.throws(()=>db.prepare("UPDATE tasks SET title='must roll back' WHERE id=?").run(restart));assert.equal(row(restart).title,'restart desired title');assert(!db.prepare('SELECT 1 FROM alexa_reminder_jobs WHERE link_id=?').get(rl.id));db.exec('DROP TRIGGER test_task_failure');
    // No due date cancels instead of picking a different schedule.
    const noDate=task('remove date');await create(noDate);service.setReminderMode('owner',noDate,'sync');deferTask('owner',noDate,{dueDate:null});await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',noDate).status,'cancelled');
    db.prepare("INSERT INTO group_members(group_id,user_id,joined_at) VALUES('goal-house','owner',?)").run(Date.now());
    const accessTask=task('shared reminder','other');db.prepare("UPDATE tasks SET group_id='goal-house' WHERE id=?").run(accessTask);db.prepare("INSERT INTO task_assignees(task_id,user_id) VALUES(?,'owner')").run(accessTask);
    await create(accessTask);service.setReminderMode('owner',accessTask,'sync');await service.reconcileReminders(amazon);db.prepare("DELETE FROM group_members WHERE group_id='goal-house' AND user_id='owner'").run();await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',accessTask).status,'cancelled');
    // Authorised task updates from an actual Alexa date confirmation enqueue too.
    const voice=task('voice date target');await create(voice);service.setReminderMode('owner',voice,'sync');await service.reconcileReminders(amazon);
    await invoke('OpenTaskIntent',{taskName:'voice date target'});await invoke('ChangeSelectedDateIntent');await invoke('DueDateIntent',{date:'2099-01-20'});await invoke('AMAZON.YesIntent');await service.reconcileReminders(amazon);assert.match(remote.get(service.reminderForTask('owner',voice).alert_token).trigger.scheduledTime,/2099-01-20/);
    // Signed lifecycle handling does not require a session or valid link bearer.
    const event=envelope('unused');delete event.session;delete event.context.System.user.accessToken;
    event.request={type:'Reminders.ReminderDeleted',requestId:randomUUID(),timestamp:new Date().toISOString(),body:{alertTokens:[service.reminderForTask('owner',voice).alert_token]}};
    await skill.invoke(event);assert.equal(service.reminderForTask('owner',voice).status,'deleted');
    const revoke=task('permission revoked');await create(revoke);service.setReminderMode('owner',revoke,'sync');deny=true;await service.reconcileReminders(amazon);assert.equal(service.reminderForTask('owner',revoke).status,'authorization_required');await service.disconnectAmazonReminders('owner',amazon);assert.equal(db.prepare('SELECT COUNT(*) n FROM alexa_amazon_credentials').get().n,0);assert.equal(service.reminderForTask('owner',revoke).status,'manual_cleanup');deny=false;
    assert(!db.prepare('SELECT * FROM alexa_amazon_credentials').get());assert(!JSON.stringify(service.reminderStatus('owner')).includes('session-only-token'));
  } finally {server.close();}
  console.log('Alexa goals and reminders: shared category reads, paging, voice/touch/help, protected reciprocal authorization, durable web/voice reconciliation, retries/timeouts/rates, manual conflicts/deletion, recurrence session gate, cancellation and revocation passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{db.close();for(const name of ['test.db','test.db-wal','test.db-shm'])fs.rmSync(path.join(testDirectory,name),{force:true});fs.rmdirSync(testDirectory);});

