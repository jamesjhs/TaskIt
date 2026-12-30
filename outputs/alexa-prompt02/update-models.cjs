const fs = require('node:fs');
const additions = [
  { name: 'TodayTasksIntent', samples: ['what is due today', 'what tasks are due today', 'show tasks due today', 'show today tasks'] },
  { name: 'OverdueTasksIntent', samples: ['what is overdue', 'what tasks are overdue', 'show overdue tasks'] },
  { name: 'AllTasksIntent', samples: ['show all outstanding tasks', 'show all tasks', 'all outstanding tasks'] },
  { name: 'PersonalTasksIntent', samples: ['show only my personal tasks', 'show personal tasks', 'only my personal tasks'] },
  { name: 'ClearFiltersIntent', samples: ['clear the filters', 'clear filters', 'reset filters'] },
  { name: 'ChooseGroupsIntent', samples: ['choose groups', 'choose a group', 'change the group filter'] },
  { name: 'ChooseTypesIntent', samples: ['choose task types', 'choose a task type', 'change the task type filter'] },
  { name: 'FilterTasksIntent', slots: [{ name: 'filters', type: 'AMAZON.SearchQuery' }], samples: ['show {filters}', 'filter by {filters}'] },
];
for (const locale of ['en-GB', 'en-US']) {
  const file = `alexa/skill-package/interactionModels/custom/${locale}.json`;
  const model = JSON.parse(fs.readFileSync(file));
  for (const intent of additions) if (!model.interactionModel.languageModel.intents.some(i => i.name === intent.name)) model.interactionModel.languageModel.intents.push(intent);
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
}
