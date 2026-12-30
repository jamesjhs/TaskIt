const fs = require('node:fs');
const path = require('node:path');
const { present } = require('../../server/dist/services/alexa-presentation');
let render;
const input = { requestEnvelope: { context: { System: { device: { supportedInterfaces: { 'Alexa.Presentation.APL': {} } } } } },
  responseBuilder: { withSimpleCard() {}, addDirective(value) { render = value; } } };
const controls = [ ['Today', 'filterToday'], ['Overdue', 'filterOverdue'], ['All outstanding', 'filterAll'],
  ['Choose group', 'filterGroups'], ['Choose task type', 'filterTypes'], ['Personal tasks', 'filterPersonal'],
  ['Clear filters', 'filterClear'], ['Back', 'back'], ['Cancel', 'cancel'] ].map(([label, action]) => ({ label, action }));
present(input, {}, 'You have 2 outstanding tasks. Filters: Due today; Household group; Routine, shared type; Europe/London.', [
  { label: '1. Pay bills, Household group, Routine, task, due 30 Dec 2026 in Europe/London', action: 'select', taskId: 'fictitious-1' },
  { label: '2. Water plants, Household group, Routine, task, due 30 Dec 2026 in Europe/London', action: 'select', taskId: 'fictitious-2' }, ...controls ]);
for (const [name, value] of Object.entries({ document: render.document, data: render.datasources }))
  fs.writeFileSync(path.join(__dirname, name + '.json'), JSON.stringify(value, null, 2) + '\n');
