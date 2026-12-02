const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const intervals = new Map(), timeouts = new Map();
let nextId = 1;
const context = vm.createContext({
  setInterval: (callback, delay) => { const id = nextId++; intervals.set(id, { callback, delay }); return id; },
  clearInterval: id => intervals.delete(id),
  setTimeout: (callback, delay) => { const id = nextId++; timeouts.set(id, { callback, delay }); return id; },
  clearTimeout: id => timeouts.delete(id),
  checkVersion() {}, refreshNotifications() {}, refreshTaskTimers() {}, maybeShowPwaInstallPrompt() {},
  document: { getElementById: () => ({ classList: { add() {}, remove() {} } }) },
  clearStoredAuth() {}, localStorage: {}, sessionStorage: {}, unlockedArcadeKeys: new Set(),
  closeArcade() {}, closeDetailModal() {},
  fetch: async () => ({}), window: { location: { replace() {} } },
});
vm.runInContext(html.slice(html.indexOf('let _appBackgroundIntervals ='), html.indexOf('async function initApp()')), context);
vm.runInContext(html.slice(html.indexOf('function logout()'), html.indexOf('function goToAuth(')), context);
context.startAppBackgroundJobs();
assert.equal(intervals.size, 3);
assert.equal(timeouts.size, 1);
const firstIds = [...intervals.keys(), ...timeouts.keys()];
context.startAppBackgroundJobs();
assert.equal(intervals.size, 3, 'Repeated initialization must replace old pollers');
assert.equal(timeouts.size, 1);
assert.ok(firstIds.every(id => !intervals.has(id) && !timeouts.has(id)));
assert.deepEqual([...intervals.values()].map(item => item.delay), [300000, 300000, 1000]);
context.logout();
assert.equal(intervals.size, 0, 'Logout must stop all pollers');
assert.equal(timeouts.size, 0, 'Logout must cancel the delayed install prompt');
context.startAppBackgroundJobs();
assert.equal(intervals.size, 3, 'Logging in again starts one set of pollers');
context.stopAppBackgroundJobs();
context.stopAppBackgroundJobs();
assert.equal(intervals.size, 0);
console.log('Background jobs: repeated initialization, logout cleanup, relogin and pending prompt cancellation passed.');
