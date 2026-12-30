const fs = require('node:fs');
const additions = [
  { name: 'WhatCanIDoIntent', samples: ['what can i do', 'what can you do', 'show me what i can do', 'give me a tour', 'show me the guide'] },
  { name: 'MoreHelpIntent', samples: ['more help', 'more examples', 'next help topic'] },
  { name: 'ResumeHelpIntent', samples: ['resume', 'continue my task', 'go back to my task', 'skip help', 'skip the guide', 'skip'] },
  { name: 'HelpTopicIntent', slots: [{ name: 'topic', type: 'HELP_TOPIC' }], samples: ['help me with {topic}', 'help with {topic}', 'how do i use {topic}'] },
];
const topics = [ ['tasks', 'task lists', 'finding tasks'], ['creation', 'creating tasks', 'adding tasks'],
  ['checklists', 'subtasks', 'checklist items'], ['completion', 'completing tasks', 'finishing tasks'],
  ['filters', 'filtering tasks'], ['reminders', 'alexa reminders'] ];
for (const locale of ['en-GB', 'en-US']) {
  const file = `alexa/skill-package/interactionModels/custom/${locale}.json`;
  const model = JSON.parse(fs.readFileSync(file)); const language = model.interactionModel.languageModel;
  for (const intent of additions) if (!language.intents.some(i => i.name === intent.name)) language.intents.push(intent);
  if (!language.types.some(t => t.name === 'HELP_TOPIC')) language.types.push({ name: 'HELP_TOPIC', values: topics.map(([value, ...synonyms]) => ({ name: { value, synonyms } })) });
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
}
