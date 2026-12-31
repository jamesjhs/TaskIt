# Prompt 05 — implementation 30 December; console follow-up 31 December 2026

## Behavior

- Confirmed named, current-page ordinal and selected ordinary-task start via shared `changeTaskStatus` / `transitionTaskStatus`. Stable-ID disambiguation retains the requested duration. Nothing is written before confirmation.
- Optional exact 5, 10, 15 or 60 minute TaskWhack limits; numeric and supported spoken amounts, plus one hour. Unsupported/fractional/partial values are rejected without rounding. A single SearchQuery captures the title and optional duration suffix; requests containing an unparseable `for` require selection from a list, then `start this task`.
- Already started tasks retain their persisted start time/limit, including a concurrent web start. Changing a running limit remains a website action. Alexa does not reopen completed/archived tasks or expose sporadic/goal start; the response directs users to TaskWhack.
- Echo Show Start action on eligible details, explicit Start/Cancel confirmation, refreshed status and actual stored limit duration/expired state. Authenticated events use the existing token/action allowlist. No audible Alexa timer, announcement, reminder or Amazon permission is added.
- Six-topic help retains all prior examples and adds three start examples and starting/time-limit aliases to the existing completion topic. Guide yes/no barriers, Resume revalidation and fresh-action invalidation apply. User guide, linking consent and privacy notice describe the same behavior.

## Local validation

- `npm test`: production build (XSS sink scan, CSS build and TypeScript) and **45/45 test scripts passed** after final refinements.
- `scripts/test-alexa-start.js` uses an isolated in-memory database, mock Amazon APIs, the real SDK and a local Express status endpoint. It covers all supported limits; no-limit start; web/voice/touch effects; help → advertised phrase → confirmation → persisted identity/status; no write before confirmation; retry/repeated-tap no-ops; already/concurrently started limits; current-page ordinals; duplicate-name selection preserving duration; invalid limits; cancellation and competing actions; help suspension/resume; changed/deleted targets; timer-only revision changes; inaccessible personal/group tasks; assignment/membership loss; forged/cross-account screens; session expiry; account revocation; closed/special categories; markup escaping; expired persisted limits; and transactional failure without success reporting. No real reminders are sent.
- Existing help, selection, filter, completion, relative-date, account-linking, task-transition and reward regression suites remain passing.
- Both repository locale models contain 48 intents. Tests match the exact three advertised start examples to the correct samples/slots in both files. This is template/handler validation, not Amazon recognition.
- `start-confirmation.json` and `started-detail.json` are fictitious local SDK-produced APL directives. They are preview inputs only. Regenerate with `ALEXA_START_PREVIEWS=1 node scripts/test-alexa-start.js` (set the environment variable using the current shell's syntax).

## Development console — resolved 31 December 2026

The original 30 December attempt stopped after `GetCursorPos failed: Access is denied. (0x80070005)` during a remote-desktop screen-access loss. On the user's retry, Windows input/capture recovered. The initial misleading focus report was checked against screenshots: the JSON editor had the active model selection even though Windows accessibility still reported the address bar.

The existing signed-in developer session and expected Task Whack skill ID/development stage were verified. Both **en-US and en-GB** repository models were entered in the JSON editor; each save produced **Skill Saved Successfully** and **saved without errors**. US navigation showed **48 intents**, and the UK model saved the same three start intents and topic aliases. Amazon's build-status panel explicitly listed **GB and US**. Successful history then recorded **Latest (10)**, **English (UK) + 1**, **12/31/2026 @ 1:41 AM**; the US editor also showed that last successful build time. No manifest, endpoint, permissions, account-linking or distribution changes were made.

Both locales were checked in Amazon's **development text utterance profiler**. All seven phrases per locale selected the intended intent, for **14/14 checks**. Only Selected intent and its slot values were used, not Other considered intents. Exact observations are in `utterance-profile.json`:

| Phrase | Selected intent | Observed slots in both locales |
| --- | --- | --- |
| start pay bills | StartTaskIntent | taskName: pay bills |
| start the first task | StartOrdinalTaskIntent | ordinal: 1 |
| start this task | StartSelectedTaskIntent | none |
| start pay bills for fifteen minutes | StartTaskIntent | taskName: pay bills for 15 minutes |
| help me with starting tasks | HelpTopicIntent | topic: starting tasks |
| help me with starting | HelpTopicIntent | topic: starting |
| help me with time limits | HelpTopicIntent | topic: time limits |

The handler accepts numeric `15` and ordinal `1`; isolated SDK tests cover those normalized values. No model mismatch or rebuild beyond successful build 10 was needed. This proves model-only text recognition, not microphone recognition, a backend mutation or a device test.

## Requested patch and quality checks — 31 December 2026

At the user's explicit request, root and server packages/lockfile and active application/asset/documentation versions were incremented from **2.1.4 to 2.1.5**. Historical changelog/evidence versions remain historical. `npm run build` passed; `npm audit --json` reported zero vulnerabilities. After the version bump, `npm test` rebuilt **taskit/taskit-server 2.1.5** successfully (XSS scan, CSS and TypeScript) and all **45/45 test scripts passed**. A final `npm audit --json` again returned zero vulnerabilities. There were no build or audit errors requiring code or dependency fixes.

## Delivery boundaries

No backend deployment, live task/reminder write, dedicated-account relinking, remote end-to-end voice/touch test, visual APL preview, Echo/Echo Show device acceptance, distribution/certification submission, commit or push occurred. The separately requested patch increment to 2.1.5 was performed. Remote tests of this backend require separately authorised deployment and verification of the dedicated linked test account after the earlier task-count mismatch. Local preview inputs, handler tests and template matches do not establish those delivery outcomes.
