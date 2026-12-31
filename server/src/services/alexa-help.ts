export const HELP_EXAMPLES = {
  list: { spoken: 'what tasks do I have', intent: 'ListTasksIntent' },
  today: { spoken: 'what is due today', intent: 'TodayTasksIntent' },
  openFirst: { spoken: 'the first one', intent: 'SelectOrdinalIntent', slots: { ordinal: 'first' } },
  create: { spoken: 'create a task', intent: 'CreateTaskIntent' },
  title: { spoken: 'called water plants', intent: 'CaptureTextIntent', slots: { title: 'water plants' } },
  due: { spoken: 'due tomorrow', intent: 'DueDateIntent' },
  add: { spoken: 'add another subtask', intent: 'AddSelectedSubtaskIntent' },
  childTitle: { spoken: 'subtask save the receipts', intent: 'CaptureTextIntent', slots: { title: 'save the receipts' } },
  start: { spoken: 'start the first task', intent: 'StartOrdinalTaskIntent', slots: { ordinal: 'first' } },
  startSelected: { spoken: 'start this task', intent: 'StartSelectedTaskIntent' },
  startTimed: { spoken: 'start pay bills for fifteen minutes', intent: 'StartTaskIntent', slots: { taskName: 'pay bills for fifteen minutes' } },
  complete: { spoken: 'complete the first task', intent: 'CompleteOrdinalTaskIntent', slots: { ordinal: 'first' } },
  completeChild: { spoken: 'complete this subtask', intent: 'CompleteSelectedSubtaskIntent' },
  overdue: { spoken: 'what is overdue', intent: 'OverdueTasksIntent' },
  groups: { spoken: 'choose groups', intent: 'ChooseGroupsIntent' },
  types: { spoken: 'choose task types', intent: 'ChooseTypesIntent' },
  clear: { spoken: 'clear the filters', intent: 'ClearFiltersIntent' },
  changeDate: { spoken: 'change this due date', intent: 'ChangeSelectedDateIntent' },
  moveDate: { spoken: 'move pay bills to friday', intent: 'MoveTaskIntent', slots: { target: 'pay bills to friday' } },
  deferDate: { spoken: 'defer water plants by two days', intent: 'DeferTaskIntent', slots: { target: 'water plants by two days' } },
  deferToday: { spoken: 'from today', intent: 'DeferFromTodayIntent' },
  deferDue: { spoken: 'from the due date', intent: 'DeferFromDueDateIntent' },
  removeDate: { spoken: 'remove the due date from plan the week', intent: 'RemoveDueDateIntent', slots: { taskName: 'plan the week' } },
  sporadicList: { spoken: 'list my sporadic tasks', intent: 'ListSporadicTasksIntent' },
  sporadicLast: { spoken: 'when did i last clean the filter', intent: 'LastSporadicDoneIntent', slots: { taskName: 'clean the filter' } },
  sporadicDone: { spoken: 'mark clean the filter done', intent: 'CompleteSporadicTaskIntent', slots: { taskName: 'clean the filter' } },
  sporadicSelected: { spoken: 'mark this sporadic task done', intent: 'CompleteSelectedSporadicIntent' },
  sporadicHistory: { spoken: 'read the recent history for clean the filter', intent: 'SporadicHistoryIntent', slots: { taskName: 'clean the filter' } },
  selectedHistory: { spoken: 'read the recent history', intent: 'SelectedSporadicHistoryIntent' },
  reminder: { spoken: 'remind me about water plants', intent: 'SetReminderIntent', slots: { taskName: 'water plants' } },
  time: { spoken: 'at nine a m', intent: 'ReminderTimeIntent', slots: { time: '09:00' } },
} as const;
const quote = (key: keyof typeof HELP_EXAMPLES) => '“' + HELP_EXAMPLES[key].spoken + '”';

export const HELP_PAGES = [
  { topic: 'tasks', title: 'Finding your tasks', text: `Let's start with your tasks. Say ${quote('list')} or ${quote('today')}. If I read a list, say ${quote('openFirst')} to open item one on that page. If the list is empty, ${quote('create')} starts a new task. For occasional tasks, say ${quote('sporadicList')} and choose from that separate list. If you have a sporadic task called clean the filter, try ${quote('sporadicLast')} or ${quote('sporadicHistory')}. I'll say not recorded yet if there is no saved completion.` },
  { topic: 'creation', title: 'Creating a task', text: `Say ${quote('create')}. When I ask for its name, try ${quote('title')}. When I ask when it's due, say ${quote('due')}, or no for no deadline. Answer the repeat and checklist questions with yes or no. I'll read your draft back, and save only when you say yes.` },
  { topic: 'checklists', title: 'Adding checklist items', text: `First open a task from your list. If its checklist has room, say ${quote('add')}. When I ask for the item, try ${quote('childTitle')}. I'll read the item and its parent back. Say yes to save, or no to discard just that addition. Before saving, you can say subtask followed by a corrected title. A checklist has space for fifty items.` },
  { topic: 'completion', title: 'Completing an item', text: `To start an ordinary task on your list, say ${quote('start')}, or open it and say ${quote('startSelected')}. If you have a task called pay bills, try ${quote('startTimed')}. I'll ask you to confirm. Limits are 5, 10, 15 or 60 minutes and do not ring an Alexa timer. An already started task keeps its limit. On a list of ordinary tasks, say ${quote('complete')}. I'll name the task and ask you to confirm. For a checklist item, open its parent, then open the item from its numbered checklist and say ${quote('completeChild')}. I'll ask before completing it. Finishing the checklist does not complete its parent. For a sporadic task you opened, say ${quote('sporadicSelected')}, or ${quote('sporadicDone')} if that sporadic task exists. I'll confirm before recording another completion. It stays available for next time. Say ${quote('selectedHistory')} for saved completions. Goals still need the website.` },
  { topic: 'filters', title: 'Narrowing the list', text: `Try ${quote('overdue')} to see late tasks. Say ${quote('groups')} or ${quote('types')}, then choose a number from the options I read. These filters work together. If nothing matches, say ${quote('clear')} to remove them all. Tasks without a due date appear in the all outstanding view.` },
  { topic: 'reminders', title: 'Setting an Alexa reminder', text: `Use a task with a due date and choose a time on that day that has not passed. If you have a task called water plants, say ${quote('reminder')}. Choose the task if names are similar. When I ask for a time, try ${quote('time')} if that time is still in the future. Check the date, time and time zone I read, then say yes. You may need to allow reminders in the Alexa app and ask again. Later task changes do not change that reminder. To change an outstanding ordinary task's date, open it and say ${quote('changeDate')}, then ${quote('due')}. With matching tasks you can say ${quote('moveDate')} or ${quote('deferDate')}. For a deferral I'll ask you to count ${quote('deferToday')} or ${quote('deferDue')}, if it has a due date. To remove a date, try ${quote('removeDate')} if that task exists. I'll read the old and new date and preserve the saved local time. Confirm with yes or cancel with no. Existing Alexa reminders stay unchanged.` },
] as const;

export function helpTopicPage(value: string): number {
  const name = value.trim().toLowerCase();
  const aliases = [ ['tasks', 'task lists', 'finding tasks', 'sporadic tasks', 'sporadic history'], ['creation', 'creating tasks', 'adding tasks'],
    ['checklists', 'subtasks', 'checklist items'], ['completion', 'completing tasks', 'finishing tasks', 'starting tasks', 'starting', 'time limits'],
    ['filters', 'filtering tasks'], ['reminders', 'alexa reminders', 'due dates', 'rescheduling', 'deferring tasks'] ];
  return aliases.findIndex(names => names.includes(name));
}

// These commands leave the guide and enter a real flow. Yes/no stay blocked until resume.
export const HELP_ACTION_INTENTS = new Set([
  'ListTasksIntent', 'ListSubtasksIntent', 'OpenTaskIntent', 'OpenSubtaskIntent', 'SelectOrdinalIntent', 'SelectContextIntent',
  'CreateTaskIntent', 'CaptureTextIntent', 'DueDateIntent', 'RecurrenceIntent', 'SetReminderIntent', 'ReminderTimeIntent',
  'TodayTasksIntent', 'OverdueTasksIntent', 'AllTasksIntent', 'PersonalTasksIntent', 'ClearFiltersIntent', 'FilterTasksIntent',
  'ChooseGroupsIntent', 'ChooseTypesIntent', 'AddSubtaskIntent', 'AddSelectedSubtaskIntent', 'ChangeSubtaskTitleIntent',
  'MoveTaskIntent', 'DeferTaskIntent', 'RemoveDueDateIntent', 'ChangeTaskDateIntent', 'ChangeSelectedDateIntent',
  'MoveSelectedTomorrowIntent', 'RemoveSelectedDateIntent', 'DeferFromTodayIntent', 'DeferFromDueDateIntent',
  'ListSporadicTasksIntent', 'OpenSporadicTaskIntent', 'LastSporadicDoneIntent', 'CompleteSporadicTaskIntent',
  'SporadicHistoryIntent', 'CompleteSelectedSporadicIntent', 'SelectedSporadicHistoryIntent',
  'StartTaskIntent', 'StartOrdinalTaskIntent', 'StartSelectedTaskIntent',
  'CompleteTaskIntent', 'CompleteSubtaskIntent', 'CompleteSubtaskInTaskIntent', 'CompleteOrdinalTaskIntent', 'CompleteOrdinalSubtaskIntent',
  'CompleteSelectedTaskIntent', 'CompleteSelectedSubtaskIntent',
]);
