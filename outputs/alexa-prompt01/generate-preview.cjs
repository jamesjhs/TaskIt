const fs = require('node:fs');
const path = require('node:path');
const { present } = require('../../server/dist/services/alexa-presentation');
const { taskChoice } = require('../../server/dist/services/alexa-selection');
const base = { title: 'Pay bills', due_date: Date.UTC(2099, 0, 10), status: 'not_started', archived: 0,
  created_by: 'fictitious', updated_at: 1, type_id: 'routine', type_name: 'Routine', is_sporadic: 0,
  is_long_term_goal: 0, assignment_key: '' };
const tasks = [ { ...base, id: 'fictitious-1', group_id: null, group_name: null },
  { ...base, id: 'fictitious-2', group_id: 'fictitious-house', group_name: 'Household' },
  { ...base, id: 'fictitious-3', group_id: 'fictitious-work', group_name: 'Work', type_name: 'Admin' } ];
let render;
const input = { requestEnvelope: { context: { System: { device: { supportedInterfaces: { 'Alexa.Presentation.APL': {} } } } } },
  responseBuilder: { withSimpleCard() {}, addDirective(value) { render = value; } } };
const text = 'I found 3 matching tasks. Choose a number on this page or a unique group or task type.';
present(input, {}, text, [...tasks.map((t, i) => ({ label: `${i + 1}. ${taskChoice(t, 'Europe/London').label}`,
  action: 'select', taskId: t.id })), { label: 'Back', action: 'back' }, { label: 'Cancel', action: 'cancel' }]);
for (const [name, value] of Object.entries({ document: render.document, data: render.datasources })) {
  fs.writeFileSync(path.join(__dirname, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}
