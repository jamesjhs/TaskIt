const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
const source = html.slice(html.indexOf('function closeTaskStatusMenus()'), html.indexOf('// ========== Sporadic Tasks'));
let hidden = true;
let expanded = 'false';
const actions = [];
const document = { activeElement: null, querySelectorAll: () => [control] };
const card = { dataset: { openTask: 'task-one' } };
const menu = {
  classList: { add: () => { hidden = true; }, remove: () => { hidden = false; } },
  querySelector: () => options[0],
};
function target(kind, status) {
  const item = {
    dataset: { taskStatus: status },
    closest(selector) {
      if (selector === '.task-card-status-trigger') return kind === 'trigger' ? trigger : null;
      if (selector === '[data-task-status]') return kind === 'option' ? item : null;
      if (selector === '.task-card-status-control') return ['trigger', 'option', 'padding'].includes(kind) ? control : null;
      if (selector === '[data-open-task]') return kind === 'outside' ? null : card;
      return null;
    },
    focus() { document.activeElement = item; },
  };
  return item;
}
const trigger = Object.assign(target('trigger'), {
  getAttribute: () => expanded,
  setAttribute: (_name, value) => { expanded = value; },
});
const options = ['not_started', 'started', 'complete'].map(status => target('option', status));
const control = {
  querySelector: selector => selector === '.task-card-status-trigger' ? trigger : menu,
  querySelectorAll: () => options,
};
trigger.parentElement = control;
const context = vm.createContext({ document, tasksMap: new Map([['task-one', {}]]),
  currentDetailTask: null,
  openDetailById: id => actions.push(['open', id]), quickStatus: status => actions.push(['status', status]) });
vm.runInContext(source, context);
const click = node => context.handleTaskCardClick({ target: node });
const key = (node, value) => context.handleTaskStatusMenuKeydown({ target: node, key: value, preventDefault() {} });

click(trigger);
assert.equal(hidden, false);
assert.equal(expanded, 'true');
assert.deepEqual(actions, [], 'Opening the menu must not open the task');
click(target('padding'));
assert.deepEqual(actions, [], 'Clicking menu padding must not open the task');
for (const option of options) {
  click(option);
  const expected = option.dataset.taskStatus === 'complete' ? [['status', 'complete']] :
    [['open', 'task-one'], ['status', option.dataset.taskStatus]];
  assert.deepEqual(actions.splice(0), expected);
  assert.equal(hidden, true);
}
click(trigger);
key(options[0], 'ArrowDown');
assert.equal(document.activeElement, options[1]);
key(options[1], 'End');
assert.equal(document.activeElement, options[2]);
key(options[2], 'Escape');
assert.equal(hidden, true);
assert.equal(document.activeElement, trigger);
click(trigger);
click(target('outside'));
assert.equal(hidden, true);
click(target('card'));
assert.deepEqual(actions.splice(0), [['open', 'task-one']]);
context.tasksMap.clear();
click(options[0]);
assert.deepEqual(actions, [], 'Stale cards must not change another open task');

// Use the real completion handler to verify the dropdown opens the popup without saving.
let popupHidden = true;
context.document.getElementById = () => ({
  classList: { remove: () => { popupHidden = false; } }, focus() {},
});
context.api = () => { throw new Error('Choosing Complete must ask for confirmation before saving'); };
context.tasksMap.set('task-one', { id: 'task-one', status: 'not_started' });
const quickStart = html.indexOf('async function quickStatus(status, completionConfirmed = false)');
vm.runInContext(html.slice(quickStart, html.indexOf('function editCurrentTask()', quickStart)), context);
click(options[2]);
assert.equal(popupHidden, false, 'Complete from the card dropdown must open the completion popup');
assert.equal(context.currentDetailTask.id, 'task-one');
assert.deepEqual(actions, [], 'The task detail must not open behind the completion popup');
console.log('Task status menu: clicks, all three choices, dismissal, keyboard navigation, and stale-card guards passed.');
