const fs = require('node:fs');
const path = require('node:path');
const { present } = require('../../server/dist/services/alexa-presentation');
let render;
const input = { requestEnvelope: { context: { System: { device: { supportedInterfaces: { 'Alexa.Presentation.APL': {} } } } } },
  responseBuilder: { withSimpleCard() {}, addDirective(value) { render = value; } } };
const scenes = {
  title: ['For Pay bills, personal tasks, Routine, what is the subtask? Say subtask followed by its title, or cancel.',
    [{ label: 'Cancel addition', action: 'reject' }]],
  confirmation: ['Add Save the receipts to Pay bills, personal tasks, Routine? Say yes to add it, no to discard it, or subtask followed by a corrected title.',
    [{ label: 'Add subtask', action: 'confirm' }, { label: 'Change title', action: 'changeSubtaskTitle' }, { label: 'Cancel addition', action: 'reject' }]],
  checklist: ['Added Save the receipts. Selected Pay bills, personal, Routine, task, due 10 Jan 2099 in Europe/London. It has 1 outstanding subtasks. 49 checklist spaces remain. Say add another subtask to extend the checklist.',
    [{ label: '1. Save the receipts, checklist item 1', action: 'selectSubtask', taskId: 'fictitious-child' },
      { label: 'Add subtask', action: 'addSubtask' }, { label: 'Back', action: 'back' }, { label: 'Cancel', action: 'cancel' }]],
};
for (const [name, [text, actions]] of Object.entries(scenes)) {
  present(input, {}, text, actions);
  fs.writeFileSync(path.join(__dirname, 'data-' + name + '.json'), JSON.stringify(render.datasources, null, 2) + '\n');
}
fs.writeFileSync(path.join(__dirname, 'document.json'), JSON.stringify(render.document, null, 2) + '\n');
