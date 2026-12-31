const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const testDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'taskwhack-alexa-races-'));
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

const observations=[];
async function main() {
  const service=require('../server/dist/services/alexa-reminders');
  const {deferTask}=require('../server/dist/services/task-operations');
  const {saveAlexaSettings}=require('../server/dist/services/alexa-settings');
  db.prepare("INSERT INTO users(id,username,email,password_hash,created_at,push_time_zone) VALUES('owner','owner','owner@example.test','unused',?,'Europe/London')").run(Date.now());
  saveAlexaSettings({enabled:true,skillId:appId,clientId:'test-client',clientSecret:'a'.repeat(40),redirectUris:['https://example.test/redirect'],amazonClientId:'amazon-client',amazonClientSecret:'amazon-client-secret'});
  access=issueAlexaTokens('owner',0).access_token;
  const create=id=>service.createTrackedReminder('owner',id,'amazon-test','https://api.eu.amazonalexa.com',Date.UTC(2099,0,10,9),'Europe/London','en-GB','mock-session-token',amazon);
  async function scenario(name,run){await service.acceptReciprocal(access,'mock-code',amazon);try{await run();observations.push({name,result:'passed'});}catch(error){observations.push({name,result:'failed',message:error.message});}db.prepare('DELETE FROM alexa_reminder_jobs').run();}
  await scenario('I cancel while a background read discovers an older manual edit',async()=>{
    const id=task('cancel during read');await create(id);service.setReminderMode('owner',id,'sync');await service.reconcileReminders(amazon);
    const row=service.reminderForTask('owner',id);remote.get(row.alert_token).alertInfo.spokenInfo.content[0].text='Manual edit';deferTask('owner',id,{dueDate:Date.UTC(2099,0,11)});
    let changed=false;await service.reconcileReminders(async(url,options)=>{const response=await amazon(url,options);if(options.method==='GET'&&!changed){changed=true;service.setReminderMode('owner',id,'cancel');}return response;});
    assert.equal(service.reminderForTask('owner',id).enabled,1,'An older GET must not disable the newer cancellation');await service.reconcileReminders(amazon);assert(!remote.has(row.alert_token));
  });
  await scenario('I change the date again while Amazon rejects the older update',async()=>{
    const id=task('new date during update');await create(id);service.setReminderMode('owner',id,'sync');await service.reconcileReminders(amazon);deferTask('owner',id,{dueDate:Date.UTC(2099,0,11)});
    await service.reconcileReminders(async(url,options)=>{if(options.method==='PUT'){deferTask('owner',id,{dueDate:Date.UTC(2099,0,12)});return {ok:false,status:503};}return amazon(url,options);});
    const row=service.reminderForTask('owner',id),job=db.prepare('SELECT * FROM alexa_reminder_jobs WHERE link_id=?').get(row.id);assert.equal(job.attempts,0,'Old failure must not consume retries for the newer date');assert.equal(job.next_at,0);await service.reconcileReminders(amazon);assert.match(remote.get(row.alert_token).trigger.scheduledTime,/2099-01-12/);
  });
  await scenario('I disconnect while a reminder is being created',async()=>{
    const id=task('disconnect during create');
    await assert.rejects(service.createTrackedReminder('owner',id,'amazon-test','https://api.eu.amazonalexa.com',Date.UTC(2099,0,10,9),'Europe/London','en-GB','mock-session-token',async(url,options)=>{const response=await amazon(url,options);if(options.method==='POST')await service.disconnectAmazonReminders('owner',amazon);return response;}));
    const row=service.reminderForTask('owner',id);assert.equal(row.status,'manual_cleanup');assert.equal(row.enabled,0);assert(row.alert_token,'Keep the returned ID so the status describes the unresolved effect');assert(!db.prepare('SELECT * FROM alexa_amazon_credentials').get());
  });
  await scenario('I move the task while reminder creation is in flight',async()=>{
    const id=task('date changed during create');
    await assert.rejects(service.createTrackedReminder('owner',id,'amazon-test','https://api.eu.amazonalexa.com',Date.UTC(2099,0,10,9),'Europe/London','en-GB','mock-session-token',async(url,options)=>{const response=await amazon(url,options);if(options.method==='POST')deferTask('owner',id,{dueDate:Date.UTC(2099,0,11)});return response;}));
    const row=service.reminderForTask('owner',id);assert.notEqual(row.status,'set');assert.equal(row.cancelled,1);await service.reconcileReminders(amazon);assert(!remote.has(row.alert_token),'The stale newly created reminder must be cancelled rather than silently claiming success');
  });
  for(const observation of observations)console.log(`${observation.result}: ${observation.name}${observation.message?': '+observation.message.split('\n')[0]:''}`);
  if(process.env.ALEXA_CONVERSATION_REPORT==='1'){fs.mkdirSync('outputs/alexa-oppositional',{recursive:true});fs.writeFileSync('outputs/alexa-oppositional/reminder-races.json',JSON.stringify({scope:'Isolated encrypted database and mocked provider interleavings',observations},null,2)+'\n');}
  assert.equal(observations.filter(o=>o.result==='failed').length,0,'All cancellation, date and disconnect interleavings must pass');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{db.close();for(const name of ['test.db','test.db-wal','test.db-shm'])fs.rmSync(path.join(testDirectory,name),{force:true});fs.rmdirSync(testDirectory);});

