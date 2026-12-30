# Spoken help development validation

30 December 2026. Existing Task Whack development skill, signed-in JR session,
`amzn1.ask.skill.11c4e39a-6723-49a0-bc19-f0e1dc385c2c`.

Both en-GB/en-US models saved with 45 intents. The console lists 7 slot types (2 custom plus 5 built-in). Amazon successful
build history showed **Latest (9), English (UK) + 1, 12/30/2026 8:52 PM**.
This includes previously pending Prompt 03/04 intents. Locale syncing remains off.
No endpoint, account-linking, permissions, publication or certification changes.

US utterance profiler selected the following intents/slots (model-only; no backend writes):

| Utterance | Selected intent | Selected slot |
| --- | --- | --- |
| what can i do | WhatCanIDoIntent | — |
| help me with reminders | HelpTopicIntent | topic: reminders |
| more help | MoreHelpIntent | — |
| resume | ResumeHelpIntent | — |
| help me with creating tasks | HelpTopicIntent | topic: creating tasks |
| what tasks do i have | ListTasksIntent | — |
| what is due today | TodayTasksIntent | — |
| the first one | SelectOrdinalIntent | ordinal: 1 |
| create a task | CreateTaskIntent | title unfilled, as intended |
| called water plants | CaptureTextIntent | title: water plants |
| due tomorrow | DueDateIntent | date: 2026-12-31 |
| add another subtask | AddSelectedSubtaskIntent | — |
| subtask save the receipts | CaptureTextIntent | title: save the receipts |
| complete the first task | CompleteOrdinalTaskIntent | ordinal: 1 |
| complete this subtask | CompleteSelectedSubtaskIntent | — |
| what is overdue | OverdueTasksIntent | — |
| choose groups | ChooseGroupsIntent | — |
| choose task types | ChooseTypesIntent | — |
| clear the filters | ClearFiltersIntent | — |
| remind me about water plants | SetReminderIntent | taskName: water plants |
| at nine a m | ReminderTimeIntent | time: 09:00 |

The first task-type query displayed no result; a repeat selected ChooseTypesIntent.
The time query also displayed other considered interpretations; its selected
interpretation was 09:00.

All 16 quoted action examples match the repository model templates and pass
sequential local SDK workflow tests, including verified task/checklist effects
and mocked reminder creation. The production build and all 44 test scripts passed;
the final unlinked-account introduction also passed the production build and help/core
Alexa suites. This does not establish end-to-end deployed simulator/device behavior.
Backend deployment is still required. No live task or reminder was changed.
