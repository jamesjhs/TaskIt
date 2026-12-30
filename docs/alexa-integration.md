# TaskWhack Alexa integration

The implementation runs inside the existing TaskWhack Express application and uses the same database and user accounts. No Lambda function, separate task database, or AWS hosting is required. The public skill endpoint and account-linking pages use **https://www.taskwhack.com**. Amazon still provides speech recognition, skill distribution and reminder delivery.

This repository contains the server implementation, an Alexa skill manifest, UK/US English interaction models and an account-linking configuration example. The existing Task Whack skill's UK development model was saved and successfully built in Amazon's console on 29 December 2026. The database-settings update still needs production deployment and configuration; account linking, live device delivery and certification are separate steps.

Prompt 00 validation on 30 December 2026: the production build and all 38 test scripts passed locally. The expanded Alexa tests use an isolated in-memory database and mocked Amazon APIs; no real reminders were sent. After final access/paging refinements, the relevant Alexa, transition, membership and reward tests also passed.

The first console attempt on 30 December was blocked because the skill was in certification. After the user withdrew it, Amazon confirmed **In Dev** and development changes were successfully saved. The existing skill remains `amzn1.ask.skill.11c4e39a-6723-49a0-bc19-f0e1dc385c2c` in the signed-in JR session.

Follow-up development configuration:

- Replaced the `ReflectorTemplateSkill` Lambda endpoint with `https://www.taskwhack.com/api/alexa/skill`, using the trusted certificate authority setting. Amazon reported **Skill Manifest Saved Successfully**.
- Enabled APL with the console's supported viewport selections and successfully saved the manifest. Documents are returned inline by the backend; a separate saved visual-response resource is not needed.
- Added `AMAZON.RepeatIntent` and `BackIntent` to the existing UK model, preserving its other intents. UK build **4** succeeded at **12/30/2026 12:15 AM**, as displayed by Amazon.
- Corrected an earlier locale-reporting mistake: the console footer's English (US) label described the console language, not a configured skill locale. Added the US English development locale, imported the repository's complete `en-US.json`, and saved it with 18 intents. Locale syncing remains off.
- Ran Build skill again across both configured locales. Amazon's successful-build history shows latest build **5**, **English (UK) + 1**, at **12/30/2026 12:18 AM**; the build-status view identified GB and US as its two locales.

Backend deployment remains separately authorised work. A console build is not a deployment or an end-to-end device test. No publishing, resubmission for certification, production configuration change, account-linking credential change, commit or push was performed. Functional simulator and real Echo/Echo Show voice/touch tests require the updated backend and a dedicated linked account with fictitious tasks.

Additional follow-up checks: Amazon's US utterance profiler resolved `go back` to `BackIntent` and `repeat` to `AMAZON.RepeatIntent`. The actual compiled presentation helper generated preview documents with fictitious task data in `outputs/alexa-prompt00/`. Amazon's APL authoring tool rendered them at Echo Show 2 (1280 × 800) and Echo Show 5 (960 × 480) sizes; scrolling reached Next and Cancel on the smaller screen. Row widths are now explicitly constrained to their parent width. The preview used an unsaved authoring template, not a separately saved visual response. A row tap was tried in authoring live-preview mode, but no authenticated backend event was verified, so functional touch validation remains outstanding. Production build and the mocked Alexa integration suite passed again after the layout refinement.

Live follow-up on 30 December: after the user linked an account, simulator launch initially failed with “I am unable to reach the requested skill”. Amazon's credential-free Manual JSON diagnostic reported `Certificate for host 'www.taskwhack.com' contains wildcard '*.taskwhack.com'`. The initial `Trusted` declaration was incorrect for the served certificate. Corrected the existing development endpoint and repository manifest to `Wildcard`, then observed successful combined GB/US build **6** at **12/30/2026 9:19 AM**. A linked US simulator launch then reached TaskWhack and returned a task list. The returned count was 26, whereas the previously verified test-account web list was empty; write tests were paused pending confirmation/relinking of the dedicated account. No task content or credentials are recorded here. Endpoint signature/timestamp verification remained enabled; an unsigned endpoint probe was rejected with HTTP 400. Read-only Cloudflare inspection found older challenges on `/alexa/token`; no Cloudflare settings were changed.

## Implemented behaviour

Prompt 04 adds confirmed ordinary-task and checklist completion. Say “mark water plants complete”, “complete the second task” on a current task page, “tick off save the receipts in pay bills”, or select a parent and say “complete subtask save the receipts”. Similar parent/child names use the stable selection dialogue while retaining the requested completion action. The combined child/parent phrase accepts one `in` separator; for names containing that word, open the parent first and use the separate child command. Echo Show task details expose Complete parent task; checklist detail exposes Complete checklist item. Both lead to the same explicit Complete/Cancel confirmation as voice. No, Back, Cancel and a changed interaction discard the pending action.

Task completion calls `changeTaskStatus` and its existing `transitionTaskStatus`; recurrence, timestamps, notification copying, history/rewards, timed double XP and achievements stay in shared operations. The transition now reports the ID it actually spawned, allowing accurate next-occurrence/date feedback without a second recurrence implementation. Subtasks call `updateTaskSubtask`, preserving parent-start and one-time XP semantics. The final item does not complete its parent; parent completion does not tick off unfinished children. Already-complete stable IDs are no-ops, including concurrent web/Alexa confirmation; timestamps and rewards are not rewritten. Completion refreshes the list/checklist and counts with fresh selection state and screen tokens. Recurrence settings are included in revision snapshots. Sporadic and goal completion are deliberately unavailable through this ordinary-task flow. Reminder synchronisation has not been implemented: no reminder is cancelled/updated or falsely reported as synchronised.

Prompt 04 validation on 30 December 2026: production build and **42/42** test scripts passed locally. The new completion suite exercises actual web routes alongside voice and APL requests, comparing business effects; one-time rewards, recurrence copies/notifications, unticked-child behavior, duplicate names, stable ordinals, cancellation, permission/child/account/session isolation, retries, stale targets and concurrent web completion are covered. Additional cases passed for competing Alexa confirmations, timed rewards, transaction rollback, recurrence changes, markup, session expiry and token revocation. Tests use an isolated database and mocked Amazon APIs; no live tasks or reminders were changed.

Both repository models contain **41 intents**, including Prompt 03's pending intents. **Neither Prompt 03 nor Prompt 04 has been saved/built in Amazon.** The console still showed 31 intents and successful build 8. One UI click worked during this attempt, then editing and supported window-activation recovery both returned `failed to activate captured window`; direct Chrome access returned `The browser access host is unavailable`. No save/build/distribution action was taken. Save/build both locales once access is restored, profile named/ordinal/combined/selected completion phrases plus Prompt 03's append phrases, and visually preview the new scenes. Fictitious preview inputs from the compiled presentation helper are in `outputs/alexa-prompt04/`; these new scenes were not visually verified in Amazon. Remote simulator/device tests additionally await separately authorised backend deployment and verified dedicated-account linking. Version remains 2.1.3; no deployment, certification submission, commit or push occurred.

Prompt 03 validation on 30 December 2026: production build and all **41/41** scripts passed locally. The new isolated append suite covers parent disambiguation, corrections, invalid/maximum titles, escaped speech/APL text, voice/touch confirmation, cancellation, another item on the same parent, request retries/repeated taps, cross-account/session/forged arguments, changed or deleted parents, lost assignment, token revocation/session expiry, closed parents, unchanged parent fields/history, append order after gaps and competing confirmations at 49 items. Amazon APIs were mocked; no live task or reminder was written.

Both repository locale models now contain **34 intents**, including `AddSubtaskIntent`, `AddSelectedSubtaskIntent` and `ChangeSubtaskTitleIntent`. **These Prompt 03 models have not been saved or built in Amazon.** The Windows helper repeatedly returned `failed to activate captured window` after refreshing the main console window. An alternate console exposed inconsistent screenshot/accessibility coordinates; browser inventory also reported `The browser access host is unavailable`. UI edits were stopped without a development save/build or distribution action. Last observed successful console build remains Prompt 02 build 8. Profiling must still check “add a subtask to pay bills”, “subtask save the receipts”, “add another subtask” and correction, including overlap with CaptureTextIntent.

Fictitious title, confirmation and refreshed-checklist preview inputs generated through the compiled presentation helper are in `outputs/alexa-prompt03/`; the new scenes were **not visually previewed in Amazon** because of that blocker. Functional voice/touch behavior passed locally through the SDK. Restore console access, save/build both locales and check profiler/layouts. Authenticated remote simulator/device acceptance additionally awaits separately authorised backend deployment and verified dedicated test-account linking. No deployment, certification submission, version change, commit or push was performed for Prompt 03; the package version remains 2.1.2.

Prompt 03 adds confirmed checklist append to an existing authorised task: “add a subtask to pay bills”, resolve the parent, “subtask save the receipts”, then yes. CaptureTextIntent collects the title independently of new-task creation. The selected parent is retained for corrections, cancellation and “add another subtask”; Echo Show offers Add subtask on details, voice title collection, Add/Change title/Cancel addition controls and a refreshed checklist/capacity after success. No/Cancel addition and Back discard the unsaved item; global Cancel clears the interaction. Replacing a title invalidates the previous confirmation and screen token.

The append uses `appendTaskSubtask` in a transaction with current linked-account, parent revision and access checks. Its 255-character and total fifty-item limit includes completed checklist items. Appending now uses maximum sort position plus one (rather than count), preserving order after deletions for both web and Alexa. The operation does not alter parent fields, recurrence, history, rewards or existing checklist rows. Explicit parent lookup includes completed/archived tasks, as permitted by the web operation, and announces that adding will not reopen them. A parent that changes after selection requires a new selection/confirmation. Request/session claims, per-action confirmation binding and expiring screen allowlists prevent delivery retries or repeated taps from appending twice.

Prompt 02 validation on 30 December 2026: production build and all **40/40** test scripts passed. The added isolated filter suite covers AND combinations, category separation, accessible and duplicate group/type names, empty controls, stable paging, voice/touch parity, forged/stale screens, cross-account isolation, midnight, DST and differing time zones. After refining the empty-list reprompt, the server production build and all three Alexa suites passed again; additional tests also cover changed account time zones, archived types and clearing pending creation. Amazon saved both development locales with **31 intents** and recorded successful combined **build 8**, **English (UK) + 1**, at **12/30/2026 4:13 PM**. US model-only profiling resolved the Today request and group/combined filter expressions to their expected intents and slots. Echo Show 5 authoring preview displayed fictitious filtered results and active-filter summary, with scrolling reaching group/type and Clear filters controls. Preview inputs generated through the compiled presentation helper are in `outputs/alexa-prompt02/`.

The remote simulator still targets the deployed backend. Prompt 02's authenticated remote voice/touch and device tests await a separately authorised deployment and verification of the dedicated linked test account. Local SDK tests use fictitious data and mocked Amazon APIs; no live tasks or reminders were written. No deployment, certification submission, version change, commit or push was performed.

Prompt 02 adds Today, Overdue and All outstanding views, with group, personal-only and actual task-type filters combined with AND. Say “what is due today”, “show tasks for my Household group”, “show my Routine tasks” or “show overdue Routine tasks in Household”. Named filters use exact case/whitespace-normalised names; duplicate names ask for a numbered choice. Say “choose groups” or “choose task types” to browse available options. Changing the view retains group/type restrictions; “clear the filters” resets all restrictions. Filter changes clear pending actions, old ordinal selections and screen tokens, and restart at page one. Echo Show exposes the same view/group/type/personal/clear controls, active-filter summary and selectable results, including when results are empty.

Ordinary outstanding lists now exclude sporadic tasks and long-term goals, matching the website's separate sections. Existing explicit name lookup remains available for those categories; this prompt adds no sporadic completion or goal-browsing commands. Filters never relax creator/explicit-assignee task permissions. Group/type picker visibility follows the existing account/group rules and reveals no private task contents or owner identity. Task-type labels distinguish shared, personal and group types; otherwise identical names require an ordinal.

Today/overdue use the linked user's saved time zone (`push_time_zone`, UTC fallback), stated in the summary. TaskWhack's website treats stored due timestamps as calendar-day deadlines and has no separate precise-time deadline flag: a task due at midnight today is due today, not overdue; any time on a day uses that day. No-date tasks appear only in All. Calendar dates are compared rather than subtracting 24-hour periods, including DST changes. A local-day boundary or account time-zone change invalidates a saved date-filtered selection instead of silently changing its meaning. Stable IDs/order and filters survive paging, repeat and returning from task details. Counts describe the initial snapshot; the first 30 results are selectable and the response explains how to refine larger sets.

Prompt 01 validation on 30 December 2026: production build and all **39/39** test scripts passed, including the new isolated selection suite with mocked Amazon APIs. A final reminder-repeat revision check was added, then the server production build and both Alexa suites passed again. UK and US development models were each saved with **23 intents**. Amazon's successful build history records combined **build 7**, **English (UK) + 1**, at **12/30/2026 10:19 AM**. UK utterance-profiler checks resolved `open pay bills` → `OpenTaskIntent` (`taskName:pay bills`), `the second one` → `SelectOrdinalIntent` (`ordinal:2`), `the household one` → `SelectContextIntent` (`choice:household`) and `open subtask receipt` → `OpenSubtaskIntent` (`subtaskName:receipt`). These are model-only checks, not backend calls.

The APL authoring preview rendered fictitious duplicate-task rows at Echo Show 5 size with numbered personal, Household and Work/type context. Reproducible preview inputs from the compiled presentation helper are in `outputs/alexa-prompt01/`. Functional voice/touch equivalence, forged/stale event rejection and confirmation binding passed locally through the SDK; authenticated remote touch/device validation remains pending a separately authorised backend deployment and verification of the dedicated linked account. No deployment, live task/reminder writes, certification submission, version change, commit or push was performed for Prompt 01.

Prompt 01 selection uses Unicode/case/whitespace normalisation and whole-phrase partial matching, with no edit-distance guesses. A unique exact title opens directly; even a single partial match requires selection. Lists are bounded to 30 candidates and paged three at a time, with identical voice and touch ordering. Context answers must uniquely match a title, personal/group label, actual task type, due-date label or task kind on the current page. Duplicate group names remain ambiguous; use another context or an ordinal. Subtasks are read-only and bound to the selected parent; their original checklist positions provide context.

Selections retain stable IDs, ordering and revision snapshots in server-owned dialogue state. Inbound attributes provide no authority and outgoing session attributes omit those snapshots. Selection, repeat, paging and existing reminder confirmation recheck current access and relevant record changes, including due date, completion, deletion and assignment. A changed record clears the selection rather than silently substituting another task. Reminder disambiguation retains its original purpose and still requires the time/date/time-zone confirmation. Selection adds no new task write commands or scopes.

| Request | Behaviour |
| --- | --- |
| “Alexa, open task whack” | Reads outstanding tasks, due dates, recurrence and outstanding checklist items. |
| “What tasks do I have?” | Lists personal tasks and group tasks the user created or was explicitly assigned; membership alone does not grant access. Completed and archived tasks are excluded. |
| “Next” / “Previous” | Reads the next/previous three task or subtask choices; numbering restarts at one on each page. |
| “Open pay bills” / “List subtasks for pay bills” | Opens a unique normalised exact title, otherwise asks you to choose from accessible candidates. |
| “The second one” / “The household one” | Selects an item on the current page by number or unique context. Ambiguous answers leave the choice open. |
| “Open subtask receipt” | Searches unfinished subtasks within the selected parent; duplicate names use the same selection dialogue. |
| “Create a task” / “Create a task called wash dishes” | Prompts for title, due date, recurrence and subtasks, then asks for confirmation before saving. |
| “Remind me about pay bills” | Prompts for a time on that task's due date, confirms the date/time/time zone and requests reminders permission when needed. |

On Echo Show, outstanding lists have selectable task rows, checklist details and Next/Back controls. Creation and reminder confirmations have explicit confirm/cancel controls, and successful writes refresh the screen. Voice-only devices retain the same operations and confirmations. Say “back” for tasks, “repeat” to hear the last response, or “help” for the current question. New tasks are personal Routine tasks, inherit existing notification defaults and use the app's normal recurrence fields and creation XP. Subtasks are stored in the existing checklist table.

Creation dialogue example:

1. “Create a task.”
2. “Called wash dishes.”
3. “Due tomorrow.” (Or “no” for no due date.)
4. “Yes” when asked whether it repeats.
5. “Repeat every one day.”
6. “Yes” when asked about a subtask.
7. “Subtask rinse plates.” Repeat as needed, up to the existing fifty-item limit.
8. “No” when asked about another subtask.
9. “Yes” to the final summary to save, or “no” to discard.

The carrier phrases “called”, “due”, “repeat every”, “subtask” and “at” are intentional: Alexa phrase slots require surrounding words. Date ranges such as “next week” are rejected in favour of a specific day. Recurrence supports whole intervals of 1–365 days, weeks, months or years. TaskWhack generates the next occurrence on completion/archive using its existing recurrence implementation; creating a recurring task does not create a repeating Alexa alarm.

## Admin configuration

Open **Admin → Superuser → Alexa** after deploying the updated application. Configuration is stored in the `alexa_settings` database table; Alexa environment variables and GitHub secrets are no longer read. New databases and upgrades start with Alexa disabled, an empty skill ID/secret/redirect list, and client ID `taskwhack-alexa`. Existing installations that used environment values must enter those settings in this form once.

| Field | Value |
| --- | --- |
| Alexa skill ID | `amzn1.ask.skill.11c4e39a-6723-49a0-bc19-f0e1dc385c2c` for the existing Task Whack skill, or the ID of your own skill. |
| Account-linking client ID | `taskwhack-alexa`; enter the same ID in Amazon Account Linking. |
| Account-linking client secret | Enter a random secret of 32–512 characters, or use **Generate secret** to create 64 random hexadecimal characters in your browser. Copy the new value to Amazon before saving. |
| Alexa redirect URLs | Paste the exact regional callback URLs Amazon displays for your skill, one per line or separated by commas. |
| Enable Alexa integration | Tick after entering all four values, then select **Save Alexa Settings**. |

Routine settings reads and save responses omit the secret. The eye icon on the right of the password field retrieves the current saved secret through a separate authenticated, admin-only, no-store endpoint. Click again to hide and clear the retrieved value; leaving the panel also hides it. Generated and typed secrets start masked and can be viewed with the same icon. Leaving the field blank preserves the saved secret; viewing it alone does not resubmit it. A successful save clears the field. It is not written to browser storage. Database backups include these settings and must be protected like other credentials. Existing database encryption, JWT, HTTPS and trusted-proxy settings continue to apply.

Settings take effect immediately without restarting the server. Disabling Alexa pauses incoming skill and linking requests. Changing the skill ID or client ID revokes existing TaskWhack Alexa account links; changing redirect URLs invalidates pending linking requests/codes. Replacing just the client secret preserves account links but requires updating the matching value in Amazon. Until enabled and complete, Alexa endpoints return HTTP 503.

The redirect URI list must contain the exact HTTPS callback URLs Amazon displays for **your** skill, including each regional callback needed for your users. Do not enter TaskWhack URLs in this list, use a wildcard, or copy somebody else's vendor ID. The application validates the exact redirect URI again when redeeming the code.

Build and deploy through the existing TaskWhack deployment process, then restart the server:

```powershell
npm ci
npm run build
npm start
```

The database adds seven tables automatically at startup: `alexa_settings`, `alexa_link_requests`, `alexa_oauth_codes`, `alexa_oauth_grants`, `alexa_requests`, `alexa_link_diagnostics` and `alexa_dialogues`. Back up the production database using the existing process before deploying schema changes. Build/deploy and restart once to install the code and migration; later configuration saves require no restart.

## Alexa developer console setup

1. Sign in to [Alexa developer console](https://developer.amazon.com/alexa/console/ask) with the account that will own TaskWhack. Create a custom skill, UK English (and optionally US English), with your own hosting. Use the invocation name **task whack**.
2. Import the draft manifest in `alexa/skill-package/skill.json` through the console JSON editor or ASK tooling. Review the distribution/privacy declarations, add store icons and reviewer credentials, and complete any remaining publishing fields before certification. The supplied package is a development starting point, not a certification guarantee.
3. Set the HTTPS endpoint to `https://www.taskwhack.com/api/alexa/skill`. For this host, select **My development endpoint is a sub-domain of a domain that has a wildcard certificate from a certificate authority** (`sslCertificateType: Wildcard`). Amazon's direct endpoint test confirmed the served certificate contains `*.taskwhack.com` and rejected the ordinary `Trusted` selection. This route must reach Node without a browser challenge, authentication redirect or CDN body transformation. Other TaskWhack routes retain their normal protections. See [Amazon's HTTPS endpoint guidance](https://www.developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html).
4. Import `alexa/skill-package/interactionModels/custom/en-GB.json` in the interaction model JSON editor. Import the matching `en-US.json` for US English. Save and **Build Model**. Local tests validate application behaviour; Amazon's build is still required to validate and train the interaction model.
5. Enable **Alexa Presentation Language** under Interfaces, including rectangular Echo Show viewports. Enable **Reminders** under Permissions. No address, contacts or general notification permission is required.
6. Enable Account Linking using **Authorization Code Grant**. Set authorization URI to `https://www.taskwhack.com/alexa/authorize` and access token URI to `https://www.taskwhack.com/alexa/token`. Use **HTTP Basic** client authentication and the same client ID and secret entered in **Admin → Superuser → Alexa**. Add both scopes, `tasks:read` and `tasks:write`. Disable “Allow users to enable skill without account linking”. Domain: `www.taskwhack.com`. See `alexa/account-linking.example.json` for the equivalent API structure; do not commit a real secret there.
7. Copy Amazon's displayed regional redirect URLs and the skill ID into the corresponding fields in **Admin → Superuser → Alexa**, enable the integration and save. The form also displays the three TaskWhack endpoint URLs for copying to Amazon.
8. Enable development testing. Use the Alexa app signed in to the same developer/test account to enable the skill, sign in with an existing verified TaskWhack account and explicitly approve the connection. Normal TaskWhack CAPTCHA, OTP and email sign-in still apply. Both login and consent must remain on the same `www.taskwhack.com` origin.
9. Test on a real Echo and Echo Show. Amazon simulator limitations mean an API mock or simulator alone cannot verify audible reminder delivery. Request a reminder for a future due task, grant permission, confirm the time zone and check its delivery. Test denied permission, disconnected accounts and shared-device privacy as well.
10. Complete Amazon certification and distribution before promising availability to other users. Keep reviewer credentials out of source control and use a dedicated test account with example tasks.

## Troubleshooting account linking

If login and **Allow connection** succeed but the Alexa app says it cannot link the skill, open **Admin → Superuser → Alexa → Recent linking attempts** and click **Reload saved settings**. The history shows the last forty authorization, consent and token-exchange outcomes from the last twenty-four hours, newest first. Only timestamps and fixed outcome codes are stored; codes, OAuth state, account identifiers, secrets, tokens and request bodies are never recorded. Expired rows are hidden from reads and pruned on the next event.

- **Client secret did not match**: enter the same secret in TaskWhack and Amazon's **Your Secret** field and save both. Generating separate secrets in each system will fail.
- **No complete client credentials**: verify Amazon uses HTTP Basic and the reverse proxy forwards the Authorization header to the token endpoint.
- **Callback URL mismatch**: compare the exact three regional Alexa callback URLs and verify the token request uses the same callback as the original authorization request. Do not replace callbacks with TaskWhack URLs.
- **Authorization code expired / unknown or used**: start a fresh linking attempt from Alexa. Codes expire one minute after consent and are single use.
- **Authorization code issued**, without a subsequent **Token exchange received** event: Amazon's server-to-server request did not reach the configured endpoint. Check the Access Token URI, public TLS access, proxy/CDN rules and server logs.
- **Returned HTTP 200 with tokens**, but Alexa still fails: check response latency (Amazon requires a response within 4.5 seconds), regional/account configuration and Amazon's troubleshooting guidance. A successful local exchange does not establish live Amazon acceptance.

The form-encoded token exchange, HTTP Basic header casing and refresh flow are covered by `scripts/test-alexa-token-exchange.js`. Refer to [Amazon's account-linking troubleshooting guide](https://developer.amazon.com/docs/alexaplus/account-linking/troubleshooting-account-linking).

## Reminder boundaries

Reminders are created only after an explicit spoken request and confirmation. Each reminder covers **one occurrence**. It is scheduled with Amazon's Reminders API during the Alexa session; Amazon delivers it later even if the TaskWhack web app is closed. This implementation does not use Proactive Events: Amazon's predefined schemas do not provide a general task-due notification event.

The skill uses the Echo device's IANA time zone when available, falling back to the user's TaskWhack notification time zone (UTC if unset), and speaks that zone during confirmation. The server's local time zone is not used to interpret the requested time. Invalid dates and nonexistent clock-change times are rejected; ambiguous autumn times use the earlier occurrence.

Task edits, completion, deletion, recurrence and disconnect **do not automatically update or cancel existing Alexa reminders**. Users must manage them in the Alexa app. Automatic background synchronisation would require a separate out-of-session Amazon authorization flow, durable reminder mappings, lifecycle event subscriptions and hooks for task changes. Those are not implemented here; session API tokens are never stored or reused by the scheduler.

## Account and request security

- Amazon's official `ask-sdk-express-adapter` verifies request signatures and timestamps **before** the JSON body parser. Signature or timestamp verification is never disabled. The SDK also validates the configured skill ID.
- Account linking reuses the verified TaskWhack sign-in and supports OTP. Consent uses an explicit bearer token and never treats the asset cookie as API authorization. TaskWhack passwords are not shared with Amazon.
- Opaque access/refresh tokens and authorization codes are stored as SHA-256 hashes. Alexa credentials are separate from the application's JWTs and cannot call general application APIs.
- Codes are single use (one minute). Access tokens last one hour; refresh tokens rotate on use and expire after ninety days without renewal. Account deletion cascades integration records; lock, verification and token-version checks also apply on requests and refresh.
- Account Profile → **Manage Alexa connection**, or `https://www.taskwhack.com/alexa/link`, revokes all TaskWhack Alexa credentials through `DELETE /alexa/connection`. This also removes cached dialogue data. Disable the skill in the Alexa app and remove unwanted reminders there.
- Request IDs and processing markers are retained for twenty-four hours to deduplicate deliveries; response bodies and session attributes are not cached in new request records. A retry receives a neutral processed/uncertain response rather than replaying private data or restoring a consumed confirmation. Existing response records expire under the same cleanup policy.
- Typed dialogue state is stored in `alexa_dialogues`, scoped to the validated linked user and Alexa session. Inbound session attributes never authorise a selection or write. State expires after twenty minutes of inactivity and clears on cancellation/session end, account disconnect and skill/client identity changes. Expired rows are removed on the next authenticated skill request. A session with an interrupted in-flight action stays blocked until expiry; check the app rather than repeating an uncertain action.
- Result lists store stable IDs in their original order. Each page rechecks task availability and current assignment/membership. Each APL document has a fresh presentation token and an explicit allowed-action list. UserEvent arguments must match both the current Alexa presentation context and server-owned state; unknown, malformed, stale and forged actions cannot mutate business data.
- Amazon API requests use an allowlist of the three documented regional endpoints, bounded timeouts and no redirects. Secrets, Amazon API tokens and task contents are not written to application error logs.

APL bindings and UserEvent handling follow the [APL document schema](https://developer.amazon.com/en-US/docs/alexa/alexa-presentation-language/apl-document.html) and [UserEvent interface reference](https://developer.amazon.com/en-US/docs/alexa/alexa-presentation-language/apl-interface.html#userevent-request): the template binds its named datasource, and the event token, visual-context token and server presentation token must agree.

## Prompt 00 foundation and operation audit

The Prompt 00 foundation was implemented locally on 30 December 2026. Subsequent selection, filter and existing-task checklist additions are recorded above. Task/checklist completion is recorded above; start/defer, sporadic commands, notes and goal browsing remain future prompts.

| Operation | Shared implementation / preserved rules |
| --- | --- |
| Task access/read | `task-access.ts`; creator or explicit assignee who is still a group member. Main web, sporadic, goal and Alexa lists use the same membership condition. Membership alone grants no task access. |
| Status | `task-operations.ts:changeTaskStatus` validates access and limits, then calls existing `transitionTaskStatus`; recurrence, history, XP and timers remain in that service. General web edits still use the existing transition service. |
| Subtask list/add/update | `readTaskSubtasks`, `appendTaskSubtask`, `updateTaskSubtask`, now called by the corresponding web routes. Alexa checklist reads use this same service. Add validates 255 characters and the fifty-item limit inside its transaction. Completion retains parent-start and one-time XP behaviour; the final item does not automatically complete its parent. |
| Notes | `readTaskNotes` and `appendTaskNote` retain ordering, author, 5,000-character validation and achievements. Alexa does not expose them yet; reserved typed collection context gives note-specific help/reprompts for Prompt 08. |
| Due changes | `deferTask` preserves numeric/null handling, audit note, original recurrence anchor and response shape. General task edits/fast-forward remain in their existing routes until their feature prompt needs extraction. |
| Sporadic completion | `completeSporadicTask` preserves last-done timestamps, `completed_sporadic` history, reset-to-not-started state and reward behaviour. A later Alexa command must use a confirmed, deduplicated pending action; this foundation does not expose it. |
| Creation / reminders | Existing personal-task draft and one-occurrence reminder dialogues are preserved. Voice and touch confirmations pass through the same handler and shared task save. No internal JWTs, HTTP loopback calls, new config environment variables or background reminder credentials are introduced. |

The extracted synchronous operations own a transaction around access checks and business effects. HTTP routes retain validation errors, status codes and response bodies. The task transition service remains the authority for recurrence/rewards. Alexa request markers and session in-flight claims block delivery retries/concurrent taps; new action IDs bind confirmation to the actual pending action. These guarantees apply to the currently exposed Alexa writes, not to arbitrary future callers of an append/sporadic operation.

`tasks:read` covers disclosed outstanding-task/checklist reading and selection. `tasks:write` covers disclosed confirmed personal-task creation; reminder creation additionally needs Amazon's separate permission. Scopes are a task-management boundary, never a bypass of per-task access. The consent page explicitly describes the implemented capabilities and the later commands it does not yet provide. A future feature must update consent/privacy/help when exposing additional reads or writes; the scope names alone do not enable those commands.

Dates retain the existing policy: Alexa date-only creation is midnight in the explicitly selected device/account IANA zone, with DST gaps rejected and the earlier fall-back time chosen. Existing task due timestamps remain unchanged by this refactor. Friendly today/overdue filtering and explicit date-only distinctions belong to Prompt 02; this foundation continues to display the existing calendar date format.

## Verification

```powershell
npm run build
node scripts/test-alexa.js
node scripts/test-alexa-settings.js
node scripts/test-alexa-admin-ui.js
node scripts/test-public-auth.js
```

The integration tests use isolated databases and a mocked Amazon API. They cover OAuth redirect validation, consent, code expiry and replay, refresh rotation, account and group isolation, subtasks, paged lists, confirmed creation and recurrence fields, duplicate deliveries, reminder permission and scheduling, changed deadlines, time zones/DST, signature rejection, skill-ID checks and revocation. Settings tests cover admin authorization, secret omission/retention/rotation, invalid saves, live endpoint enable/disable, identity changes, persistence across server processes, secret generation, duplicate-save guards and UI failure recovery. `npm test` runs all these scripts through existing test discovery.

## Amazon references

- [Documentation home](https://developer.amazon.com/en-US/docs/alexa/documentation-home.html)
- [Host a Node.js custom skill as a web service](https://developer.amazon.com/en-US/docs/alexa/alexa-skills-kit-sdk-for-nodejs/host-web-service.html)
- [Account linking for custom skills](https://developer.amazon.com/docs/alexaplus/account-linking/account-linking-for-custom-skills)
- [Account linking schema](https://developer.amazon.com/en-US/docs/alexa/smapi/account-linking-schemas.html)
- [Reminders overview](https://developer.amazon.com/en-GB/docs/alexa/smapi/alexa-reminders-overview.html)
- [Reminders REST API](https://developer.amazon.com/en-US/docs/alexa/smapi/alexa-reminders-api-reference.html)
- [Proactive event schemas](https://developer.amazon.com/en-US/docs/alexa/smapi/schemas-for-proactive-events.html)
- [Configure APL support](https://developer.amazon.com/en-GB/docs/alexa/alexa-presentation-language/apl-support-for-your-skill.html)
- [Phrase slot carrier phrases](https://developer.amazon.com/en-US/docs/alexa/interaction-model-design/tips-for-using-built-in-slots-for-your-skill.html)

## Distribution policy links

Use `https://www.taskwhack.com/privacy-policy.html` for Privacy Policy URL and `https://www.taskwhack.com/terms-of-use.html` for Terms of Use URL. Both pages and `/legal.css` are public without sign-in and render the site brand. The privacy notice describes Alexa data exchange, permissions, shared-device exposure, token and dialogue retention, revocation, Amazon-held reminders/history and account deletion. Hosted use is free and non-commercial; the repository licence remains all rights reserved. These pages do not replace operational review of provider retention, backup deletion and international-transfer arrangements.
