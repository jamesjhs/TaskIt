# Prompts 06 and 07 — 31 December 2026

## Implemented behavior

Prompt 06 adds confirmed due-date moves/removal for outstanding ordinary tasks, with named and selected-task voice paths and matching Echo Show Tomorrow, Choose date by voice, Remove due date and Save/Cancel controls. Relative deferrals explicitly ask whether to count from today or the existing due date; the latter requires a date. Whole day/week intervals totaling 1–365 days are accepted without rounding. Named Move supports today, tomorrow, bare weekdays (next occurrence including today) and ISO days; other wording prompts for a separate specific `AMAZON.DATE` answer. For names containing `to` or `by`, select the task and give its date separately. Invalid days/ranges never save.

Confirmation reads the old and proposed exact date/time, UTC offset and account time zone (UTC if unset). Moves preserve wall-clock seconds/milliseconds and local-midnight semantics; setting a previously absent date uses midnight. Explicit removal removes the date/time. DST gaps reject; folds use the existing earlier-occurrence policy. Shared `deferTask` preserves its audit note and other task/recurrence fields, including the original recurrence anchor. Same-date requests are no-ops. Account, access, revision, local-day and time-zone checks prevent stale confirmations. Details and filtered Back membership refresh after saving. Existing Alexa reminders remain unchanged.

Prompt 07 adds a separate sporadic list/detail, last-done readout, recent history and confirmed Mark done. The web and Alexa share extracted `readSporadicTasks` access/order (unrecorded first, then oldest last-done, then creation time); web response fields remain unchanged. Authorized `readSporadicHistory` returns up to thirty newest completion events, paged three at a time with stable snapshots, local calendar labels and local times. `task_history_task_action_time` supports bounded reads and event-count revisions. Missing data is “not recorded yet”; imported future records are described accurately.

Shared `completeSporadicTask` records each genuine new confirmed completion, last-done information and normal rewards/history, leaving the task available. Request claims, consumed tokens and task revisions including event count block delivery retries/repeated taps and competing confirmations, even at identical timestamps. A later new request/confirmation can record another completion. Ordinary tasks with the same title remain separate. No sporadic creation, backdating, history deletion, goal completion, note reading or reminder synchronization is added.

The six-topic guide, contextual help, consent, privacy and both user guides were updated together. Guide yes/no cannot confirm a held change; Resume/Repeat reconstruct and revalidate the actual target/question. New concrete commands discard older confirmations. Shared-device exposure of sporadic history is disclosed.

## Local validation and release

- Root/server packages and lockfiles, active application/asset references and document version headers/footers are **2.1.7**, as explicitly requested. Historical release/evidence versions remain historical.
- `npm test` rebuilt **taskit/taskit-server 2.1.7** successfully (XSS sink scan, CSS and TypeScript), then passed **47/47 test scripts**. Both new suites also passed again after adding optional fictitious preview-input capture.
- `test-alexa-rescheduling.js` uses an isolated in-memory database, the actual local Express defer endpoint and SDK voice/touch. It verifies no write before confirmation, named/selected/relative/removal help paths, both deferral bases, no-date recovery, one audit note, preserved fields/recurrence/anchor, precise time/milliseconds, date-only/DST gaps/folds, filtered-list refresh, cancellation/competing actions, help barriers/resume/repeat, duplicate stable-ID selection, forged/foreign/stale screens, changed/deleted/category/closed records, day/time-zone/session/account invalidation and transaction rollback. Amazon APIs are mocked.
- `test-alexa-sporadic.js` compares actual web list/order/completion with SDK voice/touch. It covers first and genuine second completions, real history/rewards, same-millisecond competing actions, request replay/repeated taps, ordinary-category separation, empty/duplicate lists and histories, history paging/help, cancellations/competing commands, guide barriers/resume, stale/forged/foreign screens, record/history changes, access/membership/session/account loss, local-midnight/DST/future labels, escaping and transaction rollback. No real reminders were sent.
- The existing regression suites remain passing. Help example/sample routes match both repository models, and new examples are exercised forward to confirmed writes or actual read results.
- `*-preview-input.json` files are fictitious local SDK-produced APL directives, not screenshots or visual/device acceptance. Regenerate by setting `ALEXA_EXTENDED_PREVIEWS=1` in the current shell and running the two new test scripts.

## Amazon development console

Used the Windows computer-use skill in the existing signed-in Chrome developer session. Verified the expected skill ID from `alexa-to-do.md`, development stage and locale. The existing US invocation editor and JSON source showed the user's **jahosi taskwhack** name; both repository and saved English models preserve that name. The original 48-intent models were extended to **64 intents** (nine date and seven sporadic intents), including help aliases. Both en-US/en-GB saves reported **Skill Saved Successfully** / **saved without errors**.

Successful build history recorded **Latest (11)**, **English (UK) + 1**, **12/31/2026 @ 2:18 AM**. The US editor independently showed the same last successful build time. No endpoint, certificate, interface, linking credentials, permissions, distribution or certification settings were changed. Manifest invocation examples were updated locally; no distribution update was submitted.

All **36/36** development text-profiler checks passed: eighteen per locale, including the twelve new help examples, named sporadic open and five new help aliases. Exact **Selected intent** and slot observations are in `utterance-profile.json`; alternatives under Other considered intents were not counted. Both locales normalized “two days” to `2 days`, which the parser accepts. No model correction or additional rebuild was needed. This establishes text recognition only, not microphone recognition or backend/device effects.

## GitHub Actions and equivalent local checks

The GitHub connector inspected the ten latest repository Actions runs: **all completed successfully**. The current HEAD (`be7a7bf84aa114484b545cfedb0914bb6d77f048`) push run [Project Analysis and Tests #35](https://github.com/jamesjhs/TaskIt/actions/runs/52882540996) and its `analysis` job steps all succeeded, including dependency installation, project analysis, production build/tests, evidence upload and result enforcement. Sanitized summaries are in `github-actions.json`. There was no current Actions failure requiring a fix or rerun.

Ran the same local `node scripts/analyze-project.js` used by that workflow: exit 0, **zero npm audit vulnerabilities**, static UX-presence checks passed and workflow-file inventory passed. Fourteen packages had newer versions; those were advisory findings, not blocking errors. Inventory is not proof of workflow execution, and static attribute checks are not an accessibility audit. No dependency upgrade was needed to resolve a build/audit/Actions error.

The new changes are uncommitted/unpushed and therefore have **not** run remotely in Actions. Existing green runs validate their own commits; the new source is covered by the local versioned build/tests/analysis above.

## Remaining delivery limits

No commit, push, deployment, live task/reminder write, dedicated-account relinking, remote end-to-end simulator/touch test, visual APL preview, real Echo/Echo Show acceptance or publication/certification submission occurred. The configured remote endpoint serves its deployed backend, not these local changes. Deployment remains separately authorized; verify/relink the dedicated account before live writes because of the earlier task-count mismatch. Background reminder synchronization remains Prompt 10.
