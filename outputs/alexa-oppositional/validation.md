# Oppositional Alexa verification — 31 December 2026

Local release **2.3.1**. Invocation **jahosi taskwhack**. Supported local flows pass after defects were found and fixed. **Full deployed/device acceptance remains open.**

## User conversations and defects found

The new suite follows user requests through the actual compiled Alexa SDK handlers and checks database/provider effects rather than accepting a plausible response. It runs the same conversations in en-GB and en-US, with fresh server-owned dialogue state and isolated data. Amazon calls are mocked; no real reminder is created.

Initial adversarial runs demonstrated these failures before their fixes:

| User situation | Observed defect | Corrected behavior |
| --- | --- | --- |
| Change from a new-task review to a completion request with no selection | The old creation could still be confirmed | A different concrete command withdraws the older proposal even if the new request fails |
| Ask for an out-of-range completion while another waits | Yes could complete the older target | Only the fresh, valid target can reach a confirmation |
| Correct a reminder time before saying yes | The correction was ignored | The old proposal is disarmed first; valid corrections get a fresh complete date/time/zone review |
| Give an invalid replacement reminder time | Yes could still save the previous time | Invalid replacement saves nothing and requires a valid new time |
| Use old buttons or ask Help/Repeat after a correction | Last speech could be an unrelated screen error | Repeat/Resume reconstruct the actual validated reminder confirmation; old buttons remain invalid |
| Ask Help on an empty goal checklist | Help suggested checklist additions from a read-only goal flow | Goal-specific reading/back/website guidance |
| Ask Help on a completed goal checklist item | The valid read selection was treated as stale | Completed goal items remain readable without suggesting completion |
| Replace a reminder while its cancellation is held in Help | An old cancellation could target the new reminder | Confirmation binds to provider-link ID/version and task revision |
| Reject a title correction, then answer no deadline/no repeat | Older date/recurrence values survived | No explicitly clears the prior value; the final review reflects the actual draft |
| Cancel while a background read reports an older manual edit | The stale result disabled newer cancellation work | Recheck the version immediately after the network result |
| Change the date while an older PUT fails | The old failure delayed/consumed retries for the newer change | Ignore stale failure bookkeeping; preserve the new queued work |
| Disconnect or change the task during reminder creation | The request could still claim success | Revalidate on the create response, retain the returned provider ID and queue cancellation or show manual cleanup |

The expanded suite also covers a full ordinary-task journey: list/select → confirmed timed start → confirmed date move → checklist append/completion → confirmed note append/explicit read → Help confirmation barrier → parent completion → verified next occurrence. A separate journey records two genuine sporadic completions, rejects old confirmation taps and reads history. Further cases cover correction of name/date/repeat, cancelled drafts, stale task changes, completed-goal Repeat, no-goal Help, invalid category commands, and abandoning a draft from the general guide. These cases do not silently create reminders.

## Results

- **38/38 conversational scenarios passed** — 19 per English locale. Exact names/results: `conversations.json`.
- **4/4 controlled provider interleavings passed** — cancellation versus stale GET, new date versus failing PUT, disconnect during create, and task-date change during create. Exact results: `reminder-races.json`.
- Final **`npm test` at 2.3.1 passed**, including production TypeScript/CSS build, XSS sink scan and **51/51 test scripts**. The security scan retained **288 reviewed sink signatures**, with no new additions.
- **8/8 Amazon text-profiler checks passed**, four per locale: `at ten a m` → `ReminderTimeIntent`/`10:00`; `called water plants` → `CaptureTextIntent`; `due tomorrow` → `DueDateIntent`; `repeat every two weeks` → `RecurrenceIntent`/two weeks. Selected results: `utterance-profiles.json`. Some responses required a later UI observation while loading. These are recognition checks, not microphone or backend-effect tests.
- The models remain **80 intents**, invocation unchanged, previously successful combined development **build 13** at **12/31/2026 11:00 AM**. No model content changed, so a new save/build was unnecessary. Help/handler behavior changed in the backend.
- Local project analysis exited **0**, reporting **0 npm audit vulnerabilities**; fourteen available package updates remain advisory. Analysis is recorded separately from full build/test and remote CI execution.
- Latest **ten** remote GitHub Actions runs were completed/successful; no failed run needed repair. The latest committed run is [Project Analysis and Tests](https://github.com/jamesjhs/TaskIt/actions/runs/52887967274). Evidence: `github-actions.json`. Current uncommitted changes have not run remotely.
- Root/server packages and lockfiles, active application/asset references and manual versions are **2.3.1**. Earlier prompt-specific evidence remains historical.

## Coverage against the roadmap

| Prompt / requirement | Local evidence | Remaining external acceptance |
| --- | --- | --- |
| 00 shared operations, permissions, retries, voice/touch state | Core Alexa, settings/token, new conversations and provider-race tests; existing signature/timestamp/skill checks preserved | Latest backend deployment and dedicated-account simulator/device execution |
| 01 task/subtask disambiguation | Selection suite: duplicates, context, stable pages, stale records/access, voice/touch parity | Spoken recognition and dedicated-device selection |
| 02 combined filters | Filter suite: today/overdue/group/personal/type, empty recovery, membership/isolation; invalid-expression guidance offers available pickers | Latest deployed filtered readouts |
| 03 checklist append | Shared effects, correction/cancellation, capacity/order and rollback suites; full user journey | Authenticated deployed touch and screen sizes |
| 04 ordinary/checklist completion | Completion/reward/recurrence suites and full user journey; abandoned confirmations tested | Live dedicated-account effects and device acceptance |
| 05 task start | Start suite and timed user journey; retries/cancel/expiry/access safeguards | Device confirmation and visible timer status |
| 06 date changes | Rescheduling suite, full journey and date-update races; DST/local-time, removal, baselines, rollback | Deployed exact confirmations and remote reconciliation |
| 07 sporadic tasks | Sporadic suite and two-genuine-completion journey, replay/history/category isolation | Dedicated-device history and repeatable completion |
| 08 notes | Notes suite plus full journey: explicit bounded reading, full draft preview, limits, correction/cancel, privacy/access, cursor paging, retries | Latest backend and real-device/shared-screen acceptance |
| 09 goals | Goal suite plus adversarial empty/completed checklist Help, stale selection and category reads | Dedicated Echo/Echo Show visual and spoken acceptance |
| 10 supported reminder reconciliation | Shared HTTP/SDK effects, encrypted credential flow, queue rollback/restart, permission failures, manual edits/deletion, timeout/rate handling and four new races | Deployment, reciprocal authorization/events, dedicated-account consent and live provider outcomes |
| Friendly guide and corrections | Help registry/model checks, contextual stage guidance, guide yes/no barriers, actual forward outcomes, 38 new conversations and eight profiler checks | Real spoken guide → command → device outcome |

## Full verification is still blocked externally

A read-only HTTPS request to `https://www.taskwhack.com/readyz` returned `{ok:true, service:"taskit", version:"2.1.7"}` at **2026-12-31T15:54:39.155Z**. The Amazon development endpoint still targets this hosted service, so simulator/device testing would execute older code. No authenticated live task/reminder writes were attempted against that backend. This is direct evidence that local test results cannot establish delivery of 2.3.1.

The original dedicated-account task-count mismatch still requires verification/relinking before live writes. Deployment, reciprocal Amazon authorization/event setup, authenticated functional APL touch, real Echo/Echo Show, relevant screen sizes, spoken recognition and certification remain unverified. The version increase denotes the verified local release and does not close those checklist gates. No deployment, subscription/permission change, live reminder, commit, push or publication was performed.

Amazon's [current reminder overview](https://developer.amazon.com/en-US/docs/alexa/smapi/alexa-reminders-overview.html) was rechecked and still prohibits out-of-session reminder creation. Future occurrences remain explicitly `needs_session` until the user invokes Alexa and requests their reminder. Therefore the original Prompt 10 requirement for automatic background creation is not satisfied and cannot be marked verified under that API contract. Existing tracked update/cancel behavior and its setup are described in [reminder synchronization](../../docs/alexa-reminder-synchronization.md).
