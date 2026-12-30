const fs = require('node:fs');
const additions = [
  { name: 'AddSubtaskIntent', slots: [{ name: 'taskName', type: 'AMAZON.SearchQuery' }], samples: [
    'add a subtask to {taskName}', 'add subtask to {taskName}', 'add a checklist item to {taskName}' ] },
  { name: 'AddSelectedSubtaskIntent', samples: ['add a subtask', 'add another subtask', 'add a checklist item', 'add another checklist item'] },
  { name: 'ChangeSubtaskTitleIntent', samples: ['change the subtask title', 'correct the subtask title', 'change that title'] },
];
for (const locale of ['en-GB', 'en-US']) {
  const file = `alexa/skill-package/interactionModels/custom/${locale}.json`;
  const model = JSON.parse(fs.readFileSync(file));
  for (const intent of additions) if (!model.interactionModel.languageModel.intents.some(i => i.name === intent.name)) model.interactionModel.languageModel.intents.push(intent);
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
}
