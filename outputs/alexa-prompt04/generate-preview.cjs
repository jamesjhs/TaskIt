const fs = require('node:fs');
const path = require('node:path');
const { present } = require('../../server/dist/services/alexa-presentation');
let render;
const input = { requestEnvelope: { context: { System: { device: { supportedInterfaces: { 'Alexa.Presentation.APL': {} } } } } },
  responseBuilder: { withSimpleCard() {}, addDirective(value) { render = value; } } };
const scenes = {
  task: ['Complete task Water plants, personal tasks, Routine? Say yes to complete it or no to cancel. Existing Alexa reminders will not change automatically.',
    [{ label: 'Complete task', action: 'confirm' }, { label: 'Cancel completion', action: 'reject' }]],
  subtask: ['Complete checklist item Save receipts in Pay bills, Household group, Routine? This does not complete the parent task. Say yes to complete it or no to cancel.',
    [{ label: 'Complete checklist item', action: 'confirm' }, { label: 'Cancel completion', action: 'reject' }]],
  feedback: ['Completed task Water plants. The next occurrence was created, due 6 Jan 2099 in Europe/London. Existing Alexa reminders must be managed in the Alexa app. You have 1 outstanding tasks.',
    [{ label: '1. Water plants, personal, Routine, due 6 Jan 2099 in Europe/London', action: 'select', taskId: 'fictitious-next' },
      { label: 'Today', action: 'filterToday' }, { label: 'Overdue', action: 'filterOverdue' }, { label: 'All outstanding', action: 'filterAll' }, { label: 'Cancel', action: 'cancel' }]],
};
for (const [name, [text, actions]] of Object.entries(scenes)) {
  present(input, {}, text, actions);
  fs.writeFileSync(path.join(__dirname, 'data-' + name + '.json'), JSON.stringify(render.datasources, null, 2) + '\n');
}
fs.writeFileSync(path.join(__dirname, 'document.json'), JSON.stringify(render.document, null, 2) + '\n');
