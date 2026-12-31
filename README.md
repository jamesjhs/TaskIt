# TaskIt! – Task Management App

**Version 2.3.1** | Copyright J Rowson 2026 | [jahosi.co.uk](https://jahosi.co.uk)

A task management web application with a Node.js/TypeScript server, web frontend, and installable PWA.

Alexa Echo / Echo Show integration is implemented as an optional HTTPS custom skill.
Configure it in **Admin → Superuser → Alexa**; settings are stored in the database
and take effect immediately without Alexa environment variables or server restarts.
See [Alexa setup and limitations](docs/alexa-integration.md) for account linking,
skill models, confirmed task starts/date changes, repeatable sporadic completion/history, due reminders and the remaining deployment/device acceptance steps.

## Domain branding

One deployment and database serve both brands. `taskwhack.com` and
`www.taskwhack.com` show **TaskWhack!**, with the full marketing homepage.
The existing TaskIt domain keeps **TaskIt!**, with a minimal sign-in homepage. Accounts, tasks, groups and administrator settings are shared.

The TaskWhack public homepage is `public/taskwhack-homepage.html`, served
verbatim on both TaskWhack hosts. Its copy, metadata, structured data, FAQ answers
and links are static HTML; its styles are in `public/taskwhack-homepage.css`.
The small `public/js/taskwhack-homepage.js` script only updates the illustrative
task demo. It never injects or rewrites the homepage. Sign-in and registration
links work without JavaScript and open the shared application at `/app`.

Profiles live in `server/src/branding.ts`. The shared app shell, guides, manifest,
service worker and discovery files use explicit `__BRAND_*__` template values,
rendered by Express. The app shell contains no marketing homepage. Existing
root URLs carrying auth, invitation, referral, task or page parameters continue
to open the app; public visits (including tracking parameters) get the static
homepage. PWA startup uses `/app`. Protected pages and resources require a
network connection; the service worker does not retain application code offline.
The internal `TaskItArcade` API, browser storage keys and repository name remain
stable for compatibility.

Public entry points serve `public/auth.html` and its small authentication-only
script instead of the application shell. Sign-in (including OTP and email links)
exchanges a verified bearer token at `POST /api/auth/asset-session` for a
host-only, HttpOnly, SameSite=Strict cookie (Secure in production). This cookie
only authorizes application documents and assets; API requests still require
bearer authorization. Each asset request rechecks account existence, verification,
lock state and token version. Ordinary accounts receive the shell without the
main administrator interface and implementation; the current database role
controls this, including after demotion. Admin APIs independently enforce roles.
Application CSS, QR code helpers, games and collectible artwork require sign-in.
The shared utility stylesheet remains public for the user guide and privacy page;
those pages load no JavaScript.
New static resources are private unless explicitly added to the public allowlist.
Protected responses use `private, no-store`. Signing out clears the asset cookie,
local session and service-worker caches, then unloads the application.

When deploying this change, restart Express and purge any reverse-proxy/CDN
caches of old HTML, scripts and game assets. Route these requests through Express;
do not expose `public/` or `server/games/public/` through a separate static server.
The new service worker deletes legacy caches when it activates. Previously
retrieved copies cannot be recalled from users or disconnected installations.
Client code remains inspectable by authorized users; secrets and security checks
must remain on the server.


For deployment:

1. Point both TaskWhack hostnames at the existing application and provision HTTPS
   certificates for both. Preserve the incoming `Host` header in the reverse
   proxy; forwarded hostname headers do not select a brand.
2. Keep `BASE_URL` set to the existing TaskIt URL and keep the production proxy
   and security configuration. TaskWhack email/invite links use the exact
   supported hostname used for the request. Both TaskWhack hosts use
   `https://www.taskwhack.com` as their search canonical URL.
3. Add `taskwhack.com` to the existing Turnstile widget's authorised hostnames.
   Its site/secret pair and Admin settings are shared by both brands.
4. Rebuild and restart the server. Serve the frontend through Express so the
   brand templates are rendered; a static-only deployment is insufficient.

Users sign in separately on each domain. PWA installations and notification
permissions also belong to each domain. Push subscriptions remember their own
domain; email reminders use the brand from registration or the last successful
login. Older records without a brand retain TaskIt behavior until refreshed.
The automatic database migration adds nullable `brand_origin` columns to users
and push subscriptions without changing existing accounts or tasks.

Sharing-card artwork comes from `scripts/social-preview.html`. Regenerate the
two checked-in PNGs with `node scripts/generate-social-previews.js` (Chrome or
Edge required; an executable path can be passed as its argument).
Run `npm test` for the full suite, including domain-profile regression tests.

## Features

- User registration with email verification
- Magic-link and password login with two-factor authentication (OTP)
- **Forgot password** — self-service password reset via email link
- **Change password** — users can update their password from the Profile page
- Account lockout protection
- **Streamlined task creation** — tap the `+` floating button to reveal a three-option popup: **New Task**, **Sporadic Task**, or **Long-term Goal**; each opens the creation form pre-configured with only the fields relevant to that task type
- Create and manage tasks with types, notes, and status tracking
- Task statuses: Not Started → Started → Complete
- **Sub-tasks** — break any task into individual checklist steps; tick each off one at a time, with a progress bar on the task card and detail modal; edit existing sub-task names, add and delete sub-tasks when editing a task; completing a sub-task automatically sets the parent task to "Started", and each sub-task completion earns a small configurable XP reward
- Recurring tasks — automatically create the next occurrence when complete
- Task deferral — reschedule due date from the detail panel with an auto-updating relative date helper
- Custom task types per user and per group — create, edit, delete, and re-enable archived types; sorted alphabetically across all dropdowns; system automatically resets active tasks to the Routine type when their custom type is deleted
- Archive and delete tasks
- Group collaboration with invite word pairs and shared secret keys
- Email invites and QR code / shareable invite links for groups
- Invite existing friends by username; accept or refuse seven-day invitations in Alerts, with an XP-sharing choice
- Admin member removal and self-service group leaving, with last-admin protection and shared task ownership transfer
- Assign tasks to group members
- Progress notes on tasks
- In-app alerts for overdue and due-soon tasks
- **Per-task notification preferences** — choose whether to receive email reminders and/or browser popup notifications for each task, with a grid selecting 7-day, 1-day, and on-the-day timing
- **Profile-level push reminder time** — choose a friendly local delivery time for browser push reminders from your Profile page, while keeping task due dates date-only
- Group member access control — Personal (no group) tasks remain visible only to their creator; group tasks are shared only when a group is explicitly selected, and any group member can edit group task fields (title, due date, recurrence, notes, status, defer, archive); only the task creator or a group admin can delete a group task
- **Date-only scheduling** — task due dates are date-only (no time component); all times default to midnight so you never have to think about hours. Native calendar pickers on mobile and desktop for easy date entry
- **Relative date shortcuts** — on task date fields, type a number and choose days/weeks/months to quickly jump to *n* days/weeks/months from today; defer defaults to 1 week and previews the resulting calendar date automatically
- **In-app Back/Forward navigation** — browser and PWA Back closes active popup overlays from top to bottom, then returns to previous TaskIt! pages before leaving the app
- Calendar integration — private ICS feed for any calendar app
- Date locale preference per user
- User reporting and blocking
- User feedback submission with in-app admin replies
- Self-service account deletion (GDPR right to erasure)
- Admin panel: stats dashboard, SMTP configuration, user management with last-seen ordering, locked accounts, user reports, feedback management
- **Turnstile configuration** — Admin → Superuser → Turnstile / CAPTCHA lets administrators edit the site key, replace the secret key, and enable or disable registration CAPTCHA. `.env` keys seed the settings when the database is first created; saved changes apply immediately and persist across restarts. The secret remains hidden; leaving it blank keeps the current key. Each configuration has a **Test Turnstile** button: save changes first, then complete the challenge to verify the saved key pair, hostname and action on the server. Open Superuser on the domain you want to test (test `taskwhack.com` and `www.taskwhack.com` separately). The result explains missing keys, widget errors, rejected secrets, expired tokens and hostname/action mismatches. Testing does not enable CAPTCHA or create an account.
- **Separate backups** — Admin → Superuser → Import / Export provides independent database, collection images, and game folder downloads and restores. Database downloads require a new 12–256 character password and confirmation; restore requires the same password. The portable plaintext SQLite snapshot is compressed and encrypted with AES-256-GCM using a scrypt-derived key, independently of `DB_ENCRYPTION_KEY`. Passwords are not stored. Restores preserve the server's storage encryption and require the same database table/column schema, then sign you out. Image and game backups are unencrypted TaskIt `.taskit.gz` archives of `public/collectables` and `server/games`; each restore replaces only that folder. Keep all three files for full recovery. Uploads and decompressed backups are limited to 192 MB; folder exports allow up to 96 MB of file contents and 20,000 files. Database restores run in a transaction; folder restores validate and stage the files before replacing the folder.
- **Database encryption** — full SQLite file encryption at rest via SQLCipher (set `DB_ENCRYPTION_KEY` env var)
- **Gamification Engine** — XP enabled by default with a Profile opt-out, overall level progression, XP breakdown by skill, dynamic titles, personal achievements, streak tracking, and freeze mechanic (see below)
- **Admin-tunable collectible drop sensitivity** — admins can adjust how often XP gains roll for collectible loot drops; default sensitivity is `2.0`, doubling the previous acquisition rate while preserving the 75% maximum drop chance cap
- **Game development** — game modules, wrapper, styles, assets, and creator guide live in `server/games`. Add the game entry script and its runtime dependencies, then select it in Admin; no manifest or companion registration file is required; start with [the game development guide](server/games/public/arcade-game-guide.html). Deploy `server/games` alongside `server/dist` and `public`.
- **Admin-managed Arcade games** — arcade games are registered through Admin > Gamify > Arcade Games, loaded dynamically from compatible JavaScript modules, and documented for contributors in `/arcade-game-guide.html`
- **Shared arcade high scores** — all seven games use the same anonymous top-20 table; new game modules receive opening/results screens by default, with finer timing, accuracy, and difficulty scoring across the catalogue.
- **Friends & Leaderboards** — connect with other users via invite link, QR code, or username + friend key; compete on XP leaderboards per group and across friends
- **Persistent login** — web and PWA sessions stay signed in by default for up to 30 days using browser storage
- **Sporadic Tasks** — maintenance tasks with no fixed schedule that reappear after completion and show how long ago they were last done in friendly format with dd/mm/yyyy date (e.g. Haircut, Car service). Fully editable like regular tasks: change title, type, group, delete, or archive. Appears below the main task list, directly above Long-term Goals, collapsed by default
- **Long-term Goals** — aspirational goals that live in a dedicated collapsible section at the bottom of the task list, outside the active task queue. Support groups, XP multipliers, and notes. Convert any goal to a deadline task with a single tap
- **Search-ready marketing site** — landing page includes structured FAQ content, comparison copy, richer Open Graph / Twitter metadata, plus `robots.txt`, `sitemap.xml`, and `llms.txt` discovery assets

## Gamification Engine

TaskIt! includes optional gamification that starts enabled and rewards consistent productivity. A one-time note with the first reward explains how to disable it from Profile. Turning it off preserves progress and stops new XP and drops.

### XP & Overall Level

Every time you complete a task, you earn **50 XP** in the skill matching the task type (e.g. completing a *Household* task earns Household XP). **Your overall Level is derived from the sum of all XP you have ever earned**, regardless of which skill it came from. This means every task you complete — in any category — contributes to your single unified level.

Task completion XP requires gamification to be enabled. Non-recurring tasks completed less than 20 seconds after creation earn no completion XP or loot; recurring tasks bypass this age check. A regular task can earn completion XP only once. Sporadic tasks use a separate completion endpoint and can earn XP on each completion.

Collectibles are random rewards, with no guaranteed drop after five tasks. At the default sensitivity of `2.0`, an ordinary 50-XP completion has a 50% drop chance, so five eligible completions still have a 3.125% chance of no drop. An active, unowned catalogue item must be available. A drop must be claimed with **Keep** to enter inventory; only one reward can be pending at a time, and pending rewards expire after ten minutes or a server restart.

Run `npm run test:task-rewards` to simulate five completions per scenario through the completion and inventory APIs using an isolated in-memory database. It covers fresh and eligible tasks, recurring and sporadic tasks, goals, timed tasks, group assignees, disabled gamification, random misses, an unavailable catalogue, and every default task category. Successful-drop scenarios force winning rolls to verify acquisition; their drop counts do not represent normal random odds. Run `npm run test:collectibles` for selection, pending reward recovery, claim retry, and browser race regression checks.

The level formula uses a triangular progression curve:

| Level | Cumulative XP required |
|-------|------------------------|
| 1     | 0 XP                   |
| 2     | 100 XP                 |
| 3     | 300 XP                 |
| 4     | 600 XP                 |
| 5     | 1,000 XP               |
| n     | 50 × n × (n−1) XP      |

A **level progress bar** on both the Tasks page strip and the Progress page shows how far through the current level you are and how much XP remains to the next level.

### XP Breakdown by Skill

The **⭐ XP Breakdown** section on the Progress page shows a **pie/donut chart** with each skill's share of your total XP, alongside a legend showing the exact XP earned per skill and its percentage of your total. This gives a clear picture of where your effort goes without replacing your unified level.

### Dynamic Titles

Your overall level, combined with the skill in which you have earned the most XP, earns you a title that appears on your profile:

| Overall Level | Title prefix  | Example               |
|---------------|---------------|-----------------------|
| 10+           | Guru of       | Guru of Household     |
| 7–9           | Master        | Master of Routine     |
| 5–6           | Expert        | Expert at Hobby       |
| 3–4           | Skilled       | Skilled in Finance    |
| 1–2           | Apprentice    | Apprentice of Urgent  |

### Achievements

| Key              | Name                 | How to earn                                    |
|------------------|----------------------|------------------------------------------------|
| `first_task`     | First Steps          | Complete your first task                       |
| `task_10`        | Getting Started      | Complete 10 tasks                              |
| `task_50`        | On a Roll            | Complete 50 tasks                              |
| `task_100`       | Centurion            | Complete 100 tasks                             |
| `task_500`       | Task Master          | Complete 500 tasks                             |
| `detail_oriented`| Detail Oriented      | Add 50 progress notes                          |
| `early_bird`     | Early Bird           | Complete 10 tasks before their due date        |
| `type_explorer`  | Type Explorer        | Complete tasks across 5 different task types   |
| `skill_level_5`  | Specialist           | Reach overall level 5                          |
| `skill_level_10` | Master of the Craft  | Reach overall level 10                         |
| `streak_3`       | Hat Trick            | Keep a recurring task streak of 3              |
| `streak_7`       | Lucky Streak         | Keep a recurring task streak of 7              |
| `streak_30`      | Unstoppable          | Keep a recurring task streak of 30             |

### Streaks & Freeze Credits

Recurring tasks track a **streak** — how many consecutive times you have completed them on or before the due date. Streaks survive as a running count on each task series.

- **Streak current** — consecutive on-time completions so far
- **Streak longest** — all-time best for that task series
- **Freeze Credits** — earned by completing any task (1 credit per completion), spendable to protect a streak from a single missed deadline (`POST /api/gamification/streaks/:taskId/freeze`)

When a frozen task is missed, the freeze absorbs the miss and the streak is preserved. The hourly scheduler resets unfrozen overdue streaks and clears consumed freezes.

## Stack

| Layer    | Technology                                               |
|----------|----------------------------------------------------------|
| Server   | Node.js, TypeScript, Express                             |
| Database | SQLite via `better-sqlite3-multiple-ciphers` (SQLCipher) |
| Auth     | JWT + bcryptjs + SQLCipher encryption at rest            |
| Frontend | Vanilla JS, Tailwind CSS (build-time), `qrcode-generator` (client-side QR) |

## Security Checks

Run `npm run security:xss-sinks` before changing frontend rendering code. The scan compares current HTML-rendering sinks, inline event handlers, and dynamic script loaders against `scripts/xss-sink-baseline.json`; new entries fail the check until they are reviewed. Prefer `textContent`, attributes set through DOM APIs, and explicit event listeners for new UI code. Use `npm run security:xss-sinks:update` only after deliberately reviewing an unavoidable sink.

## Changelog

### v2.3.1

- Adversarial user conversations exposed and fixed abandoned confirmations, reminder-time correction failures, stale replacement-reminder confirmations, and goal-checklist Help errors. New-task reviews accept corrected name/date/repeat rules; choosing no deadline/no recurrence clears older values.
- Fixed reminder races so older reads/failures cannot overwrite newer cancellation/date requests, and creates cannot claim success after disconnection or task changes. Known stale creates retain their provider ID and queue cancellation or report manual cleanup.
- Added 38 UK/US conversation scenarios and four provider interleaving tests. All eight correction-phrase text-profiler checks passed against the unchanged 80-intent development build 13. See [verification and remaining live gates](outputs/alexa-oppositional/validation.md).
- Production build and 51/51 regression scripts passed at 2.3.1; audit reported zero vulnerabilities and latest ten remote Actions runs remained green. Current local changes have not run remotely.
- Local version is 2.3.1; the read-only live health check still reported 2.1.7. No deployment, live reminder write, commit or push occurred.

### v2.2.1

- Added dedicated read-only Alexa long-term goal browsing, paged descriptions, and explicit checklist/note reads using the website's visibility/order.
- Added opt-in tracked reminder reconciliation for supported background updates/cancellation, protected reciprocal Amazon authorization, durable jobs, manual-change/deletion handling, retry/timeout safeguards and Profile inspection/disable controls. Future occurrences require an explicit Alexa interaction because Amazon prohibits out-of-session creation.
- Production build and 49 regression scripts passed; audit found zero vulnerabilities. Both 80-intent development models built successfully (Amazon build 13), with 26/26 new GB/US text-profiler checks passing. Latest ten remote Actions runs were green; these local changes have not run remotely.
- Preserved **Jahosi taskwhack**. Deployment and Amazon reciprocal authorization/event configuration remain separate delivery gates. See [validation and setup](outputs/alexa-prompts09-10/validation.md).

### v2.1.8

- Added explicit Alexa/Echo Show task-note reading with author/date context, bounded long-note paging and confirmed append using the shared notes operation. The full draft is previewed before saving; voice additions allow 300 characters and website additions retain the 5,000-character limit.
- Added Notes/Add note controls, correction and navigation, access/stale-state/retry safeguards, actionable help and privacy guidance. Preserved the **Jahosi taskwhack** invocation.
- Sporadic Tasks now starts expanded and still supports collapse/reopen.
- Both 71-intent English development models saved and built successfully (Amazon build 12); all 22 new command/help profiler checks passed. Production build and 48 regression scripts passed; audit found zero vulnerabilities. The latest ten remote GitHub Actions runs were green. Delivery limits and evidence: [Prompt 08 validation](outputs/alexa-prompt08/validation.md).

### v2.1.7

- Added confirmed Alexa/Echo Show due-date moves, explicit removal and relative deferrals with a choice of baseline; preserves local due time, recurrence and shared audit behavior. Existing Alexa reminders remain unchanged.
- Added separate sporadic browsing, last-done information, paged recent history and confirmed repeatable completion using the website's history/reward operation, with retry, stale-state and access safeguards.
- Preserved the user's new **Jahosi taskwhack** invocation in both English models and current guidance. Both 64-intent development models saved and built successfully (combined Amazon build 11); all 36 new text-profiler checks passed across GB/US English.
- Production build and 47 regression scripts passed. The ten latest GitHub Actions runs were successful; local workflow analysis/checks were also run. Backend deployment, authenticated remote/device acceptance and certification remain separate; no commit, push or deployment was performed.

### v2.1.5

- Added confirmed Alexa/Echo Show task starts with optional 5, 10, 15 or 60 minute TaskWhack limits; repeated starts preserve the existing start time and limit. This does not create an audible Alexa timer.
- Saved both 48-intent English development models and verified successful combined Amazon build 10; all fourteen new start/help text-profiler checks passed across GB and US English. Backend deployment and real-device acceptance remain separate.
- Production build and 45/45 test scripts passed; dependency audit found zero vulnerabilities. Updated active package, application, asset and documentation versions.

### v2.1.4

- Added confirmed Alexa task and checklist completion using shared reward, status and recurrence operations, with Echo Show controls and stale/retry safeguards.
- Added completion tests comparing web, voice and touch behavior, including concurrent completion and transaction rollback.
- Production build passed. Cumulative Prompt 03/04 Amazon model save/build and backend deployment remain outstanding.

### v2.1.3

- Added confirmed Alexa checklist additions to existing permitted tasks, with title correction, cancellation, repeat additions and Echo Show controls.
- Preserved parent fields and closed status, enforced checklist limits, and fixed append ordering after deletions through the shared web/Alexa operation.
- Production build passed. Amazon development-model save/build and backend deployment remain outstanding for Prompt 03.

### v2.1.2

- Added safe Alexa task/subtask disambiguation and combined Today, Overdue, group/personal and task-type filters, with matching Echo Show controls and stale-selection checks.
- Shared task operations and account-scoped dialogue state preserve permissions across voice and touch. Backend deployment remains required for the new Alexa functionality.
- Production build and dependency audit passed; the audit reported no vulnerabilities.

### v2.1.1

- Added the optional Alexa integration for TaskWhack account linking, outstanding tasks and subtasks, prompted task creation and recurrence, Echo Show displays, and explicitly requested due reminders.
- Added Alexa skill assets, setup documentation and integration tests. Production deployment and remaining Alexa configuration are required before device use.

### v2.0.1

- Added domain-specific TaskWhack! and TaskIt! branding while sharing accounts, tasks and administrator settings.
- Added the static TaskWhack! public homepage with the agreed content and styling, separate app entry, and preserved invitation, referral and PWA access.
- Disabled browser HTTPS asset upgrades outside production for local HTTP testing.

### v1.28.2

- Unified anonymous high-score tables across all seven arcade games. New games receive opening and results screens automatically; ending a round or leaving play shows scores, with replay and duplicate-submission protection.
- Whac-A-Bug becomes harder every 15 seconds through faster spawns, shorter reaction windows, more hazards, and rarer golden bugs with smaller time bonuses. Fixed repeated clicks earning points from the same bug.
- Added finer scoring across the arcade, including reaction/completion time, accuracy, difficulty, and partial progress. New scores generally use a larger point scale; existing records are retained.
- Hangman's drawing, non-wrapping letter slots, and QWERTY keyboard are centred in a vertical layout. Job Search uses a 10×10 grid with larger findable words listed below it.
- Expanded Hangman to 303 words and Job Search to 301 words, all 4–10 letters long. Selection follows a bell curve centred on seven letters, with about 86% of choices in the 6–8-letter range; Job Search generates six unique, findable targets.
- Updated contributor/user/technical documentation and added regression coverage for shared scoreboards, scoring granularity, word-length distribution, and grid solvability.

### v1.28.1

- Profile settings use closed drawers, with account actions grouped above Sign Out.
- Share TaskIt! with friends using a permanent personal three-word referral link. Verified signups unlock achievements at 1, 5 and 10 referrals.

### v1.27.2

- **Floating filters** — Filters now sits at the top-right, immediately left of the circular **?** guide link, and opens a floating popup below the button without shifting the page. Click outside, press Escape, or click Filters again to dismiss it while retaining selections. An **×** inside the active Filters control resets all filters.
- **Task drawer layout** — Significantly Overdue starts expanded. Sporadic Tasks now sits directly above Long-term Goals, below the main task list, with 24px of space above it. Closed task drawers are 5px shorter with vertically centred contents.
- **Friend removal** — each friend has a **[Remove]** link beside their leaderboard name. A friendly confirmation popup offers **Remove** and **Cancel**, focuses Cancel initially, prevents duplicate requests, and allows retry after failures. Group leaderboards do not show friendship-removal controls.
- Updated package and lockfile versions, browser/PWA cache keys, user guides, upgrade instructions and technical documentation. Added friend-removal regression checks; all 23 test scripts pass.

### v1.27.1

- Group admins can invite existing friends by username from **Manage / Invite**. Invitations appear in the recipient's **Alerts**, with **Accept**, **Refuse**, and an XP-sharing choice; membership starts only after acceptance.
- Invitations expire after seven days, remain accessible beyond the 50-message Alerts limit, and prevent duplicate pending requests. Blocks, ended friendships, and loss of inviter admin status cancel pending requests.
- Admins can **Remove** members, and members can **Leave Group**. The last admin must promote a replacement or delete the group. Departing users lose assignments and access to group tasks; their authored group tasks and group ownership transfer to a remaining admin.
- Revoked multi-use invite links are rejected, and deleting populated groups cleans up dependent task records and invitations transactionally.
- Added regression coverage for invitation actions, permissions, expiry, cancellation, retries, rollback, safe rendering, membership changes and access revocation.
- Updated package versions, browser/PWA asset cache keys, user guides, API/database documentation and upgrade instructions. Rebuild and restart the backend when updating; replacing frontend files alone leaves the new routes unavailable.

### v1.26.5

- Progress now lists all enabled games in the Games section, with game names and descriptions on separate lines.
- Locked games use the same dimmed icons and text as locked achievements, remain disabled, and show how many achievements are needed to unlock them.

### v1.26.3

- Hardened the welcome wizard completion and first-task handoff with data-loading retries, completion-response validation, and account-change checks.
- Expanded regression checks to exercise the actual first-task form with gamification enabled and disabled.

### v1.26.2

- Unified transactional task completion and recurrence, with retry protection, preserved successor settings, and one-time subtask rewards.
- Added subtask creation directly in the task preview and cleaned up background jobs on logout.
- Fixed misleading 2FA success handling, invalid session responses, duplicate verification requests, and cancelled sign-ins.
- Replaced hardcoded analysis claims with measured results and added regression coverage.

### v1.26.1

- A first-login welcome guide introduces tasks, optional gamification and arcade handles, groups, two-factor authentication, and app installation before opening the first-task form.
- The guide is remembered per account from its first display, with coordinated startup prompts and navigation that follows the user's gamification choice.
- Login and registration screens include a back button to the main splash page.

### v1.25.2

- Friendly due-date countdowns, compact task-list controls, and Routine as the default task type.
- Dismissible gamification prompts, persistent reward dismissal, and top-right close buttons on dialogs.
- Optional reminder defaults saved from the new-task form, plus updated user-guide content and spacing.

### v1.25.1

- **Web/PWA focus** — removed the native Android project and Android build tooling; the app runs in the browser and can be installed as a PWA.
- **Password login by default** — magic links remain available; users can disable or re-enable email two-factor authentication from Profile by confirming their current password.
- **Gamification starts enabled** — the first XP gain or collectible drop shows a one-time note explaining the Profile opt-out. Disabling gamification stops new XP and drops while preserving progress.
- **Task card status menu** — status badges sit at the top-right and offer Not started, Started, and Complete. Open menus remain above neighbouring cards, including on narrow screens.
- **Completion and copying** — a separate Complete task? popup offers Complete task, Copy to new task, and Cancel. Copy completes the original through the normal reward and recurrence routine, then opens a fresh draft with its name and unchecked subtasks.
- **Tasks page improvements** — compact drawers, matching + add buttons for sporadic tasks and goals, a Create task empty state, and a Clear filters link that resets filters and closes the panel.
- **Collection ownership fixes** — kept items activate immediately; stale or failed inventory reads no longer make owned items appear locked.
- **Dependency maintenance** — audited and patched runtime dependencies, retained encrypted SQLite via `better-sqlite3-multiple-ciphers`, and aligned package requirements and CI with Node.js 26.
- **Guides and release metadata** — updated the user guides, technical reference, package and lockfile versions, and public asset cache keys to 1.25.1.

### v1.24.3

- **Task completion rewards** — reduced the minimum age for non-recurring tasks to earn completion XP and loot from 60 seconds to 20 seconds.
- **Reward simulations** — added API regression coverage for task categories, reward eligibility, and collectible acquisition.

### v1.24.2

- **Collectible reward fixes** — pending rewards are recovered after actions and page reloads, owned collectibles are excluded from drops, and failed claims remain retryable.
- **Version bump** — package metadata, lockfiles, browser asset versions, and current documentation updated to 1.24.2.

### v1.24.1

- **Version bump** — package metadata, lockfile, browser asset versions, and current documentation updated to 1.24.1.

### v1.23.1

- **Second Look arcade game** — added `/js/game-secondlook.js`, a compact one-row observation game where players spot changed task details across three quick rounds; its Arcade Token hook now buys a hint instead of extra time.
- **Admin collapsibles default closed** — expandable sections in the Admin Users and Gamify tabs now load collapsed by default.
- **Arcade script loading hardening** — the arcade wrapper now loads the configured game JavaScript file fresh by `scriptPath`, requires the module registered by that file, and no longer uses a TaskIt-side loaded-script cache or `gameId` fallback.
- **Arcade cache cleanup** — removed hard-coded arcade game script precaching from the service worker so arcade games are sourced from their own selected `.js` files.
- **Dependency audit cleanup** — added npm overrides for patched transitive packages so `npm audit` reports zero vulnerabilities without downgrading Tailwind.
- **Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.23.1.

### v1.22.5

- **Dependency maintenance** — updated npm dependencies to their current published versions, including the Express, Nodemailer, Tailwind, TypeScript, and SQLite support packages.
- **Security maintenance** — refreshed the lockfile so `npm audit` reports zero vulnerabilities.
- **Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.22.5.

### v1.22.4

- **🧭 Labyrinth touch/rendering fix** — hardened the arcade shell and Labyrinth iframe against two-finger browser scrolling by using capture-phase, non-passive guards that intercept multi-touch/native gesture events while allowing normal single-finger taps to reach buttons and menus. The broad `touch-action: none` rules were removed from the iframe/page surfaces after mobile WebViews treated them as too restrictive for iframe-internal taps. Labyrinth iframe URLs now include the app version so installed PWAs do not keep stale cached game pages, and startup now requires the self-hosted Three/WebGL renderer instead of silently defaulting to the CPU ray renderer.
- **🔄 PWA arcade cache release fix** — `window.APP_VERSION` is now initialized in the browser shell and refreshed from `/api/version`, so arcade script and Labyrinth iframe URLs use release-specific cache keys instead of falling back to stable `dev` keys. The service worker now precaches versioned frontend assets and serves versioned assets plus standalone pages network-first with cache fallback, reducing the chance that an installed PWA keeps a stale touch-locked game wrapper.
- **🧹 HTML cache revalidation** — all served `.html` files now use `Cache-Control: no-cache`, not just the SPA shell. This keeps standalone iframe pages such as `/labyrinth/labyrinth.html` from remaining stale behind browser, PWA, or CDN caches after a UI interaction fix.
- **🗺️ Labyrinth arcade port** — ported the Jahosi Labyrinth/Life Runner game into TaskIt as the enabled `maze` arcade slot. The game keeps its single-page structure inside an isolated same-origin iframe, uses TaskIt's anonymous high-score API for posted scores, and lets players spend an Arcade Token for an extra in-level hint.
- **🧱 Self-hosted Labyrinth renderer** — vendored the compatible Three.js r128 browser build under `/labyrinth/assets/vendor/three.min.js` and loads it from TaskIt at Labyrinth launch. CDN fallbacks remain disabled so CSP can stay `script-src 'self'` for game code, and the service worker precaches the Labyrinth page, wrapper, and renderer for PWA reliability.
- **📱 Back and gesture hardening** — blocked multi-touch/pinch gestures across the app shell and Labyrinth iframe so two-thumb game controls are not mistaken for browser zoom/navigation gestures. Arcade opens now create a browser-history state, Back returns active Labyrinth runs to their menu/summary before closing the arcade, and Back from the arcade returns to the previous TaskIt page state.
- **🏆 Anonymous arcade high-score foundation** — gamified users can choose and change a separate arcade pseudonym from the Progress/Gamify section or the first-run prompt; names are limited to 10 characters and rejected when they look like vulgarities, email addresses, phone numbers, or links. The server now stores anonymous high-score rows per game without exposing account usernames/emails, and future game modules can submit via `window.TaskItArcade.submitScore(...)`, `arcade:score`, or an exit-time `getHighScore()` method.
- **🔒 Personal task sharing hardening** — reassessed the group visibility boundary after reports that group members could see tasks believed to be Personal. The server now has an explicit Personal-only task filter (`groupId=__personal__`), ignores and prunes stale assignee metadata for non-group tasks, normalizes incoming `groupId` values before writes, and prevents recurring personal tasks from cloning legacy assignee rows into generated follow-up tasks. Non-creators no longer get task visibility from shared group membership alone; group tasks are visible to another member only when that member is explicitly assigned. The UI now exposes a Personal filter and labels each task card as Personal or shared with its group name, making accidental sharing easier to spot.
- **🔢 Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.22.4.

### v1.21.11

- **🔒 XSS sink guardrail** — added an automated scanner and reviewed baseline for frontend HTML-rendering sinks, inline event handlers, and dynamic script loaders; root builds now fail if new unreviewed sink signatures are introduced.
- **🔢 Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.21.11.

### v1.21.10

- **🔒 CSP hardening** — removed `'unsafe-eval'` from the Helmet `script-src` directive after confirming the app code does not use `eval(...)` or `new Function(...)`; inline scripts and handlers remain allowed temporarily while the SPA is migrated away from inline event attributes.
- **🔒 Production configuration guardrails** — production startup now validates HTTPS `BASE_URL`, explicit `TRUST_PROXY`, database encryption, and paired SMTP/VAPID/Turnstile settings before Express starts.
- **⬆️ Dependency vulnerability fixes** — updated Nodemailer, PostCSS, esbuild, and body-parser paths; `npm audit` now reports zero vulnerabilities.
- **🔢 Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.21.10.

### v1.21.9

- **🔒 Personal task visibility fix** — tasks created with **Personal (no group)** now remain visible only to their creator, even when the creator belongs to groups or stale assignee data exists; group sharing applies only when a group is explicitly selected.
- **🐛 Defer date UX fix** — opening Defer now defaults to **in 1 week from now**, previews the resolved calendar date below the relative controls, and updates automatically when the period changes.
- **🔢 Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.21.9.

### v1.21.8

- **🐛 In-app Back button fix** — web/PWA navigation now records TaskIt! pages and popup overlays in browser history so Back/Forward closes the topmost popup first, then restores the previous app page instead of closing the app or leaving the site.
- **🔢 Version bump** — package metadata, lockfiles, public cache keys, pages, and documentation updated to 1.21.8.

### v1.21.7

- **🗑 Task-card delete button** — web/PWA task cards now show a top-right bin button across regular, far-future, overdue, sporadic, and long-term goal cards, with a friendly confirmation before deletion.
- **🔢 Version bump** — package metadata, lockfiles, manifest cache keys, and documentation updated to 1.21.7.

### v1.21.6

- **🐛 Uniform task-card spacing** — Sporadic Tasks, Long-term Goals, and significantly overdue task sections now reopen as column layouts, preserving the same 12px card separation used by the far-future task section.
- **🔢 Version bump** — package metadata, lockfiles, manifest cache keys, and documentation updated to 1.21.6.

### v1.21.5

- **🐛 Signal Sprint audio timing fix** — Morse tones now use the Web Audio render clock so short tones do not soften when UI timers lag.
- **🎛 Signal Sprint controls** — removed the Mute button and kept Hint as the third active control.
- **🔢 Version bump** — package metadata, pages, manifest cache keys, and documentation updated to 1.21.5.

### v1.21.4

- **🎮 Dynamic Arcade game catalogue** — Arcade games are now stored in an admin-managed `arcade_games` catalogue instead of hard-coded arrays and script tags.
- **🧩 Game module wrapper contract** — game files now register with `window.TaskItArcade.register({ gameId, mount, unmount, addTime })`, allowing compatible JavaScript files to be enabled from Admin.
- **📘 Arcade creator guide** — added `/arcade-game-guide.html`, linked from Admin > Gamify > Arcade Games, with implementation, testing, design, and AI-agent guidance.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.21.4.

### v1.20.3

- **🐛 Login rate-limit fix** — password login now has its own limiter so other auth endpoints cannot force all login attempts into HTTP 429.
- **🎨 Login logo refresh** — the auth page now uses the current RK logo artwork instead of the old inline checklist icon.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.20.3.

### v1.20.2

- **🐛 XP multiplier edit fix** — editing an existing task into a gamification-enhanced group now validates against the target group instead of the task's previous group.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.20.2.

### v1.20.1

- **🐛 PWA install reminder** — logged-in browser users are prompted to install TaskIt! and see an Alerts reminder, while installed PWA sessions are left alone.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.20.1.

### v1.20.0

- **🎨 PWA icon refresh** — install icons now use the RK logo, Android notification badges use the Android badge source, and versioned icon URLs force installed PWAs to refresh stored artwork on upgrade.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.20.0.

### v1.19.9

- **🐛 Admin user search fix** — User Management now includes email data in admin user responses and guards the search filter so the All tab no longer crashes when searching users.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.19.9.

### v1.19.8

- **🐛 Sporadic task conversion fix** — editing a sporadic task can now correctly convert it back to a regular task, recurring task, or long-term goal without leaving the original card behind.
- **🔢 Version bump** — package metadata, pages, and documentation updated to 1.19.8.

### v1.19.3

- **🐛 Push notification controls** — Profile now includes a background push on/off toggle. Turning it off disables server sends for the user and removes stored push subscriptions.
- **📱 Mobile push delivery hardening** — reminder push payloads now use absolute icon/badge URLs plus explicit TTL/urgency options, and the app no longer prompts for notification permission automatically after login.
- **🔢 Version bump** — package metadata and documentation updated to 1.19.3.

### v1.19.1

- **🐛 Push status banner fix** — the Profile page now re-checks service worker registration more reliably, so the “Push notification service is still starting up” message clears once background push is actually ready.
- **🕘 Local-time push scheduling** — users can now choose a preferred local time for browser push reminders in **Profile → Notification Preferences**. The scheduler respects that saved time for 7-day, 1-day, and on-the-day push reminders.
- **🔢 Version bump** — server package metadata and documentation updated to 1.19.1.

### v1.19.0

- **⏱ Task sprint timer with double XP** — clicking the "Started" button on a task card now shows a popup asking "Set a time limit?" with [Yes] / [No] options. Choosing **No** marks the task as Started with a solid light-green card background. Choosing **Yes** presents time limits of 5, 10, 15, or 60 minutes; the card then shows a pulsing light-green background and a live countdown in the top-right corner. Completing the task within the time limit awards **double XP**. The timer widget stops pulsing once the countdown expires to make it clear the bonus window has closed.
- **🛡 Timer robustness fixes** — added a Cancel button to the time-limit popup so it can be dismissed without starting the task; added an in-flight guard preventing double-submission on rapid clicks; and guarded against accidentally resetting an already-active timer.
- **🔢 Version bump** — server package metadata and documentation updated to 1.19.0.

### v1.18.0

- **🔒 Auth link hardening** — outbound login, reset, and invite links now require a configured `BASE_URL` in production to prevent Host header injection. Loopback URLs are still allowed in local development.
- **🧾 JWT invalidation on password change** — JWTs now carry a per-user token version so password resets/changes immediately revoke older tokens.
- **🔢 Version bump** — server package metadata and documentation updated to 1.18.0.

### v1.16.3

- **🤖 QC trigger gate** — the Copilot session completion protocol in `.github/copilot-instructions.md` now runs only when the user explicitly types the exact phrase `trigger QC actions`.
- **🔢 Version bump** — server package metadata, README, and technical reference updated to 1.16.3.

### v1.16.0

- **⭐ Unified XP level system** — a user's Level is now determined solely by their total accumulated XP across all skills, rather than by individual per-skill levels. Every completed task — regardless of type — contributes to the same single level counter. The level progress bar on the Tasks page strip and the Progress page banner both reflect this unified level.
- **📊 XP Breakdown chart** — the Skills section on the Progress page now shows an interactive SVG donut chart illustrating the proportional breakdown of XP by skill source, alongside a legend with exact XP amounts and percentages. Per-skill progress bars and individual skill level badges have been removed.
- **🏅 Level-based achievements** — the *Specialist* (`skill_level_5`) and *Master of the Craft* (`skill_level_10`) achievements now unlock at overall Level 5 and Level 10 respectively, consistent with the unified level system.
- **🎮 Arcade token level-ups** — the 3-token arcade bonus awarded on each level-up is now triggered by crossing an overall level threshold (total XP), rather than a per-skill threshold.
- **👑 Title based on overall level** — the dynamic profile title now reflects the user's overall level alongside their highest-XP skill name (e.g. "Expert Household").
- **🔢 Version bump** — server, README, user guide, how-to, and technical reference updated to 1.16.0.

### v1.15.0 and earlier

See previous changelog entries below.

### v1.12.1

- **🧹 Main task list filtering** — the main task list now excludes all tasks without set due dates (sporadic and maintenance tasks, unscheduled items). Only completed tasks and pending tasks with explicit due dates appear in the main active list. Tasks without due dates remain visible in their dedicated dropdown sections (Sporadic Tasks, Long-term Goals). Updated frontend filtering logic to enforce date requirements.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.12.1.

### v1.12.0

- **🐛 Collectible items table layout fix** — the Edit button in the admin Collectible Items table was unexpectedly wide for rows that had a custom icon. The per-row `display:grid` with a variable column count (`28px 1fr auto auto` vs `1fr auto auto`) caused CSS Grid's `auto` track sizing to produce inconsistent button widths. Replaced with `display:flex` so the name column grows (`flex:1;min-width:0`) and buttons remain at their natural content size (`flex-shrink:0`) regardless of whether a row has a custom icon.
- **🐛 PNG upload "could not read image dimensions" fix** — the admin icon upload used `URL.createObjectURL` to load the selected file into an `<img>` for a client-side dimension check. The resulting `blob:` URL was blocked by the server's Content-Security-Policy `imgSrc` directive (which only allows `'self'` and `data:`), so every upload immediately fired `img.onerror`. Replaced with a single `FileReader.readAsDataURL` pass that produces a CSP-compliant `data:` URL; this same data URL is also reused as the base64 upload payload, eliminating a redundant second file-read.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.12.0.

### v1.11.0

- **🐛 Push notification fix** — the reminder scheduler now correctly respects the per-task browser popup notification flags (`notify_popup_7day`, `notify_popup_1day`, `notify_popup_onday`). Previously, push notifications were sent for every task that had email notifications enabled, ignoring whether browser push was actually toggled on for that window. Additionally, tasks with browser push enabled but email disabled will now receive push reminders as intended.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.11.0.

### v1.10.0

- **📌 Sporadic Tasks always visible** — the Sporadic Tasks section now always appears at the top of the task list, collapsed by default, and displays **(0)** when no sporadic tasks exist rather than being hidden entirely. This gives clearer discoverability and consistent placement.
- **🎯 Long-term Goals** — a new collapsible **Long-term Goals** section appears at the bottom of the task list. Goals are aspirational items outside the active task queue that support groups, XP multipliers, and notes. Tap **📅 Set Deadline** on any goal card to instantly convert it into a scheduled deadline task. Goals can also be created via the standard *New Task* modal by checking *Long-term Goal*.
- **Version bump** — server, README, user guide, and technical reference updated to 1.10.0.

### v1.9.0

- **🖼️ Collectible item icons** — administrators can now assign a custom PNG artwork to any collectible item. Place transparent PNG files in the `public/collectables/` directory on the server, then use the new **Browse** button in the Collectible Items admin panel to pick a file from a server-side list. The selected icon replaces the rarity emoji in both the loot-drop pop-up alert and the user's Collections page. Items without a custom icon continue to use the existing coloured emoji fallback. The server validates all filenames strictly (alphanumeric, hyphens, underscores, `.png` extension only) to prevent path traversal attacks.
- **Version bump** — server, README, user guides, and technical reference updated to 1.9.0.

### v1.8.4

- **🕹️ Hat Trick & Lucky Draw arcade cards reinstated** — `streak_3` (Hat Trick 🎩) and `streak_7` (Lucky Draw 🍀) are back in the arcade catalogue with their own game IDs (`hat_trick`, `lucky_draw`), distinct from the four already-developed games.
- **🐛 Whac-a-Bug difficulty increase** — system-error penalty doubled (−5 → −10 points), starting timer reduced by 5 seconds (60 s → 55 s), and spawn rate now ramps up linearly by 5 % every 30 seconds of play, adding a sustained challenge curve.
- **Version bump** — server, README, and technical reference updated to 1.8.4.

### v1.8.3

- **🎮 Arcade game assignment fix** — Whac-a-Bug and Code Breaker are now assigned to the 3rd and 4th earliest achievements (`task_50` and `task_100`) respectively, so all four developed games unlock in order: Hangman → Wordsearch → Whac-a-Bug → Code Breaker. Previously Whac-a-Bug and Code Breaker were erroneously attached to streak achievements that most users reach much later, meaning early achievers found undeveloped games.
- **🏷️ Game name on achievement cards** — each achievement card that has an associated arcade game now shows the game title in small italic text beneath the description, so users can see what they are working toward before they unlock it.
- **Version bump** — server, README, and technical reference updated to 1.8.3.

### v1.8.2

- **Version bump** — server and technical reference updated to 1.8.2.

### v1.8.1

- **🖱️ Task form UX polish** — "Add Sub-tasks" panel moved to directly below the Group field for a more natural top-down workflow. "Assign To" is now hidden until a group is selected (no more placeholder text cluttering the form). Notes field is now collapsed by default behind a toggle, keeping the form compact; it auto-expands when editing a task that already has notes.
- **Version bump** — server, README, user guides, and technical reference updated to 1.8.1.

### v1.8.0

- **✅ Sub-tasks** — tasks can now be broken down into individual checklist steps. When creating a task, expand the "Add Sub-tasks" panel to add as many steps as needed (up to 50 per task). Each sub-task can be ticked off independently from the task detail modal. A progress bar (and step count) appears on both the task card and the detail modal. Ticking any sub-task automatically sets the parent task status to "Started". Completing the final sub-task (or clicking Complete) finalises the task through the normal flow.
- **⭐ Sub-task XP** — each sub-task tick earns a small configurable XP reward (`complete_subtask` event, default 5 XP). Admins can adjust this in the XP Events section of the admin panel.
- **Version bump** — server, README, user guides, and technical reference updated to 1.8.0.

### v1.7.0

- **🔒 Security hardening** — comprehensive security audit and remediation:
  - JWT algorithm explicitly locked to `HS256` in both `jwt.verify` (auth middleware) and all `jwt.sign` calls, preventing algorithm-confusion attacks.
  - Email inputs in login, magic-link, and forgot-password endpoints now normalized (trimmed and lowercased) before DB lookup, matching registration behaviour and eliminating case-sensitive lookup failures.
  - HTML email templates now HTML-escape all user-controlled content (task titles, group names, inviter usernames, URLs) to prevent HTML-injection in email clients.
  - `express.json()` body-size limit set to 50 KB to mitigate memory-exhaustion DoS attacks.
  - Input length caps added: task title ≤ 255 chars, task details ≤ 10 000 chars, task note ≤ 5 000 chars, report reason ≤ 1 000 chars, group name ≤ 200 chars, task-type name ≤ 100 chars, admin reply ≤ 5 000 chars.
  - `assigneeIds` array capped at 100 entries per request to prevent oversized `IN (…)` queries.
- **Version bump** — server, README, user guides, and technical reference updated to 1.7.0.

### v1.6.2

- **🕹️ Arcade Token Economy** — a new token-based system gates access to the arcade mini-games. Users spend **Arcade Tokens** (earned through task completions and gamification events) to play. A configurable **daily play limit** (default 5 minutes, up to 180) adds a digital-wellbeing guardrail per user.
- **🎮 Two new arcade games** — **Code Breaker** (`game-code-breaker.js`) and **Whac-a-Bug** (`game-whac-a-bug.js`) join Hangman and Wordsearch in the arcade. All four games are loaded lazily when their corresponding badge is unlocked.
- **⚙️ New arcade endpoints** — `PATCH /api/gamification/arcade/daily-limit` (set daily play allowance) and `POST /api/gamification/arcade/spend-token` (atomic token deduction with race-condition guard).
- **🗂️ Collectible inventory API** — `GET /api/gamification/inventory` returns the authenticated user's full owned-item list with item and category details.
- **✅ `POST /api/gamification/inventory/claim`** — consumes a pending loot drop from the in-memory cache and persists it to `user_inventory` in an atomic transaction.
- **🛡️ Anti-farming improvements** — new `tasks.original_due_date` column records the deadline set at task creation; `tasks.xp_claimed` flag prevents XP being re-awarded on task edits. Both columns are added as runtime migrations.
- **🔧 Admin panel consolidation** — the Locked Accounts and User Reports sub-tabs have been merged into a single **Users** tab (each user row now shows lock status and open report count inline). A new **Gamify** tab consolidates XP Events configuration and the Collectibles CRUD panel into one place, replacing two separate tabs.
- **Version bump** — server, README, user guides, and technical reference updated to 1.6.2.

### v1.6.1

- **🎒 Collectibles & Loot Drop system** — completing tasks can now reward a random collectible item. A **Loot Drop Modal** appears after task completion if a drop is rolled, showing the item name, rarity (Common / Rare / Epic), category, and description. Players choose to **Keep** the item (adds it permanently to their inventory) or **Recycle** it for a small XP bonus. High-rarity items prompt a confirmation before recycling.
- **📦 My Collection view** — a new *🎒 My Collection* section on the Progress tab shows the full catalogue grouped by category. Owned items display in colour; unowned catalogue entries appear as greyed-out silhouettes so players can see what they have yet to collect. Each category is collapsible and scales gracefully to large catalogues.
- **⚙️ Admin collectibles management** — a new **🎒 Items** tab in the Admin Panel gives site administrators full CRUD control over:
  - **Categories** — create, rename, and soft-delete item categories.
  - **Items** — create (with name, optional description, category, and rarity), inline-edit, and soft-delete collectible items.
  - **Bulk Seed** — paste a structured JSON array to create multiple categories and items in one step. Existing entries (matched by name) are skipped without error, making re-seeding safe.
- **🌱 `POST /api/admin/collectibles/seed`** — new bulk-seed endpoint consumed by the admin UI. Returns a detailed summary (categories created / reused, items created / skipped).
- **🗂️ `GET /api/gamification/catalogue`** — public (authenticated) endpoint that returns the full active catalogue, used to render unowned silhouette placeholders in the player-facing Collection view.
- **♻️ `POST /api/gamification/inventory/recycle`** — endpoint to discard a pending drop in exchange for a configurable `recycle_drop` XP event (15 XP by default, adjustable in Admin → XP Events).
- **Version bump** — server, README, user guides, and technical reference updated to 1.6.1.

### v1.3.1

- **⭐ Progress tab** — dedicated bottom-navigation tab housing the full gamification dashboard (Skills, Achievements, Streaks). Gamification content moved from the Profile page to Progress for better discoverability.
- **Persistent XP/streak strip** — a slim interactive banner at the top of My Tasks shows the user's current level badge, XP progress bar toward the next level, and best active streak count. Tapping it navigates to the Progress tab. Only visible when gamification is enabled.
- **Floating Action Button (FAB)** — a large `+` button fixed at the bottom-right of the Tasks page replaces the in-header "New Task" button, positioning the primary action where thumbs naturally rest.

- **🧹 Main task list filtering** — the main task list now excludes all tasks without set due dates (sporadic and maintenance tasks, unscheduled items). Only completed tasks and pending tasks with explicit due dates appear in the main active list. Tasks without due dates remain visible in their dedicated dropdown sections (Sporadic Tasks, Long-term Goals). Updated frontend filtering logic to enforce date requirements.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.12.1.

### v1.12.0

- **🐛 Collectible items table layout fix** — the Edit button in the admin Collectible Items table was unexpectedly wide for rows that had a custom icon. The per-row `display:grid` with a variable column count (`28px 1fr auto auto` vs `1fr auto auto`) caused CSS Grid's `auto` track sizing to produce inconsistent button widths. Replaced with `display:flex` so the name column grows (`flex:1;min-width:0`) and buttons remain at their natural content size (`flex-shrink:0`) regardless of whether a row has a custom icon.
- **🐛 PNG upload "could not read image dimensions" fix** — the admin icon upload used `URL.createObjectURL` to load the selected file into an `<img>` for a client-side dimension check. The resulting `blob:` URL was blocked by the server's Content-Security-Policy `imgSrc` directive (which only allows `'self'` and `data:`), so every upload immediately fired `img.onerror`. Replaced with a single `FileReader.readAsDataURL` pass that produces a CSP-compliant `data:` URL; this same data URL is also reused as the base64 upload payload, eliminating a redundant second file-read.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.12.0.

### v1.11.0

- **🐛 Push notification fix** — the reminder scheduler now correctly respects the per-task browser popup notification flags (`notify_popup_7day`, `notify_popup_1day`, `notify_popup_onday`). Previously, push notifications were sent for every task that had email notifications enabled, ignoring whether browser push was actually toggled on for that window. Additionally, tasks with browser push enabled but email disabled will now receive push reminders as intended.
- **Version bump** — server, README, user guide, how-to, and technical reference updated to 1.11.0.

### v1.10.0

- **📌 Sporadic Tasks always visible** — the Sporadic Tasks section now always appears at the top of the task list, collapsed by default, and displays **(0)** when no sporadic tasks exist rather than being hidden entirely. This gives clearer discoverability and consistent placement.
- **🎯 Long-term Goals** — a new collapsible **Long-term Goals** section appears at the bottom of the task list. Goals are aspirational items outside the active task queue that support groups, XP multipliers, and notes. Tap **📅 Set Deadline** on any goal card to instantly convert it into a scheduled deadline task. Goals can also be created via the standard *New Task* modal by checking *Long-term Goal*.
- **Version bump** — server, README, user guide, and technical reference updated to 1.10.0.

### v1.9.0

- **🖼️ Collectible item icons** — administrators can now assign a custom PNG artwork to any collectible item. Place transparent PNG files in the `public/collectables/` directory on the server, then use the new **Browse** button in the Collectible Items admin panel to pick a file from a server-side list. The selected icon replaces the rarity emoji in both the loot-drop pop-up alert and the user's Collections page. Items without a custom icon continue to use the existing coloured emoji fallback. The server validates all filenames strictly (alphanumeric, hyphens, underscores, `.png` extension only) to prevent path traversal attacks.
- **Version bump** — server, README, user guides, and technical reference updated to 1.9.0.

### v1.8.4

- **🕹️ Hat Trick & Lucky Draw arcade cards reinstated** — `streak_3` (Hat Trick 🎩) and `streak_7` (Lucky Draw 🍀) are back in the arcade catalogue with their own game IDs (`hat_trick`, `lucky_draw`), distinct from the four already-developed games.
- **🐛 Whac-a-Bug difficulty increase** — system-error penalty doubled (−5 → −10 points), starting timer reduced by 5 seconds (60 s → 55 s), and spawn rate now ramps up linearly by 5 % every 30 seconds of play, adding a sustained challenge curve.
- **Version bump** — server, README, and technical reference updated to 1.8.4.

### v1.8.3

- **🎮 Arcade game assignment fix** — Whac-a-Bug and Code Breaker are now assigned to the 3rd and 4th earliest achievements (`task_50` and `task_100`) respectively, so all four developed games unlock in order: Hangman → Wordsearch → Whac-a-Bug → Code Breaker. Previously Whac-a-Bug and Code Breaker were erroneously attached to streak achievements that most users reach much later, meaning early achievers found undeveloped games.
- **🏷️ Game name on achievement cards** — each achievement card that has an associated arcade game now shows the game title in small italic text beneath the description, so users can see what they are working toward before they unlock it.
- **Version bump** — server, README, and technical reference updated to 1.8.3.

### v1.8.2

- **Version bump** — server and technical reference updated to 1.8.2.

### v1.8.1

- **🖱️ Task form UX polish** — "Add Sub-tasks" panel moved to directly below the Group field for a more natural top-down workflow. "Assign To" is now hidden until a group is selected (no more placeholder text cluttering the form). Notes field is now collapsed by default behind a toggle, keeping the form compact; it auto-expands when editing a task that already has notes.
- **Version bump** — server, README, user guides, and technical reference updated to 1.8.1.

### v1.8.0

- **✅ Sub-tasks** — tasks can now be broken down into individual checklist steps. When creating a task, expand the "Add Sub-tasks" panel to add as many steps as needed (up to 50 per task). Each sub-task can be ticked off independently from the task detail modal. A progress bar (and step count) appears on both the task card and the detail modal. Ticking any sub-task automatically sets the parent task status to "Started". Completing the final sub-task (or clicking Complete) finalises the task through the normal flow.
- **⭐ Sub-task XP** — each sub-task tick earns a small configurable XP reward (`complete_subtask` event, default 5 XP). Admins can adjust this in the XP Events section of the admin panel.
- **Version bump** — server, README, user guides, and technical reference updated to 1.8.0.

### v1.7.0

- **🔒 Security hardening** — comprehensive security audit and remediation:
  - JWT algorithm explicitly locked to `HS256` in both `jwt.verify` (auth middleware) and all `jwt.sign` calls, preventing algorithm-confusion attacks.
  - Email inputs in login, magic-link, and forgot-password endpoints now normalized (trimmed and lowercased) before DB lookup, matching registration behaviour and eliminating case-sensitive lookup failures.
  - HTML email templates now HTML-escape all user-controlled content (task titles, group names, inviter usernames, URLs) to prevent HTML-injection in email clients.
  - `express.json()` body-size limit set to 50 KB to mitigate memory-exhaustion DoS attacks.
  - Input length caps added: task title ≤ 255 chars, task details ≤ 10 000 chars, task note ≤ 5 000 chars, report reason ≤ 1 000 chars, group name ≤ 200 chars, task-type name ≤ 100 chars, admin reply ≤ 5 000 chars.
  - `assigneeIds` array capped at 100 entries per request to prevent oversized `IN (…)` queries.
- **Version bump** — server, README, user guides, and technical reference updated to 1.7.0.

### v1.6.2

- **🕹️ Arcade Token Economy** — a new token-based system gates access to the arcade mini-games. Users spend **Arcade Tokens** (earned through task completions and gamification events) to play. A configurable **daily play limit** (default 5 minutes, up to 180) adds a digital-wellbeing guardrail per user.
- **🎮 Two new arcade games** — **Code Breaker** (`game-code-breaker.js`) and **Whac-a-Bug** (`game-whac-a-bug.js`) join Hangman and Wordsearch in the arcade. All four games are loaded lazily when their corresponding badge is unlocked.
- **⚙️ New arcade endpoints** — `PATCH /api/gamification/arcade/daily-limit` (set daily play allowance) and `POST /api/gamification/arcade/spend-token` (atomic token deduction with race-condition guard).
- **🗂️ Collectible inventory API** — `GET /api/gamification/inventory` returns the authenticated user's full owned-item list with item and category details.
- **✅ `POST /api/gamification/inventory/claim`** — consumes a pending loot drop from the in-memory cache and persists it to `user_inventory` in an atomic transaction.
- **🛡️ Anti-farming improvements** — new `tasks.original_due_date` column records the deadline set at task creation; `tasks.xp_claimed` flag prevents XP being re-awarded on task edits. Both columns are added as runtime migrations.
- **🔧 Admin panel consolidation** — the Locked Accounts and User Reports sub-tabs have been merged into a single **Users** tab (each user row now shows lock status and open report count inline). A new **Gamify** tab consolidates XP Events configuration and the Collectibles CRUD panel into one place, replacing two separate tabs.
- **Version bump** — server, README, user guides, and technical reference updated to 1.6.2.

### v1.6.1

- **🎒 Collectibles & Loot Drop system** — completing tasks can now reward a random collectible item. A **Loot Drop Modal** appears after task completion if a drop is rolled, showing the item name, rarity (Common / Rare / Epic), category, and description. Players choose to **Keep** the item (adds it permanently to their inventory) or **Recycle** it for a small XP bonus. High-rarity items prompt a confirmation before recycling.
- **📦 My Collection view** — a new *🎒 My Collection* section on the Progress tab shows the full catalogue grouped by category. Owned items display in colour; unowned catalogue entries appear as greyed-out silhouettes so players can see what they have yet to collect. Each category is collapsible and scales gracefully to large catalogues.
- **⚙️ Admin collectibles management** — a new **🎒 Items** tab in the Admin Panel gives site administrators full CRUD control over:
  - **Categories** — create, rename, and soft-delete item categories.
  - **Items** — create (with name, optional description, category, and rarity), inline-edit, and soft-delete collectible items.
  - **Bulk Seed** — paste a structured JSON array to create multiple categories and items in one step. Existing entries (matched by name) are skipped without error, making re-seeding safe.
- **🌱 `POST /api/admin/collectibles/seed`** — new bulk-seed endpoint consumed by the admin UI. Returns a detailed summary (categories created / reused, items created / skipped).
- **🗂️ `GET /api/gamification/catalogue`** — public (authenticated) endpoint that returns the full active catalogue, used to render unowned silhouette placeholders in the player-facing Collection view.
- **♻️ `POST /api/gamification/inventory/recycle`** — endpoint to discard a pending drop in exchange for a configurable `recycle_drop` XP event (15 XP by default, adjustable in Admin → XP Events).
- **Version bump** — server, README, user guides, and technical reference updated to 1.6.1.

### v1.3.1

- **⭐ Progress tab** — dedicated bottom-navigation tab housing the full gamification dashboard (Skills, Achievements, Streaks). Gamification content moved from the Profile page to Progress for better discoverability.
- **Persistent XP/streak strip** — a slim interactive banner at the top of My Tasks shows the user's top skill name, level badge, XP progress bar, and best active streak count. Tapping it navigates to the Progress tab. Only visible when gamification is enabled.
- **Floating Action Button (FAB)** — a large `+` button fixed at the bottom-right of the Tasks page replaces the in-header "New Task" button, positioning the primary action where thumbs naturally rest.
- **Collapsible filter panel** — all task filters are now hidden behind a single `⚙️ Filters` chip. An active-filter count badge highlights the chip when filters are applied. Recovers vertical space on the Tasks page.
- **Gamification opt-in prompt** — first-time users who haven't been asked are shown a bottom-sheet modal offering to enable gamification. Shown once per device; remembered in `localStorage`.
- **Informational storage notice** — a dismissable banner appears on the landing/auth pages for first-time visitors, explaining that TaskIt! uses only essential `localStorage` (no tracking cookies). Dismissed state persisted in `localStorage`.
- **Privacy policy v1.1.0** — Section 3 extended with rows for Preferences, Calendar Integration, Feedback, and Gamification data. Section 6 (Retention) extended with Feedback, Gamification data, and ICS token retention periods. Section 10 (Browser Storage) fully rewritten: enumerates all six `localStorage` keys with purpose and legal basis, and confirms no HTTP cookies are used.
- **Landing page** — phone mockups updated to show the new five-item navigation bar (Tasks, Groups, Alerts, ⭐ Progress, Profile).

### v1.2.1

- **Dependency reduction** — removed `uuid`, `cors`, `qrcode`, `@types/qrcode`, `@types/uuid`, `@types/cors`, `@types/express-rate-limit`, and `@types/helmet` from `package.json`. Total package count reduced from 279 to 243 (−36 packages, −13%).
  - UUIDs are now generated with Node's built-in `crypto.randomUUID()` — no external package needed.
  - CORS headers are handled by a small inline middleware in `index.ts` — identical behaviour to the `cors` package.
  - QR code generation moved entirely to the browser using the bundled `qrcode-generator` library (`public/js/qrcode.js`). The `/api/groups/:id/qr` endpoint now returns `{ invite_url, expires_at }` only; the client generates the QR image locally. This eliminates the `qrcode`, `yargs`, `dijkstrajs`, `pngjs`, and related packages from the server.
  - `helmet` v8 and `express-rate-limit` v8 ship their own TypeScript declarations — the separate `@types/` stubs are no longer needed.
- **Service worker** — `qrcode.js` added to `STATIC_ASSETS` for precaching alongside other static scripts.

### v1.1.0

- Gamification engine — XP enabled by default with a Profile opt-out, unified overall levels, XP breakdown by skill, dynamic titles, achievements, streak tracking, and freeze mechanic.
- Per-task notification preferences grid (email + popup × 7-day / 1-day / on-day).
- ICS calendar feed (private token-based URL).
- Task fast-forward, defer, recurrence.
- Database encryption via SQLCipher.
- Admin panel: stats, SMTP, locked accounts, user reports, feedback management.
- Group QR invite links, email invites, invite word-pair join flow.

## Setup

### Server

```bash
npm install
npm run dev       # development (tsx watch)
npm run build     # compile TypeScript + CSS
npm start         # run compiled output
```

The server runs on **port 3000** by default (set `PORT` env var to override).  
The web frontend is served from the `public/` directory at the root URL.

### Web Frontend

Open `http://localhost:3000` after starting the server. No separate build step needed.

### Installable PWA

Open TaskIt! in your browser and use its install or Add to Home Screen option. The same web app works on desktop and mobile without a separate native build.

## API Endpoints

### Auth
| Method | Path                           | Description                              |
|--------|--------------------------------|------------------------------------------|
| POST   | /api/auth/register             | Register new user                        |
| POST   | /api/auth/login                | Login → JWT or OTP session               |
| POST   | /api/auth/verify-otp           | Verify 2FA OTP code → JWT                |
| GET    | /api/auth/magic-link/verify    | Verify magic link token → JWT            |
| POST   | /api/auth/forgot-password      | Send password-reset email                |
| POST   | /api/auth/reset-password       | Set new password via reset token         |

### Tasks
| Method | Path                      | Description                           |
|--------|---------------------------|---------------------------------------|
| GET    | /api/tasks                | List tasks (filters: status, groupId, typeId, archived, assignedToMe; use `groupId=__personal__` for creator-only Personal tasks) |
| POST   | /api/tasks                | Create task (supports recurrence)     |
| PATCH  | /api/tasks/:id            | Update task                           |
| PATCH  | /api/tasks/:id/status     | Update status only                    |
| PATCH  | /api/tasks/:id/archive    | Toggle archive                        |
| PATCH  | /api/tasks/:id/defer      | Update due date (defer)               |
| PATCH  | /api/tasks/:id/fast-forward | Advance due date by one interval     |
| DELETE | /api/tasks/:id            | Delete task                           |
| GET    | /api/tasks/:id/notes      | List progress notes for a task        |
| POST   | /api/tasks/:id/notes      | Add a progress note                   |

### Groups
| Method | Path                                    | Description                          |
|--------|-----------------------------------------|--------------------------------------|
| GET    | /api/groups                             | List my groups                       |
| POST   | /api/groups                             | Create group                         |
| POST   | /api/groups/join                        | Join with invite word pair + key     |
| GET    | /api/groups/:id/members                 | List members                         |
| PATCH  | /api/groups/:id/name                    | Rename group (admin)                 |
| PATCH  | /api/groups/:id/members/:userId/role    | Change member role (admin)           |
| POST   | /api/groups/:id/members/:userId/promote | Promote member to admin              |
| POST   | /api/groups/:id/members/:userId/demote  | Demote admin to member               |
| POST   | /api/groups/:id/invite                  | Send email invite (admin)            |
| GET    | /api/groups/:id/qr                      | Generate QR invite link (admin)      |
| GET    | /api/groups/invite/:token               | Look up invite by token              |
| POST   | /api/groups/invite/:token/accept        | Accept invite link                   |
| DELETE | /api/groups/:id                         | Delete group (admin)                 |
| POST | /api/groups/:id/friend-invites | Invite an existing friend by `{ username }` (admin) |
| POST | /api/groups/friend-invites/:inviteId/respond | Recipient accepts/refuses with `{ action, xp_share }` |
| DELETE | /api/groups/:id/members/:userId | Remove another member (admin); use `me` to leave |

Friend invitations appear in Alerts until resolved or expired. Removing a member or leaving a group clears assignments and transfers their group tasks to a remaining admin. Promote another admin before the last admin leaves or is demoted. Removal is not a permanent ban; valid joining credentials can still be used. See [the user guide](USER_GUIDE.md#friend-invitations-and-membership-changes) for the full workflow.

### Task Types
| Method | Path                | Description                       |
|--------|---------------------|-----------------------------------|
| GET    | /api/task-types     | List available types              |
| POST   | /api/task-types     | Create custom type                |
| DELETE | /api/task-types/:id | Delete a custom or group type     |

### Users
| Method | Path                          | Description                          |
|--------|-------------------------------|--------------------------------------|
| PATCH  | /api/users/me/locale          | Update date/time locale preference   |
| PATCH  | /api/users/me/password        | Change own password                  |
| GET    | /api/users/me/alerts          | List in-app alerts                   |
| PATCH  | /api/users/me/alerts/:id/read | Mark alert as read                   |
| GET    | /api/users/me/ics-token       | Get/create ICS calendar token        |
| POST   | /api/users/me/ics-token/rotate| Rotate ICS calendar token            |
| POST   | /api/users/me/feedback        | Submit feedback message              |
| DELETE | /api/users/me                 | Delete own account (all data)        |
| POST   | /api/users/:id/report         | Report a user                        |
| POST   | /api/users/:id/block          | Block a user                         |
| DELETE | /api/users/:id/block          | Unblock a user                       |
| GET    | /api/users/blocks             | List blocked users                   |

### Gamification
| Method | Path                                       | Description                                              |
|--------|--------------------------------------------|----------------------------------------------------------|
| GET    | /api/gamification/profile                  | Full gamification profile (skills, achievements, title)  |
| PATCH  | /api/gamification/opt-in                   | Enable or disable gamification `{ enabled: boolean }`   |
| GET    | /api/gamification/achievements             | Full achievement catalogue with unlock status            |
| GET    | /api/gamification/streaks                  | Streak data for all accessible recurring tasks           |
| POST   | /api/gamification/streaks/:taskId/freeze   | Spend 1 freeze credit to protect a streak               |
| GET    | /api/gamification/catalogue                | Full active collectibles catalogue (authenticated)       |
| GET    | /api/gamification/inventory                | Authenticated user's owned collectible inventory         |
| POST   | /api/gamification/inventory/claim          | Claim a pending loot drop → persisted to inventory       |
| POST   | /api/gamification/inventory/recycle        | Discard pending drop for a small XP consolation bonus    |
| GET    | /api/gamification/leaderboard/group/:groupId | Group XP leaderboard (members with gamification on)    |
| GET    | /api/gamification/leaderboard/friends      | Friends XP leaderboard                                   |
| PATCH  | /api/gamification/arcade/daily-limit       | Set daily arcade play limit in minutes (1–180)           |
| POST   | /api/gamification/arcade/spend-token       | Atomically deduct 1 arcade token from balance            |
| PUT/PATCH/POST | /api/gamification/arcade/pseudonym  | Set anonymous arcade high-score name (2–10 chars)        |
| POST   | /api/gamification/arcade/high-scores       | Submit `{ gameId, score }` using saved arcade pseudonym  |
| GET    | /api/gamification/arcade/high-scores/:gameId | Public top 20 scores for an enabled game, anonymous   |

### Admin
| Method | Path                                     | Description                          |
|--------|------------------------------------------|--------------------------------------|
| GET    | /api/admin/smtp                          | Get SMTP settings                    |
| PUT    | /api/admin/smtp                          | Update SMTP settings                 |
| GET    | /api/admin/users                         | List all users ordered by last seen descending (includes lock status, last seen, and open report count) |
| GET    | /api/admin/locked                        | List locked accounts                 |
| POST   | /api/admin/users/:id/unlock              | Unlock account                       |
| PUT    | /api/admin/users/:id/role                | Change user role                     |
| GET    | /api/admin/reports                       | List user reports                    |
| PUT    | /api/admin/reports/:id/resolve           | Resolve a user report                |
| GET    | /api/admin/stats                         | Stats dashboard                      |
| GET    | /api/admin/feedback                      | List feedback messages               |
| PUT    | /api/admin/feedback/:id/read             | Mark feedback as read                |
| PATCH  | /api/admin/feedback/:id/status           | Update feedback status               |
| POST   | /api/admin/feedback/:id/reply            | Send in-app reply to user            |
| GET    | /api/admin/xp-events                     | List XP event catalogue              |
| PATCH  | /api/admin/xp-events/:key                | Update XP event value/enabled        |
| GET    | /api/admin/arcade-games                  | List admin-managed arcade games      |
| POST   | /api/admin/arcade-games                  | Register an arcade game              |
| PATCH  | /api/admin/arcade-games/:id              | Update arcade game metadata/config   |
| DELETE | /api/admin/arcade-games/:id              | Delete arcade game registration      |
| GET    | /api/admin/arcade-game-files             | List compatible arcade JS files      |
| GET    | /api/admin/arcade-settings               | Read global arcade play limit        |
| PUT    | /api/admin/arcade-settings               | Update global arcade play limit      |
| GET    | /api/admin/collectible-categories        | List active collectible categories   |
| POST   | /api/admin/collectible-categories        | Create collectible category          |
| PATCH  | /api/admin/collectible-categories/:id    | Rename collectible category          |
| DELETE | /api/admin/collectible-categories/:id    | Soft-delete collectible category     |
| GET    | /api/admin/collectibles                  | List active collectibles             |
| POST   | /api/admin/collectibles                  | Create collectible item              |
| PATCH  | /api/admin/collectibles/:id              | Update collectible item              |
| DELETE | /api/admin/collectibles/:id              | Soft-delete collectible item         |
| POST   | /api/admin/collectibles/seed             | Bulk-seed categories and items       |

### Calendar
| Method | Path                        | Description                             |
|--------|-----------------------------|-----------------------------------------|
| GET    | /calendar/:token/tasks.ics  | ICS calendar feed (no auth, token-based)|

### Misc
| Method | Path         | Description               |
|--------|--------------|---------------------------|
| GET    | /api/version | App version               |
| GET    | /readyz      | Health check              |

## Default Task Types

Urgent · Routine · Hobby · Household · Kids · Financial · Vehicle · Leisure

## Database Encryption

TaskIt! uses **SQLCipher** (via `better-sqlite3-multiple-ciphers`) to encrypt the entire SQLite database file at rest, protecting all stored data including usernames, email addresses, task content, and all other records.

### Enabling Encryption

Set the `DB_ENCRYPTION_KEY` environment variable to a strong random passphrase **before** starting the server for the first time:

```env
DB_ENCRYPTION_KEY=change-me-to-a-long-random-passphrase
```

If this variable is not set (or is empty), the database runs without encryption — suitable for development but not recommended for production.

### Migrating an Existing Unencrypted Database

If you have an existing plaintext database and wish to enable encryption, use the included migration script. It reads `DB_ENCRYPTION_KEY` from `server/.env` and produces an encrypted copy of the database using the same key format as the server:

```bash
# From the project root:
node server/encrypt-db.js
```

This creates `server/taskit-encrypted.db`. Once you have verified it opens correctly, back up your original database, rename the encrypted file to `taskit.db`, and restart the server. The script prints the exact verification and rename commands to run after a successful migration.

You may also supply explicit source and destination paths:

```bash
node server/encrypt-db.js /path/to/taskit.db /path/to/taskit-encrypted.db
```

### Passwords

User passwords are **never stored in plaintext**. They are hashed using **bcrypt** (cost factor 10) before being stored. The database encryption provides an additional layer of protection for all other personal data.

---

## Security & Design Bugfix To-do Log

Audit date: **2026-07-27**. This section records the most common and most concerning vulnerabilities that affect the current dependency set, deployment shape, serving model, and UI design. It is intentionally written as a bugfix log rather than a marketing summary: each item names the weakness, why it matters, what already reduces the risk, and what should be improved next.

### Dependency Vulnerabilities

- [x] **High: upgraded `nodemailer` beyond the vulnerable `<=9.0.0` range.** Fixed on 2026-07-27 by updating the server dependency to `nodemailer@9.0.3`, rebuilding successfully with `npm run build -w server`, and confirming `npm audit --omit=dev` no longer reports GHSA-p6gq-j5cr-w38f. `server/src/services/mail.ts` now sends all application email through a narrow `sendTaskItMail` helper that accepts only the fields TaskIt actually uses (`from`, `to`, `subject`, `text`, `html`) and applies `disableFileAccess: true` plus `disableUrlAccess: true` on every message. The existing call sites continue to build plain text/HTML emails from sanitized application data rather than `raw` messages, attachment paths, or URL-backed content.

- [x] **Low: updated the Express/body-parser chain to clear the `body-parser <1.20.6` denial-of-service advisory.** Fixed on 2026-07-27 with `npm audit fix`, which moved Express' parser dependency to `body-parser@1.20.6`. Verified with `npm audit` returning `found 0 vulnerabilities` and `npm run build -w server` passing.

- [x] **High in development/build tooling: updated `postcss` beyond the vulnerable `<=8.5.17` range.** Fixed on 2026-07-27 with `npm audit fix`, which moved the Tailwind/PostCSS toolchain to `postcss@8.5.23`. Verified with `npm audit` returning `found 0 vulnerabilities` and `npm run build:css -w server` completing successfully. `public/tailwind.css` regenerated without a content diff, so the security update did not alter the compiled UI stylesheet.

- [x] **Low in development tooling on Windows: updated `esbuild` out of the vulnerable `0.27.3 - 0.28.0` range.** Fixed on 2026-07-27 with `npm audit fix`, which moved `tsx` to `4.22.3` and `esbuild` to `0.28.1`. Verified with `npm audit` returning `found 0 vulnerabilities`.

- [ ] **Medium: add a recurring dependency-maintenance gate.** At present the audit result depends on a manual command. Add CI steps for `npm ci`, `npm audit --omit=dev --audit-level=high`, and a separate non-blocking full audit report for dev dependencies. The production gate should fail on high/critical runtime advisories, while the dev audit should be reviewed regularly so build-chain vulnerabilities do not linger unseen.

### Server, Deployment, and Methods of Serving the Code

- [x] **High: kept `BASE_URL`, proxy, and TLS assumptions explicit in production.** Fixed on 2026-07-27 by adding production startup validation in `server/src/config.ts`. When `NODE_ENV=production`, TaskIt now refuses to start unless `JWT_SECRET`, `BASE_URL`, `TRUST_PROXY`, and `DB_ENCRYPTION_KEY` are configured; `BASE_URL` and configured CORS origins must be valid `https://` URLs; `CORS_ORIGIN=*` is rejected; and partial SMTP credential, VAPID key, or Turnstile key configuration fails fast. `HOWTO.md` and `TECHNICAL_REFERENCE.md` now document the required production values and the exact `TRUST_PROXY` choices.

- [x] **High: replaced hard-coded `app.set('trust proxy', 1)` with explicit `TRUST_PROXY` configuration.** Fixed on 2026-07-27 by parsing `TRUST_PROXY` in `server/src/config.ts` and passing it into Express from `server/src/index.ts`. Local development keeps the previous one-hop default, but production must choose deliberately: `false` for direct Node exposure, a numeric hop count such as `1` for a known reverse proxy, or a named/CIDR allowlist such as `loopback`. `TRUST_PROXY=true` is rejected in production because it trusts every `X-Forwarded-For` sender.

- [x] **High: tightened the Content Security Policy by removing `unsafe-eval`.** Fixed on 2026-07-27 after scanning the codebase for `eval(...)` and `new Function(...)` usage and finding no runtime dependency on string-to-code execution. `server/src/index.ts` now omits `'unsafe-eval'` from Helmet's `script-src` directive while retaining `'unsafe-inline'` and `script-src-attr 'unsafe-inline'` temporarily because the current SPA still contains inline scripts and many inline event attributes. The remaining CSP follow-up is to move inline JavaScript out of `public/index.html`, replace `onclick` attributes with delegated event listeners, and then remove the inline allowances.

- [ ] **Medium: revisit static caching and service-worker cache invalidation.** Static JavaScript is served with `Cache-Control: public, max-age=31536000, immutable`, while filenames such as `/js/version.js`, `/js/qrcode.js`, and arcade game scripts are not generally content-hashed. The service worker versioning helps, and `/sw.js` is served with `no-cache`, but long-lived immutable caching on non-fingerprinted JavaScript can leave users running stale client code after a security fix, especially through a CDN or browser cache. Prefer filename fingerprinting for immutable assets, or reduce JavaScript cache lifetime and rely on ETags/revalidation until fingerprinting exists.

- [ ] **Medium: add a security header checklist for hosting layers outside Express.** Helmet covers the Node response, but production deployments may add nginx, Cloudflare, platform static hosting, or alternate browser hosting paths. Ensure outer layers preserve `Content-Type`, `X-Content-Type-Options`, CSP, HSTS, referrer policy, permissions policy, and cache-control headers. Add HSTS at the TLS terminator if it is not already present, and verify redirects from HTTP to HTTPS before login or token-bearing routes are reachable.

- [ ] **Medium: treat public token URLs as credentials.** Calendar feeds, group invites, friend invites, magic links, and reset links are all bearer-style URLs. The code uses strong random tokens and short expiries for auth and invite flows, which is good. The concern is leakage through browser history, screenshots, logs, analytics, referrers, support tickets, and calendar clients. Continue using `Referrer-Policy` from Helmet, avoid logging full tokens in production, rotate ICS tokens on demand, and consider showing users a clearer warning that anyone with an active calendar URL can read dated task summaries until the token is rotated.

- [ ] **Medium: make database encryption mandatory for production.** The README says plaintext SQLite is suitable for development but not recommended for production. That is accurate, but the code currently allows production to start without `DB_ENCRYPTION_KEY`. Because the database contains email addresses, task content, group membership, private calendar tokens, push subscriptions, hashed OTPs, password hashes, invite tokens, and SMTP/VAPID settings, production should either fail without encryption or print a very loud deployment warning that must be intentionally overridden.


### Authentication and Authorization Weaknesses

- [x] **High: reduced browser session-token blast radius while retaining bearer-token compatibility.** Fixed on 2026-07-27 by shortening web-issued JWTs from 7 days / 30 days to 12 hours / 7 days and returning explicit `expiresAt` metadata from OTP and magic-link verification. The web client now stores `taskitTokenExpiresAt` next to the token, clears expired browser auth before use, keeps non-remembered sessions in `sessionStorage`, and avoids accidentally moving session-only profile updates into `localStorage`. This does not fully migrate to `HttpOnly` cookies yet, so the next long-term improvement remains a cookie/refresh-token design; however, the XSS blast radius of the current browser bearer-token design is materially smaller.

- [x] **High: rate-limited OTP verification by session as well as route/IP.** Fixed on 2026-07-27 by adding `otp_tokens.failed_attempts` and enforcing `MAX_OTP_ATTEMPTS = 5` in `server/src/routes/auth.ts`. Incorrect OTP submissions now increment the database counter; the fifth wrong code marks the OTP session `used` and returns `429`, so a leaked `sessionId` cannot be brute-forced for the full 10-minute lifetime even from distributed IPs.

- [ ] **Medium: consider requiring OTP for magic-link login or narrowing magic-link privileges.** Magic links are convenient and short-lived, and reset tokens are purpose-bound. However, a mailbox compromise or forwarded link can bypass the password-plus-OTP path completely. If TaskIt positions OTP as strong two-factor authentication, magic-link login should either be treated as passwordless single-factor auth and labelled accordingly, or followed by an additional local confirmation step for high-risk actions such as changing email, changing password, deleting account, creating admin users, or rotating security settings.

- [ ] **Medium: continue hardening admin endpoints as high-value targets.** Admin routes are protected by authenticated rate limiting and role middleware, and recent release notes show GDPR-focused minimization. The admin area still controls SMTP, Turnstile, VAPID, user roles, reports, XP events, arcade game metadata, and collectible catalogue data. Add explicit audit logging for admin changes, require recent re-authentication before role/security settings changes, and consider a separate admin rate limit lower than the general authenticated quota.

### User Interface Design and Frontend Rendering

- [x] **High: reduced XSS risk created by the large inline HTML/JavaScript SPA with an automated sink guardrail.** Fixed on 2026-07-27 by adding `scripts/xss-sink-scan.js`, a reviewed baseline in `scripts/xss-sink-baseline.json`, and `npm run security:xss-sinks`. The scanner tracks HTML-rendering sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`), inline event handlers, and dynamic script creation across the public frontend, then fails when new sink signatures appear without an intentional baseline update. The root `npm run build` now runs this scan before the server build. This does not finish the larger modularization work; it prevents the existing risk surface from quietly growing while future refactors move rendering toward `textContent`, DOM construction, and delegated event listeners.

- [ ] **Medium: replace inline event attributes with registered listeners.** `onclick` and other inline handlers force the CSP to allow inline script attributes. That means a future HTML injection bug is more likely to become script execution. Moving handlers to JavaScript modules will both improve maintainability and allow CSP to become meaningfully restrictive. This is also a design quality fix: explicit listeners make it easier to reason about modal stacking, back-button behavior, keyboard handling, disabled states, and accessibility.

- [ ] **Medium: audit accessibility and failure states for security-sensitive flows.** Login, OTP, password reset, group invite acceptance, admin settings, token rotation, and account deletion should have clear loading, disabled, retry, and error states. Ambiguous UI states create security weaknesses because users retry actions, paste tokens into support channels, or misunderstand whether a secret was rotated. Add focused UI tests for auth failures, expired invite links, expired reset links, locked accounts, offline API responses, and service-worker update prompts.

- [ ] **Medium: distinguish client-side motivational limits from server-side enforcement.** The Arcade daily play timer stores local play seconds in `localStorage`, which is appropriate for a wellbeing nudge but not for a security or fairness boundary. Users can reset it locally. Keep any competitive, XP, inventory, token, or leaderboard effects enforced server-side only. The README and admin UI should phrase client timers as user-experience limits, not anti-cheat controls.

- [ ] **Low: reduce visual over-density on the unauthenticated landing page.** The landing page communicates product scope well, but it mixes marketing, demo mockups, gamification callouts, structured data, install messaging, and app shell concerns in one large file. From a security and maintainability perspective, the risk is not the visual style itself; it is that product copy, auth UI, app runtime, and admin markup live together. Separating the landing page from the authenticated application shell would shrink the unauthenticated attack surface and make accidental exposure of hidden authenticated/admin DOM less likely if CSS or JavaScript fails.

### Testing and Verification To-dos

- [ ] Add `npm audit --omit=dev --audit-level=high` to CI and record the expected clean output after dependency updates.
- [ ] Add tests for OTP brute-force limits, expired magic/reset tokens, used-token replay, locked-account token rejection, password-reset token-version invalidation, and ICS token rotation.
- [ ] Add response-header tests for CSP, cache-control, `Service-Worker-Allowed`, JSON content type, static CSS/JS content type, and calendar feed `no-store`.
- [ ] Add a production-startup configuration test that refuses missing `JWT_SECRET`, invalid/non-HTTPS `BASE_URL`, and optionally missing `DB_ENCRYPTION_KEY`.
- [ ] Add frontend tests or lint rules for unsafe rendering sinks: new `innerHTML`, inline handlers, dynamic script paths, and user-controlled URL construction.

---

## Release Notes

### Version 1.16.2 (2026-05-09)

**Arcade — achievement-count game unlocking:**
- **Current workflow note:** As of v1.21.5, the unlock order is stored in the admin-managed `arcade_games` database catalogue rather than a hard-coded frontend array. Use **Admin > Gamify > Arcade Games** to change order, enabled state, metadata, or script file.
- **`ARCADE_GAME_ORDER`** — a new explicit ordered array that defines the canonical unlock sequence for all arcade games. Position N in the list = game N+1 (1-indexed).
- **Count-based unlock logic** — a user with N total achievements earned (any achievements) may play the first N games in `ARCADE_GAME_ORDER`. The *identity* of the achievements does not matter, only the count. This ensures users who unlock achievements faster than games are created always have games to play.
- **Automatic catch-up on new game creation** — when a new game is added to `ARCADE_GAME_ORDER` at position N, every user with ≥ N achievements gains access immediately with no database changes.
- **New card state: "Game available"** — achievement cards whose game slot is accessible (by count) but whose specific achievement is not yet earned are rendered in a purple tint (`gamif-ach-game-ready`) with "🎮 Game available" label and a "🕹️ Play" button.
- Admins continue to access all games regardless of achievement count.

### Version 1.16.1 (2026-05-08)

**Arcade — global daily play limit:**
- **New `site_settings` table** — a key-value store for server-wide configuration. Seeded with `arcade_daily_play_minutes = 5` as the single source of truth for the arcade daily play limit.
- **Admin arcade settings** — new `GET /api/admin/arcade-settings` and `PUT /api/admin/arcade-settings` endpoints allow admins to read and update the global daily play limit (1–180 minutes). A PUT immediately propagates the new value to all existing users.
- **Admin Gamify tab — 🕹️ Arcade Settings card** — admins can now edit the global daily play limit directly from the Gamify tab of the administrator dashboard.
- **Whac-a-Bug game timer unchanged** — individual game session timers are independent of the daily wrapper limit. The 55-second base game duration was not altered.
- Reduced default arcade daily play limit from 15 minutes to **5 minutes** across DB migration default, server fallback, and frontend fallback; all documentation updated to match.

**Tooling:**
- Added Session Completion Protocol to `.github/copilot-instructions.md` — version bumping, documentation updates, and security/quality deep-dive steps enforced at the end of every agent session.

### Version 1.16.0 (2026-05-03)

**Gamification overhaul:**
- **Unified level system** — a user's Level is now derived from the sum of all XP earned across all skills. Every completed task contributes to a single overall level, regardless of task type.
- **XP breakdown chart** — the Skills section on the Progress page has been replaced with an SVG donut chart showing the proportional breakdown of XP by skill. Each skill's exact XP and percentage are shown in a colour-coded legend.
- **Level progress bars everywhere** — the Tasks page strip and the Progress page banner both show the overall level number and a bar indicating progress toward the next level.
- **Level-based achievements** — Specialist and Master of the Craft achievements now trigger at overall Level 5 and Level 10.
- **Title updated** — dynamic title prefix is now based on the user's overall level; the skill qualifier uses the skill with the highest accumulated XP.

**Backend:**
- Server version bumped to 1.16.0

### Version 1.8.6 (2026-04-26)

**GDPR Compliance & Security:**
- **Removed email addresses from admin user lists** – Admin endpoints (`GET /api/admin/users` and `GET /api/admin/locked`) no longer expose users' email addresses, ensuring better privacy compliance with GDPR data minimization principles. Admins can still manage accounts but cannot view personal email data through the admin panel.

**Backend:**
- Server version bumped to 1.10.2

### Version 1.8.5 (2026-04-26)

**Bug Fixes:**
- **Fixed recurring task spawning on archive** – Recurring tasks now correctly spawn their next occurrence when archived, matching the behavior of completion and deletion. Previously, archiving a recurring task would only hide it without creating the next scheduled instance, breaking the recurrence schedule.

**Visual Improvements:**
- **Standardized dropdown arrow styling** – The "Tasks due more than two weeks from now" dropdown arrow now uses consistent styling (`▶` / `▼`) matching other dropdown features throughout the UI, improving visual coherence.

**Backend:**
- Server version bumped to 1.10.1
