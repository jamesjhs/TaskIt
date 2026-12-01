const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const nodes = new Map();
function get(id) {
  if (!nodes.has(id)) {
    const classes = new Set();
    nodes.set(id, { value: '', style: {}, disabled: false, textContent: '', innerHTML: '',
      classList: { add: name => classes.add(name), contains: name => classes.has(name),
        toggle(name, hidden) { hidden ? classes.add(name) : classes.delete(name); } },
      addEventListener(event, handler) { this[event] = handler; }, focus() { this.focused = true; },
    });
  }
  return nodes.get(id);
}
const ownerTask = { id: 'one', created_by: 'owner', status: 'not_started' };
const requests = [], errors = [];
let subtasks = [], finishPost, rejectPost, refreshes = 0;
const context = vm.createContext({
  currentDetailTask: ownerTask, currentUser: { id: 'owner' }, token: 'token',
  document: { getElementById: get }, escHtml: value => String(value).replace(/</g, '&lt;'),
  toast: message => errors.push(message), loadTasks: () => { refreshes++; },
  api: async (method, url, body) => {
    requests.push({ method, url, body });
    if (method === 'GET') return subtasks;
    await new Promise((resolve, reject) => { finishPost = resolve; rejectPost = reject; });
    subtasks.push({ id: 'new', title: body.title, completed: 0 });
  },
});
vm.runInContext(html.slice(html.indexOf('const _detailSubtaskRequests ='), html.indexOf('async function toggleSubtask(')), context);
const submit = () => get('detailAddSubtaskForm').submit({ preventDefault() {} });
async function main() {
  await context.loadSubtasks('one');
  assert.equal(get('detailSubtaskSection').classList.contains('hidden'), false, 'Empty tasks must expose Add subtask');
  assert.equal(get('detailAddSubtaskForm').classList.contains('hidden'), false);
  get('detailNewSubtask').value = '   ';
  await submit();
  assert.equal(requests.filter(request => request.method === 'POST').length, 0);
  get('detailNewSubtask').value = '  New subtask  ';
  const saving = submit();
  assert.equal(get('detailAddSubtaskBtn').disabled, true);
  await submit();
  assert.equal(requests.filter(request => request.method === 'POST').length, 1, 'Repeated submits must not duplicate subtasks');
  assert.equal(requests.at(-1).url, '/tasks/one/subtasks');
  assert.equal(requests.at(-1).body.title, 'New subtask');
  finishPost();
  await saving;
  assert.match(get('detailSubtaskList').innerHTML, /New subtask/);
  assert.equal(get('detailSubtaskProgress').textContent, '0 of 1 completed');
  assert.equal(get('detailNewSubtask').value, '');
  assert.equal(get('detailAddSubtaskBtn').disabled, false);
  assert.equal(refreshes, 1);

  get('detailNewSubtask').value = 'Keep this draft';
  const failing = submit();
  rejectPost(new Error('Save failed'));
  await failing;
  assert.equal(get('detailNewSubtask').value, 'Keep this draft');
  assert.equal(get('detailAddSubtaskBtn').disabled, false);
  assert.deepEqual(errors, ['Save failed']);

  const switching = submit();
  context.currentDetailTask = { ...ownerTask, id: 'two' };
  get('detailNewSubtask').value = 'Other task draft';
  context.renderSubtaskList([]);
  finishPost();
  await switching;
  assert.equal(get('detailNewSubtask').value, 'Other task draft');
  assert.equal(get('detailSubtaskList').innerHTML, '', 'Saving must not insert a subtask into another popup');
  context.currentDetailTask = { ...ownerTask, status: 'complete' };
  context.renderSubtaskList(subtasks);
  assert.equal(get('detailAddSubtaskForm').classList.contains('hidden'), true);
  const before = requests.length;
  await submit();
  assert.equal(requests.length, before);
  context.currentDetailTask = ownerTask;
  context.renderSubtaskList(Array.from({ length: 50 }, (_, index) => ({ id: String(index), title: 'Item', completed: 0 })));
  assert.equal(get('detailAddSubtaskForm').classList.contains('hidden'), true, 'Respect the 50-subtask limit');
  console.log('Preview subtask creation: empty tasks, validation, save, retries, duplicate submits, task switching and completion/limit guards passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
