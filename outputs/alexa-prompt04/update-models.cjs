const fs = require('node:fs');
const search = (name, slot, samples) => ({ name, slots: [{ name: slot, type: 'AMAZON.SearchQuery' }], samples });
const ordinal = (name, samples) => ({ name, slots: [{ name: 'ordinal', type: 'AMAZON.Ordinal' }], samples });
const additions = [
  search('CompleteTaskIntent', 'taskName', ['mark {taskName} complete', 'complete task {taskName}', 'complete {taskName}']),
  search('CompleteSubtaskIntent', 'subtaskName', ['complete subtask {subtaskName}', 'mark subtask {subtaskName} complete']),
  search('CompleteSubtaskInTaskIntent', 'target', ['tick off {target}', 'complete checklist item {target}']),
  ordinal('CompleteOrdinalTaskIntent', ['complete the {ordinal} task', 'mark the {ordinal} task complete']),
  ordinal('CompleteOrdinalSubtaskIntent', ['complete the {ordinal} subtask', 'tick off the {ordinal} checklist item']),
  { name: 'CompleteSelectedTaskIntent', samples: ['complete this task', 'mark this task complete'] },
  { name: 'CompleteSelectedSubtaskIntent', samples: ['complete this subtask', 'tick this item off', 'complete this checklist item'] },
];
for (const locale of ['en-GB', 'en-US']) {
  const file = `alexa/skill-package/interactionModels/custom/${locale}.json`;
  const model = JSON.parse(fs.readFileSync(file));
  for (const intent of additions) if (!model.interactionModel.languageModel.intents.some(i => i.name === intent.name)) model.interactionModel.languageModel.intents.push(intent);
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
}
