const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
const nodes = new Map();
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {
    open: false, textContent: '', disabled: false, listeners: {},
    addEventListener(event, callback) { this.listeners[event] = callback; },
    showModal() { this.open = true; },
    close() { this.open = false; this.listeners.close?.(); },
    focus() { this.focused = true; }, setAttribute() {},
    querySelectorAll() { return []; },
  });
  return nodes.get(id);
}
const requests = [], messages = [];
let reloads = 0;
const ctx = vm.createContext({
  document: { getElementById: node }, currentUser: { id: 'me' }, encodeURIComponent,
  api: async (...args) => { requests.push(args); return { message: 'Friend removed' }; },
  toast: message => messages.push(message),
  loadFriendsLeaderboard: async () => { reloads++; },
  escHtml: value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]),
});
vm.runInContext(extract('function renderLeaderboardTable(', '// ========== Friends / Friends Leaderboard'), ctx);
vm.runInContext(extract('let pendingFriendRemoval = null;', 'async function loadGroupLeaderboards()'), ctx);
vm.runInContext(extract("  document.getElementById('removeFriendCancel').addEventListener", "  document.getElementById('reviewPendingLootBtn')"), ctx);

async function main() {
  const friendName = '<img src=x onerror=alert(1)>';
  const rows = [{ id: 'me', username: 'Me', rank: 1 }, { id: 'friend/2', username: friendName, rank: 2 }];
  const friends = ctx.renderLeaderboardTable(rows, 'me', true);
  assert.equal((friends.match(/class="friend-remove-link"/g) || []).length, 1);
  assert.ok(friends.includes('[Remove]</button>'));
  assert.ok(!friends.includes('<img'));
  assert.ok(!ctx.renderLeaderboardTable(rows, 'me').includes('friend-remove-link'), 'Group leaderboards must not show friend actions');
  ctx.removeFriend('friend/2', friendName);
  assert.equal(node('removeFriendDialog').open, true);
  assert.ok(node('removeFriendCopy').textContent.includes(friendName), 'Username is shown using textContent');
  assert.equal(node('removeFriendCancel').focused, true);
  assert.equal(requests.length, 0, 'Opening the dialog must not remove anyone');
  node('removeFriendCancel').listeners.click();
  await ctx.confirmRemoveFriend();
  assert.equal(requests.length, 0, 'Cancel must clear the pending decision');

  ctx.removeFriend('friend/2', 'Friend');
  let finish;
  ctx.api = (...args) => { requests.push(args); return new Promise(resolve => { finish = resolve; }); };
  const confirming = ctx.confirmRemoveFriend();
  await ctx.confirmRemoveFriend();
  assert.equal(requests.length, 1, 'Double clicks must send only one deletion');
  assert.equal(node('removeFriendConfirm').disabled, true);
  assert.equal(node('removeFriendCancel').disabled, true);
  let prevented = false;
  node('removeFriendDialog').listeners.cancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'Escape cannot hide an in-flight decision');
  finish({ message: 'Friend removed' }); await confirming;
  assert.equal(requests[0][0], 'DELETE');
  assert.equal(requests[0][1], '/friends/friend%2F2');
  assert.equal(node('removeFriendDialog').open, false);
  assert.equal(reloads, 1); assert.equal(messages.length, 1);

  ctx.removeFriend('friend/2', 'Friend');
  ctx.api = async () => { throw new Error('Connection failed. Please try again.'); };
  await ctx.confirmRemoveFriend();
  assert.equal(node('removeFriendDialog').open, true);
  assert.equal(node('removeFriendError').textContent, 'Connection failed. Please try again.');
  assert.equal(node('removeFriendConfirm').disabled, false);
  assert.equal(reloads, 1);
  node('removeFriendDialog').close();

  ctx.removeFriend('friend/2', 'Friend');
  ctx.currentUser = { id: 'another-account' };
  await ctx.confirmRemoveFriend();
  assert.equal(node('removeFriendDialog').open, false, 'Account changes cancel pending removal');
  assert.equal(requests.length, 1);
  ctx.currentUser = { id: 'me' };
  ctx.removeFriend('friend/2', 'Friend');
  ctx.api = async () => null;
  await ctx.confirmRemoveFriend();
  assert.equal(messages.length, 1, 'Expired sessions must not report a successful removal');
  console.log('Friend removal: inline links, escaping, cancel, confirmation, duplicate clicks, errors and account guards passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
