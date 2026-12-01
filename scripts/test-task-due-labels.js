const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
process.env.TZ = 'Europe/London';
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const context = vm.createContext({ currentUser: { locale: 'en-GB' } });
const start = html.indexOf('function userLocale()');
vm.runInContext(html.slice(start, html.indexOf('let currentGroupId = null;', start)), context);
const date = (year, month, day, hour = 0) => new Date(year, month - 1, day, hour).getTime();
const now = date(2026, 12, 1, 15);
const cases = [
  [date(2026, 11, 30), 'Overdue'],
  [date(2026, 12, 1), 'Due: Today'],
  [date(2026, 12, 2), 'Due: Tomorrow'],
  [date(2026, 12, 3), 'Due: 2 days from now (03/12/2026)'],
  [date(2026, 12, 7), 'Due: 6 days from now (07/12/2026)'],
  [date(2026, 12, 8), 'Due: 1 week from now (08/12/2026)'],
  [date(2026, 12, 9), 'Due: 1 week 1 day from now (09/12/2026)'],
  [date(2026, 12, 11), 'Due: 1 week 3 days from now (11/12/2026)'],
  [date(2026, 12, 14), 'Due: 1 week 6 days from now (14/12/2026)'],
  [date(2026, 12, 15), 'Due: 2 weeks from now (15/12/2026)'],
  [date(2026, 12, 16), 'Due: Over 2 weeks from now (16/12/2026)'],
  [date(2026, 12, 31), 'Due: Over 2 weeks from now (31/12/2026)'],
  [date(2027, 1, 1), 'Due: 1 month from now (01/01/2027)'],
  [date(2027, 1, 2), 'Due: Over 1 month from now (02/01/2027)'],
  [date(2027, 2, 1), 'Due: 2 months from now (01/02/2027)'],
  [date(2027, 2, 2), 'Due: Over 2 months from now (02/02/2027)'],
  [date(2027, 12, 1), 'Due: 1 year from now (01/12/2027)'],
  [date(2027, 12, 2), 'Due: Over 1 year from now (02/12/2027)'],
  [date(2028, 12, 1), 'Due: 2 years from now (01/12/2028)'],
];
for (const [due, expected] of cases) assert.equal(context.fmtTaskDueDate(due, now), expected);
assert.equal(context.fmtTaskDueDate(date(2026, 11, 30), now, 'complete'), 'Due: 30/11/2026');
assert.equal(context.fmtTaskDueDate(NaN, now), '');
assert.equal(context.fmtTaskDueDate(date(2027, 2, 28), date(2027, 1, 31)), 'Due: 1 month from now (28/02/2027)');
assert.equal(context.fmtTaskDueDate(date(2029, 2, 28), date(2028, 2, 29)), 'Due: 1 year from now (28/02/2029)');
for (const [before, after] of [[date(2026, 3, 28, 15), date(2026, 3, 29)], [date(2026, 10, 24, 15), date(2026, 10, 25)]]) {
  assert.equal(context.fmtTaskDueDate(after, before), 'Due: Tomorrow', 'DST must not change calendar-day labels');
}
context.currentUser.locale = 'en-US';
assert.equal(context.fmtTaskDueDate(date(2026, 12, 3), now), 'Due: 2 days from now (12/3/2026)');
context.currentUser.locale = 'en-GB';

// Exercise the real card renderer: midnight today must not be styled as overdue.
const grid = { innerHTML: '', querySelector() { return null; } };
Object.assign(context, {
  document: { getElementById: id => id === 'taskGrid' ? grid : null },
  currentFilter: { showGroupTasks: true }, _farFutureExpanded: true, _lastRenderInput: [],
  escHtml: value => String(value), jsArg: value => JSON.stringify(value),
  statusMeta: () => ({ label: 'Not Started', cls: 'badge-not-started' }),
});
const renderStart = html.indexOf('function renderTasks(tasks)');
vm.runInContext(html.slice(renderStart, html.indexOf('function toggleFarFuture()', renderStart)), context);
const today = new Date(); today.setHours(0, 0, 0, 0);
context.renderTasks([{ id: 'today', title: 'Today task', due_date: today.getTime(), status: 'not_started' }]);
assert.match(grid.innerHTML, /Due: Today/);
assert.doesNotMatch(grid.innerHTML, /due-overdue/);
assert.match(grid.innerHTML, /task-card-due-soon/);
console.log('Friendly task dates: requested labels, months/years, DST, completed tasks, locale, and card styling passed.');
