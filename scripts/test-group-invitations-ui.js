const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');

// Compile all inline scripts as well as exercising the actual invitation handler.
for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
  if (match[0].includes('application/ld+json')) continue;
  new vm.Script(match[1]);
}
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.disabled = false; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  querySelectorAll(tag) { return this.children.filter(child => child.tag === tag); }
  set innerHTML(_) { throw new Error('Untrusted invitation content must not use HTML rendering'); }
}
const source = html.slice(html.indexOf('function buildGroupInvitationCard('), html.indexOf('async function dismissAlert('));
async function main() {
  const requests = [];
  let groupsLoaded = 0, tasksLoaded = 0, refreshed = 0, rendered = 0;
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag), createTextNode: text => ({ textContent: text }) },
    fmtDateTime: value => String(value), encodeURIComponent,
    api: async (...args) => { requests.push(args); }, toast() {},
    loadGroups: async () => { groupsLoaded++; }, renderGroups: () => { rendered++; },
    loadTasks: async () => { tasksLoaded++; }, refreshNotifications: async () => { refreshed++; },
  });
  vm.runInContext(source, context);
  const invitation = { invite_id: 'id/escape', message: '<img src=x onerror=alert(1)>', group_name: 'Group', expires_at: 123 };
  let card = context.buildGroupInvitationCard(invitation);
  assert.equal(card.children[0].textContent, invitation.message);
  const [accept, refuse] = card.children[3].children;
  assert.equal(accept.textContent, 'Accept'); assert.equal(refuse.textContent, 'Refuse');
  card.children[2].children[0].checked = false;
  let finish;
  context.api = (...args) => {
    requests.push(args);
    return new Promise(resolve => { finish = resolve; });
  };
  const accepting = accept.listeners.click();
  assert.equal(accept.disabled, true); assert.equal(refuse.disabled, true);
  finish(); await accepting;
  assert.equal(requests[0][1], '/groups/friend-invites/id%2Fescape/respond');
  assert.equal(requests[0][2].action, 'accept'); assert.equal(requests[0][2].xp_share, false);
  assert.equal(groupsLoaded, 1); assert.equal(tasksLoaded, 1); assert.equal(rendered, 1); assert.equal(refreshed, 1);
  context.api = async (...args) => { requests.push(args); };
  card = context.buildGroupInvitationCard(invitation);
  await card.children[3].children[1].listeners.click();
  assert.equal(requests[1][2].action, 'refuse'); assert.equal(groupsLoaded, 1); assert.equal(refreshed, 2);
  context.api = async () => { throw new Error('Invitation expired'); };
  await card.children[3].children[0].listeners.click();
  assert.equal(refreshed, 3, 'Expired/stale cards must refresh after an error');
  assert.equal(card.children[3].children[0].disabled, false);
  console.log('Invitation UI actions, XP choice, disabled controls, safe text and stale-card recovery passed.');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
