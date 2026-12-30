const fs = require('node:fs');
const path = require('node:path');
const { present } = require('../../server/dist/services/alexa-presentation');
const { HELP_PAGES } = require('../../server/dist/services/alexa-help');
let render;
const input = { requestEnvelope: { context: { System: { device: { supportedInterfaces: { 'Alexa.Presentation.APL': {} } } } } },
  responseBuilder: { withSimpleCard() {}, addDirective(value) { render = value; } } };
HELP_PAGES.forEach((page, i) => {
  present(input, {}, `${page.title}. ${page.text} Say more help for the next topic, or resume to return to your task.`, [
    ...(i ? [{ label: 'Previous help topic', action: 'helpPrevious' }] : []),
    ...(i + 1 < HELP_PAGES.length ? [{ label: 'More help', action: 'helpMore' }] : []),
    { label: 'Return to my task', action: 'helpResume' }, { label: 'Stop', action: 'cancel' },
  ]);
  fs.writeFileSync(path.join(__dirname, `data-${page.topic}.json`), JSON.stringify(render.datasources, null, 2) + '\n');
});
fs.writeFileSync(path.join(__dirname, 'document.json'), JSON.stringify(render.document, null, 2) + '\n');
