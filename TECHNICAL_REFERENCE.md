# TaskIt! — Technical Reference Manual

**Version 2.3.1**
**Author:** J Rowson  
**Generated:** 2026-05-23

---

## Table of Contents

1. [Repository Structure](#1-repository-structure)
2. [Runtime Architecture & Data Flow](#2-runtime-architecture--data-flow)
3. [Environment Variables & Configuration](#3-environment-variables--configuration)
4. [Database Schema](#4-database-schema)
   - 4.1 [Core Tables](#41-core-tables)
   - 4.2 [Authentication & Security Tables](#42-authentication--security-tables)
   - 4.3 [Social & Moderation Tables](#43-social--moderation-tables)
   - 4.4 [Gamification Tables](#44-gamification-tables)
   - 4.5 [Communication & Messaging Tables](#45-communication--messaging-tables)
   - 4.6 [Runtime Migrations (addCol)](#46-runtime-migrations-addcol)
   - 4.7 [Seeded Data](#47-seeded-data)
5. [Server — Node.js/Express](#5-server--nodejsexpress)
   - 5.1 [Entry Point](#51-entry-point-serverindexts)
   - 5.2 [Rate Limiters](#52-rate-limiters)
   - 5.3 [Middleware](#53-middleware)
   - 5.4 [API Route Map](#54-api-route-map)
   - 5.5 [Special HTTP Endpoints](#55-special-http-endpoints)
6. [Server Route Files — Functions & Variables](#6-server-route-files--functions--variables)
   - 6.1 [routes/auth.ts](#61-routesauthts)
   - 6.2 [routes/tasks.ts](#62-routestasksts)
   - 6.3 [routes/groups.ts](#63-routesgroupsts)
   - 6.4 [routes/taskTypes.ts](#64-routestasktypests)
   - 6.5 [routes/users.ts](#65-routesusersts)
   - 6.6 [routes/gamification.ts](#66-routesgamificationts)
   - 6.7 [routes/friends.ts](#67-routesfriendsts)
   - 6.8 [routes/admin.ts](#68-routesadmints)
7. [Services](#7-services)
   - 7.1 [services/gamification.ts](#71-servicesgamificationts)
   - 7.2 [services/mail.ts](#72-servicesmailts)
   - 7.3 [services/scheduler.ts](#73-servicesschedulerts)
8. [Middleware Files](#8-middleware-files)
   - 8.1 [middleware/auth.ts](#81-middlewareauthts)
   - 8.2 [middleware/admin.ts](#82-middlewareadmints)
9. [Configuration & Constants Files](#9-configuration--constants-files)
   - 9.1 [config.ts](#91-configts)
   - 9.2 [constants.ts](#92-constantsts)
   - 9.3 [wordlists.ts](#93-wordliststs)
10. [Frontend SPA — public/index.html](#10-frontend-spa--publicindexhtml)
    - 10.1 [Global State Variables](#101-global-state-variables)
    - 10.2 [Constants](#102-constants)
    - 10.3 [Function Catalogue](#103-function-catalogue)
    - 10.4 [Key HTML Element IDs](#104-key-html-element-ids)
    - 10.5 [Pages / Views](#105-pages--views)
    - 10.6 [Authentication & Session Flow](#106-authentication--session-flow)
    - 10.7 [Storage Keys](#107-storage-keys)
11. [Frontend JS Files (public/js/)](#11-frontend-js-files-publicjs)
12. [Service Worker (public/sw.js)](#12-service-worker-publicswjs)
13. [PWA Manifest (public/manifest.json)](#13-pwa-manifest-publicmanifestjson)
14. [Gamification Engine — Detailed Mechanics](#14-gamification-engine--detailed-mechanics)
    - 14.1 [XP Events Catalogue](#141-xp-events-catalogue)
    - 14.2 [Achievements Catalogue](#142-achievements-catalogue)
    - 14.3 [Level Formula](#143-level-formula)
    - 14.4 [XP Breakdown Display](#144-xp-breakdown-display)
    - 14.5 [Streak System](#145-streak-system)
    - 14.6 [Title Tiers](#146-title-tiers)
15. [Email / SMTP System](#15-email--smtp-system)
16. [Recurring Tasks — Spawn Logic](#16-recurring-tasks--spawn-logic)
17. [ICS Calendar Feed](#17-ics-calendar-feed)
18. [Web and PWA](#18-web-and-pwa)
19. [Scripts Directory](#19-scripts-directory)
20. [Build System & NPM Scripts](#20-build-system--npm-scripts)
21. [Security Model Summary](#21-security-model-summary)
22. [Inter-component Data Flow Diagrams](#22-inter-component-data-flow-diagrams)

---

## 1. Repository Structure

```
TaskIt/
├── HOWTO.md                    # Deployment & ops guide
├── README.md                   # Project overview
├── SEARCH_SUBMISSION_GUIDE.md  # Search-engine / AI discovery rollout guide
├── USER_GUIDE.md               # End-user documentation
├── TECHNICAL_REFERENCE.md      # This file
│
├── server/                     # Node.js/Express backend (TypeScript)
│   ├── .env.example            # Environment variable template
│   ├── encrypt-db.js           # Offline DB encryption migration utility
│   ├── package.json            # Server dependencies & scripts
│   ├── package-lock.json
│   ├── tailwind.config.js      # Tailwind CSS config (for frontend CSS build)
│   ├── tsconfig.json           # TypeScript compiler config
│   └── src/
│       ├── index.ts            # Express app entry point
│       ├── config.ts           # Environment variable parsing & exports
│       ├── constants.ts        # Allowed BCP-47 locale tags
│       ├── db.ts               # SQLite init, schema, migrations, seed data
│       ├── wordlists.ts        # Word arrays + name generation helpers
│       ├── css/
│       │   └── input.css       # Tailwind CSS input (compiled → public/tailwind.css)
│       ├── middleware/
│       │   ├── auth.ts         # JWT verification middleware (authMiddleware)
│       │   └── admin.ts        # Role check middleware (adminMiddleware)
│       ├── routes/
│       │   ├── auth.ts         # /api/auth/* — registration, login, OTP, magic links
│       │   ├── tasks.ts        # /api/tasks/* — task CRUD, notes, status changes
│       │   ├── groups.ts       # /api/groups/* — group management, invites
│       │   ├── taskTypes.ts    # /api/task-types/* — task type CRUD
│       │   ├── users.ts        # /api/users/* — profile, blocks, alerts, ICS token
│       │   ├── gamification.ts # /api/gamification/* — profile, achievements, streaks
│       │   ├── friends.ts      # /api/friends/* — friend keys, invites, list
│       │   └── admin.ts        # /api/admin/* — SMTP, users, reports, xp-events
│       └── services/
│           ├── gamification.ts # XP engine, achievements, streak maths
│           ├── mail.ts         # Nodemailer transporter & email templates
│           └── scheduler.ts    # Cron job for reminders & streak resets
│
├── public/                     # Frontend SPA (static files served by Express)
│   ├── index.html              # Single-page application shell (HTML + all inline JS)
│   ├── app.css                 # Hand-written CSS (layout, components)
│   ├── tailwind.css            # Generated Tailwind CSS (built from server/src/css/input.css)
│   ├── sw.js                   # Service Worker (cache-first PWA)
│   ├── manifest.json           # PWA web app manifest
│   ├── favicon.png
│   ├── apple-touch-icon.png
│   ├── og-image.png            # Social share preview image for Open Graph / Twitter cards
│   ├── robots.txt              # Search-engine and crawler directives
│   ├── sitemap.xml             # Public-page XML sitemap
│   ├── llms.txt                # AI crawler summary / discovery hints
│   ├── howto.html              # Static how-to page
│   ├── arcade-game-guide.html  # Contributor guide for TaskItArcade game modules
│   ├── privacy-policy.html     # Public branded privacy notice including Alexa
│   ├── terms-of-use.html       # Public hosted-service terms; existing source licence retained
│   ├── legal.css               # Shared responsive privacy/terms styles
│   ├── user-guide.html         # Static user guide page
│   └── js/
│       ├── version.js          # Fetches /api/version and populates .page-version elements
│       ├── qrcode.js           # QR code generator library
│       ├── game-hangman.js     # Hangman arcade mini-game (TaskItArcade module)
│       ├── game-wordsearch.js  # Wordsearch arcade mini-game
│       ├── game-code-breaker.js # Code Breaker arcade mini-game
│       ├── game-whac-a-bug.js  # Whac-a-Bug arcade mini-game
│       ├── game-labyrinth.js   # Wrapper for the ported Labyrinth iframe game
│       └── games/              # Optional folder for contributor game modules
│   └── labyrinth/
│       ├── labyrinth.html      # Ported Jahosi Labyrinth single-page game
│       └── assets/vendor/three.min.js # Self-hosted Three.js r128 renderer
│   └── icons/                  # PWA icons (72×72 to 512×512 PNG)
│
└── scripts/
    └── generate-icons.js       # Node script — generates all PWA icon sizes from source image
```

---

## 2. Runtime Architecture & Data Flow

```
Browser / PWA
        │
        │  HTTPS (same-origin or configured CORS_ORIGIN)
        ▼
┌─────────────────────────────────────────────────────┐
│  Express.js Server  (Node.js, port 3000 by default) │
│                                                     │
│  Middleware pipeline (in order):                    │
│    1. Trust proxy (from TRUST_PROXY config)         │
│    2. Inline CORS handler                           │
│    3. Helmet (CSP, security headers)                │
│    4. express.json() body parser                    │
│    5. Route-specific rate limiters                  │
│    6. authMiddleware (JWT on protected routes)      │
│    7. adminMiddleware (role check on /api/admin)    │
│                                                     │
│  Route handlers → better-sqlite3 (synchronous)     │
│                                                     │
│  Background:  node-cron scheduler (1× per hour)    │
│    • sendReminders() — email task alerts            │
│    • resetOverdueStreaks() — gamification maint.    │
└─────────────────────────────────────────────────────┘
        │
        │  better-sqlite3-multiple-ciphers
        ▼
┌─────────────────────┐
│  SQLite database    │
│  taskit.db          │
│  (optionally        │
│  AES-encrypted via  │
│  SQLCipher)         │
└─────────────────────┘

Mail path:
  Server ──Nodemailer──► SMTP server ──► User email inbox
  (reads settings from smtp_settings table at send time)
```

**Authentication flow:**
```
Register → POST /api/auth/register
         → DB: INSERT users (email_verified=0)
         → DB: INSERT magic_tokens (purpose='verify', 15 min TTL)
         → Email: verification link → BASE_URL?token=<hex>

Verify   → GET /api/auth/magic-link/verify?token=<hex>
         → DB: UPDATE users SET email_verified=1
         → Returns JWT

Password → POST /api/auth/login (email+password)
  Login    → DB: compare bcrypt hash
           → DB: INSERT otp_tokens (SHA-256 of 6-digit OTP, 10 min TTL)
           → Email: OTP code
         → POST /api/auth/verify-otp (sessionId+code)
           → timing-safe compare of SHA-256 hashes
           → Returns JWT (7d or 30d expiry)

Magic    → POST /api/auth/magic-link (email only)
  Link     → DB: INSERT magic_tokens (purpose='login', 15 min TTL)
           → Email: login link
         → GET /api/auth/magic-link/verify?token=<hex>
           → Returns JWT

All subsequent requests:
  Browser sends: Authorization: Bearer <JWT>
  authMiddleware: jwt.verify → re-checks user exists & not locked
                → updates last_active_at (once/day)
```

---

## 3. Environment Variables & Configuration

All variables are parsed in `server/src/config.ts` via `dotenv/config`.

| Variable | Type | Default | Description |
|---|---|---|---|
| `JWT_SECRET` | string | `taskit-dev-secret-change-before-deploy` | HMAC-SHA256 key for JWT signing. **Must be set in production.** |
| `PORT` | integer | `3000` | TCP port for the Express server |
| `DB_PATH` | string | `server/taskit.db` | Override SQLite database file path |
| `DB_ENCRYPTION_KEY` | string | *(unset)* | SQLCipher passphrase — enables AES encryption at rest. **Must be set in production.** Run `node server/encrypt-db.js` to encrypt an existing plaintext DB before setting this. |
| `MAX_LOGIN_ATTEMPTS` | integer | `5` | Failed login attempts before account lockout |
| `LOCKOUT_MINUTES` | integer | `30` | Duration in minutes of account lockout |
| `ADMIN_EMAIL` | string | *(unset)* | If set, the user who registers with this email receives the `admin` role automatically |
| `BASE_URL` | string | *(derived from Host header in dev only)* | Public-facing URL used in magic links, invite URLs, ICS feeds. **Must be set to an `https://` URL in production.** E.g. `https://taskit.example.com` |
| `TRUST_PROXY` | boolean, number, string, CSV | `1` in dev; required in prod | Express `trust proxy` setting. Use `false` for direct Node exposure, `1` for one trusted reverse-proxy hop, or a named/CIDR allowlist such as `loopback`. `true` is rejected in production. |
| `CORS_ORIGIN` | string (CSV) | *(derived from BASE_URL)* | Comma-separated list of allowed CORS origins. Defaults to `BASE_URL`; `false` if neither is set. Production origins must be explicit `https://` URLs; `*` is rejected. |
| `SMTP_HOST` | string | `''` | SMTP server hostname — seeds smtp_settings row on first run |
| `SMTP_PORT` | integer | `587` | SMTP port |
| `SMTP_SECURE` | `'true'` \| other | `false` | Use TLS (port 465) if `'true'`; use STARTTLS otherwise |
| `SMTP_USER` | string | `''` | SMTP authentication username |
| `SMTP_PASS` | string | `''` | SMTP authentication password |
| `SMTP_FROM` | string | *(SMTP_USER)* | From address for outgoing email |
| `SMTP_DEFAULT_FROM` | string | `noreply@taskit.jahosi.co.uk` | Fallback `From` when smtp_settings has no `from_addr` |
| `VAPID_PUBLIC_KEY` | string | `''` | VAPID public key for Web Push. Generate once with `npx web-push generate-vapid-keys`. If empty, push notifications are disabled. |
| `VAPID_PRIVATE_KEY` | string | `''` | VAPID private key for Web Push. Must match `VAPID_PUBLIC_KEY`. |
| `VAPID_SUBJECT` | string | `mailto:admin@<BASE_URL host>` | Contact URI embedded in push requests; falls back to `mailto:admin@localhost` when `BASE_URL` is unset. |
| `TURNSTILE_SITE_KEY` | string | `''` | Cloudflare Turnstile CAPTCHA site key. Leave unset to disable registration CAPTCHA. |
| `TURNSTILE_SECRET_KEY` | string | `''` | Cloudflare Turnstile CAPTCHA secret key. Required with `TURNSTILE_SITE_KEY` to enable CAPTCHA verification. |

When `NODE_ENV=production`, `server/src/config.ts` performs a startup readiness check before Express starts. It fails fast when `JWT_SECRET`, `BASE_URL`, `TRUST_PROXY`, or `DB_ENCRYPTION_KEY` are missing, when `BASE_URL` / CORS origins are not HTTPS, when `CORS_ORIGIN=*`, when `TRUST_PROXY=true`, or when paired settings such as SMTP credentials, VAPID keys, or Turnstile keys are only partially configured.

**Exported constants from `config.ts`:**

| Export | Type | Source |
|---|---|---|
| `JWT_SECRET` | `string` | `process.env.JWT_SECRET` |
| `PORT` | `number` | `process.env.PORT` |
| `DB_PATH` | `string \| undefined` | `process.env.DB_PATH` |
| `DB_ENCRYPTION_KEY` | `string \| undefined` | `process.env.DB_ENCRYPTION_KEY` |
| `MAX_LOGIN_ATTEMPTS` | `number` | `process.env.MAX_LOGIN_ATTEMPTS` |
| `LOCKOUT_MINUTES` | `number` | `process.env.LOCKOUT_MINUTES` |
| `ADMIN_EMAIL` | `string \| null` | `process.env.ADMIN_EMAIL` |
| `APP_VERSION` | `string` | `package.json.version` |
| `BASE_URL` | `string \| null` | `process.env.BASE_URL` (trailing `/` stripped) |
| `TRUST_PROXY` | `boolean \| number \| string \| string[]` | Parsed from `process.env.TRUST_PROXY` |
| `CORS_ORIGIN` | `string \| string[] \| false` | Derived (see above) |
| `SMTP` | `object` | `{ host, port, secure, user, pass, from }` |
| `VAPID` | `object` | `{ publicKey, privateKey, subject }` — empty strings when not configured |
| `TURNSTILE_SITE_KEY` | `string` | `process.env.TURNSTILE_SITE_KEY` — empty if unset |
| `TURNSTILE_SECRET_KEY` | `string` | `process.env.TURNSTILE_SECRET_KEY` — empty if unset |

---

## 4. Database Schema

**Engine:** `better-sqlite3-multiple-ciphers` (SQLite 3 + SQLCipher)  
**Default path:** `server/taskit.db`  
**Pragmas set at startup:** `journal_mode = WAL`, `foreign_keys = ON`  
**Key type convention:** All primary keys are UUID (TEXT) except `smtp_settings.id` (INTEGER = 1, singleton), `turnstile_settings.id` (INTEGER: 1 = TaskIt/Jahosi, 2 = TaskWhack), `site_settings.key` (TEXT, keyed by setting name), and junction table composite PKs.
**Timestamp convention:** All `*_at` columns store Unix milliseconds (JavaScript `Date.now()`).

---

### 4.1 Core Tables

#### `users`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `username` | TEXT UNIQUE NOT NULL | Max 50 chars |
| `email` | TEXT UNIQUE NOT NULL | Normalised to lowercase |
| `password_hash` | TEXT NOT NULL | bcryptjs, 10 rounds |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `role` | TEXT NOT NULL DEFAULT `'user'` | `'user'` or `'admin'` (migration) |
| `failed_logins` | INTEGER NOT NULL DEFAULT 0 | Reset on successful login (migration) |
| `locked_until` | INTEGER | Epoch ms; NULL = not locked (migration) |
| `email_verified` | INTEGER NOT NULL DEFAULT 1 | 0 = unverified; new registrations start at 0; default 1 for legacy rows (migration) |
| `locale` | TEXT NOT NULL DEFAULT `'en-GB'` | BCP-47 tag for date/time formatting (migration) |
| `last_active_at` | INTEGER | Updated at most once/day by authMiddleware (migration) |
| `ics_token` | TEXT | 64-char hex secret for the ICS calendar feed (migration) |
| `gamification_enabled` | INTEGER NOT NULL DEFAULT 1 | Enabled initially; user can disable from Profile. Existing installations migrate once to enabled. |
| `gamification_notice_seen` | INTEGER NOT NULL DEFAULT 0 | Remembers the first-reward opt-out note across devices |
| `two_factor_enabled` | INTEGER NOT NULL DEFAULT 1 | Controls the email OTP step of password login |
| `freeze_credits` | INTEGER NOT NULL DEFAULT 0 | Streak-freeze currency (migration) |
| `friend_key` | TEXT | CamelCase two-word pair e.g. `BraveOcean` (migration) |
| `arcade_tokens` | INTEGER NOT NULL DEFAULT 0 | Arcade Token balance — spendable to play mini-games (migration) |
| `daily_play_minutes` | INTEGER NOT NULL DEFAULT 5 | Digital-wellbeing daily arcade play limit in minutes (1–180) (migration) |
| `arcade_pseudonym` | TEXT | Anonymous arcade high-score display name, distinct from account username/email (migration) |
| `notification_preferences` | TEXT NOT NULL | JSON string storing default email/popup reminder flags for new tasks (migration) |
| `push_reminder_time` | TEXT NOT NULL DEFAULT `'09:00'` | Preferred local delivery time for background push reminders (`HH:MM`, 24-hour) (migration) |
| `push_time_zone` | TEXT | IANA timezone for the saved push reminder time, e.g. `Europe/London` (migration) |

#### `groups`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `name` | TEXT NOT NULL | Group display name |
| `shared_key` | TEXT UNIQUE NOT NULL | Auto-generated word+3digits e.g. `brave123` |
| `created_by` | TEXT NOT NULL | FK → users.id |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `invite_name` | TEXT NOT NULL DEFAULT `''` | Auto-generated CamelCase pair e.g. `BoldAntelope` (migration) |
| `gamification_enhanced` | INTEGER NOT NULL DEFAULT 0 | Enables per-task XP multiplier feature (migration) |

#### `group_members`
| Column | Type | Notes |
|---|---|---|
| `group_id` | TEXT NOT NULL | FK → groups.id |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `role` | TEXT NOT NULL DEFAULT `'member'` | `'admin'` or `'member'` |
| `joined_at` | INTEGER NOT NULL | Unix ms |
| `xp_share` | INTEGER NOT NULL DEFAULT 1 | Per-membership XP sharing preference (migration) |
| PK | (`group_id`, `user_id`) | |

#### `task_types`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `name` | TEXT NOT NULL | e.g. `Urgent`, `Routine`, `Hobby` |
| `group_id` | TEXT | NULL = global default type; FK → groups.id for group-specific types |
| `created_by` | TEXT | NULL for system defaults |
| `created_at` | INTEGER NOT NULL | Unix ms |

**Default seeded types (group_id = NULL):**  
`Urgent`, `Routine`, `Hobby`, `Household`, `Kids`, `Financial`, `Vehicle`, `Leisure`

#### `tasks`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `title` | TEXT NOT NULL | Max no DB limit (UI typically 200 chars) |
| `details` | TEXT | Optional long-form description |
| `type_id` | TEXT NOT NULL | FK → task_types.id |
| `status` | TEXT NOT NULL DEFAULT `'not_started'` | One of: `not_started`, `started`, `complete` |
| `created_by` | TEXT NOT NULL | FK → users.id |
| `group_id` | TEXT | NULL = personal task; FK → groups.id |
| `archived` | INTEGER NOT NULL DEFAULT 0 | Soft-delete flag (0 or 1) |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `updated_at` | INTEGER NOT NULL | Unix ms — updated on every PATCH |
| `due_date` | INTEGER | Optional deadline (Unix ms) (migration) |
| `recur_interval` | INTEGER | NULL = non-recurring; number of units (migration) |
| `recur_unit` | TEXT | `days`, `weeks`, `months`, `years` (migration) |
| `notify_email` | INTEGER NOT NULL DEFAULT 1 | Master email notification switch (migration) |
| `notify_7day` | INTEGER NOT NULL DEFAULT 1 | Email 7-day reminder (migration) |
| `notify_1day` | INTEGER NOT NULL DEFAULT 1 | Email 1-day reminder (migration) |
| `notify_overdue` | INTEGER NOT NULL DEFAULT 0 | Legacy column (kept for schema compat, unused) (migration) |
| `notify_onday` | INTEGER NOT NULL DEFAULT 1 | Email on-day reminder (migration) |
| `notify_popup_7day` | INTEGER NOT NULL DEFAULT 0 | Browser push 7-day (migration) |
| `notify_popup_1day` | INTEGER NOT NULL DEFAULT 0 | Browser push 1-day (migration) |
| `notify_popup_onday` | INTEGER NOT NULL DEFAULT 0 | Browser push on-day (migration) |
| `completed_at` | INTEGER | Timestamp when status → 'complete' (migration) |
| `completed_by` | TEXT | user.id who completed (migration) |
| `streak_current` | INTEGER NOT NULL DEFAULT 0 | Current consecutive on-time count (migration) |
| `streak_longest` | INTEGER NOT NULL DEFAULT 0 | All-time best streak for this recurrence chain (migration) |
| `streak_frozen` | INTEGER NOT NULL DEFAULT 0 | 1 = Freeze credit applied, absorbs next miss (migration) |
| `xp_multiplier` | REAL NOT NULL DEFAULT 1.0 | XP award multiplier (group gamification-enhanced only) (migration) |
| `original_due_date` | INTEGER | Immutable snapshot of the due date set at task creation — used for anti-farming XP guard (migration) |
| `xp_claimed` | INTEGER NOT NULL DEFAULT 0 | 1 once XP has been awarded for this task; prevents re-award on edits (migration) |
| `is_sporadic` | INTEGER NOT NULL DEFAULT 0 | 1 = sporadic (maintenance) task; excluded from active task list ordering (migration) |
| `last_completed_at` | INTEGER | Epoch ms of the most recent sporadic completion (migration) |
| `is_long_term_goal` | INTEGER NOT NULL DEFAULT 0 | 1 = long-term goal; excluded from the main active task list until converted (migration) |
| `started_at` | INTEGER | Epoch ms when the task was last set to 'started'; cleared on complete/not_started (migration) |
| `time_limit_expires_at` | INTEGER | Epoch ms deadline for the sprint timer; NULL when no timer is active; cleared on complete/not_started (migration) |

#### `task_assignees`
| Column | Type | Notes |
|---|---|---|
| `task_id` | TEXT NOT NULL | FK → tasks.id |
| `user_id` | TEXT NOT NULL | FK → users.id |
| PK | (`task_id`, `user_id`) | |

---

### 4.2 Authentication & Security Tables

#### `otp_tokens`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID — also used as `sessionId` in login flow |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `code` | TEXT NOT NULL | SHA-256 hex of the 6-digit OTP (never stored plaintext) |
| `expires_at` | INTEGER NOT NULL | 10 minutes from creation (Unix ms) |
| `used` | INTEGER NOT NULL DEFAULT 0 | 1 after verified |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `magic_tokens`
| Column | Type | Notes |
|---|---|---|
| `token` | TEXT PK | 32-byte cryptographically random hex (64 chars) |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `expires_at` | INTEGER NOT NULL | 15 minutes from creation (Unix ms) |
| `used` | INTEGER NOT NULL DEFAULT 0 | 1 after consumed |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `purpose` | TEXT NOT NULL DEFAULT `'login'` | `'login'`, `'verify'`, or `'reset'` (migration) |

---

### 4.3 Social & Moderation Tables

#### `user_reports`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `reporter_id` | TEXT NOT NULL | FK → users.id |
| `reported_id` | TEXT NOT NULL | FK → users.id |
| `reason` | TEXT | Optional free text |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `resolved` | INTEGER NOT NULL DEFAULT 0 | Admin toggles to 1 |

#### `user_blocks`
| Column | Type | Notes |
|---|---|---|
| `blocker_id` | TEXT NOT NULL | FK → users.id |
| `blocked_id` | TEXT NOT NULL | FK → users.id |
| `created_at` | INTEGER NOT NULL | Unix ms |
| PK | (`blocker_id`, `blocked_id`) | |

#### `user_friends`
| Column | Type | Notes |
|---|---|---|
| `user_id` | TEXT NOT NULL | FK → users.id |
| `friend_id` | TEXT NOT NULL | FK → users.id |
| `created_at` | INTEGER NOT NULL | Unix ms |
| PK | (`user_id`, `friend_id`) | Both directions (A,B) and (B,A) are stored |

#### `friend_invites`
| Column | Type | Notes |
|---|---|---|
| `token` | TEXT PK | 32-byte random hex |
| `user_id` | TEXT NOT NULL | FK → users.id (sender) |
| `expires_at` | INTEGER NOT NULL | 7 days from creation |
| `used` | INTEGER NOT NULL DEFAULT 0 | 1 after accepted |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `group_invites`
| Column | Type | Notes |
|---|---|---|
| `token` | TEXT PK | 32-byte random hex |
| `group_id` | TEXT NOT NULL | FK → groups.id |
| `invited_email` | TEXT | Optional email lock — if set, only that email can accept |
| `multi_use` | INTEGER NOT NULL DEFAULT 0 | 1 = reusable link (e.g. QR code) |
| `created_by` | TEXT NOT NULL | FK → users.id |
| `expires_at` | INTEGER NOT NULL | 7 days from creation |
| `used` | INTEGER NOT NULL DEFAULT 0 | 1 after single-use acceptance or revocation; revoked multi-use links are rejected too |
| `created_at` | INTEGER NOT NULL | Unix ms |

---

#### `group_friend_invites` (introduced in 1.26.5)

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID; account-bound, not a bearer invite link |
| `group_id` | TEXT NOT NULL | FK groups.id, ON DELETE CASCADE |
| `invited_user_id` | TEXT NOT NULL | FK users.id, ON DELETE CASCADE |
| `created_by` | TEXT NOT NULL | FK users.id, ON DELETE CASCADE |
| `status` | TEXT NOT NULL | pending, accepted, refused, expired, cancelled |
| `created_at`, `expires_at` | INTEGER NOT NULL | Unix ms; seven-day lifetime |
| `responded_at` | INTEGER | Resolution timestamp |

Created automatically on startup for new and existing databases. A partial unique index permits only one pending invite per group/recipient; a recipient/status index supports Alerts. `services/group-invitations.ts` expires pending invitations and cancels those whose inviter lost admin status, whose friendship ended, whose recipient joined another way, or whose participants blocked each other. Block/unfriend/demotion mutations also refresh this state immediately. Terminal states are retained until related account/group deletion.

### 4.4 Gamification Tables

#### `user_skills`
| Column | Type | Notes |
|---|---|---|
| `user_id` | TEXT NOT NULL | FK → users.id |
| `skill_name` | TEXT NOT NULL | Mirrors `task_types.name` for task-completion XP; `'Activity'` for event XP |
| `xp` | INTEGER NOT NULL DEFAULT 0 | Cumulative XP for this skill |
| `level` | INTEGER NOT NULL DEFAULT 1 | Derived from `xp` using `computeLevel()` |
| PK | (`user_id`, `skill_name`) | |

#### `achievements`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | Same as `key` (deterministic) |
| `key` | TEXT UNIQUE NOT NULL | Machine-readable identifier (see §14.2) |
| `name` | TEXT NOT NULL | Display name |
| `description` | TEXT NOT NULL | Unlock condition text |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `user_achievements`
| Column | Type | Notes |
|---|---|---|
| `user_id` | TEXT NOT NULL | FK → users.id |
| `achievement_id` | TEXT NOT NULL | FK → achievements.id |
| `unlocked_at` | INTEGER NOT NULL | Unix ms when first unlocked |
| PK | (`user_id`, `achievement_id`) | |

#### `xp_events`
| Column | Type | Notes |
|---|---|---|
| `key` | TEXT PK | Machine-readable event key (see §14.1) |
| `name` | TEXT NOT NULL | Admin display name |
| `description` | TEXT NOT NULL | Description of when XP is awarded |
| `xp_value` | INTEGER NOT NULL DEFAULT 0 | Admin-configurable XP amount |
| `enabled` | INTEGER NOT NULL DEFAULT 1 | 0 = disabled, events award 0 XP |
| `updated_at` | INTEGER NOT NULL DEFAULT 0 | Unix ms of last admin update |

#### `item_categories`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `name` | TEXT NOT NULL | Display name for the category (e.g. `Animals`, `Vehicles`) |
| `archived` | INTEGER NOT NULL DEFAULT 0 | Soft-delete flag — archived categories and their items are hidden from players |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `collectibles`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `name` | TEXT NOT NULL | Display name of the collectible item |
| `description` | TEXT | Optional flavour text |
| `category_id` | TEXT NOT NULL | FK → item_categories.id |
| `rarity` | TEXT NOT NULL | One of: `common`, `rare`, `epic` |
| `icon_filename` | TEXT | Optional filename of a PNG in `public/collectables/` that replaces the rarity emoji in the UI. Only bare filenames are stored; validated server-side to prevent path traversal. |
| `archived` | INTEGER NOT NULL DEFAULT 0 | Soft-delete flag — archived items are excluded from loot drops and the catalogue |
| `created_at` | INTEGER NOT NULL | Unix ms |

**Drop probability by rarity:**
| Rarity | Weight | Effective chance* |
|---|---|---|
| `common` | 70 | 70% of drops |
| `rare` | 25 | 25% of drops |
| `epic` | 5 | 5% of drops |

*Once a drop is rolled (see §14 Loot Drop Engine), the rarity tier is chosen with these weights.

#### `user_inventory`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `collectible_id` | TEXT NOT NULL | FK → collectibles.id |
| `acquired_at` | INTEGER NOT NULL | Unix ms when the item was claimed |

---

### 4.5 Communication & Messaging Tables

#### `smtp_settings`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK CHECK(id=1) | Singleton row — always id=1 |
| `host` | TEXT NOT NULL DEFAULT `''` | SMTP server hostname |
| `port` | INTEGER NOT NULL DEFAULT 587 | SMTP port |
| `secure` | INTEGER NOT NULL DEFAULT 0 | 1 = TLS, 0 = STARTTLS |
| `username` | TEXT NOT NULL DEFAULT `''` | SMTP auth username |
| `pass` | TEXT NOT NULL DEFAULT `''` | SMTP auth password (stored plaintext in DB) |
| `from_addr` | TEXT NOT NULL DEFAULT `''` | From address for outbound mail |
| `enabled` | INTEGER NOT NULL DEFAULT 0 | 0 = mail disabled globally |
| `updated_at` | INTEGER NOT NULL DEFAULT 0 | Unix ms |

#### `turnstile_settings`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | 1 = TaskIt/Jahosi; 2 = TaskWhack (both hostnames) |
| `site_key` | TEXT NOT NULL DEFAULT `''` | Cloudflare Turnstile site key for CAPTCHA widget |
| `secret_key` | TEXT NOT NULL DEFAULT `''` | Cloudflare Turnstile secret key for server-side verification |
| `enabled` | INTEGER NOT NULL DEFAULT 0 | 0 = CAPTCHA disabled; 1 = enforced on registration |
| `updated_at` | INTEGER NOT NULL DEFAULT 0 | Unix ms when settings were last modified |

**Note:** The `secret_key` is never exposed to the client. Only `site_key` and `enabled` are returned by the public `/api/auth/turnstile` endpoint. Server-side verification always uses the secret key directly from the database.

The automatic singleton migration preserves every existing TaskIt value in row 1. Row 2 starts with the supplied TaskWhack public key and no inherited secret; registration fails closed until that secret is entered or its CAPTCHA is explicitly disabled. Admin reads expose only whether a secret exists. Environment values seed missing rows only.

#### `alexa_settings`

Singleton row `id=1`, created automatically with Alexa disabled. No `ALEXA_*` environment values are read.

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK CHECK (id = 1) | Singleton |
| `enabled` | INTEGER NOT NULL DEFAULT 0 | Explicit integration enable switch |
| `skill_id` | TEXT NOT NULL DEFAULT `''` | Amazon skill ID used by SDK verification |
| `client_id` | TEXT NOT NULL DEFAULT `'taskwhack-alexa'` | OAuth client identifier |
| `client_secret` | TEXT NOT NULL DEFAULT `''` | Omitted from routine settings responses; revealed only through the separate admin-only endpoint; covered by configured whole-database encryption and encrypted database backups |
| `redirect_uris` | TEXT NOT NULL DEFAULT `'[]'` | JSON array of up to ten exact HTTPS OAuth callback URLs |
| `updated_at` | INTEGER NOT NULL DEFAULT 0 | Last saved Unix milliseconds |

Managed through **Admin → Superuser → Alexa**. `services/alexa-settings.ts` validates and saves settings transactionally. Blank secrets retain the current value. Skill/client identity changes revoke existing Alexa grants and cached responses; redirect changes clear pending requests and codes. The skill router is mounted before body parsers and selects the current saved skill ID on each request; signature and timestamp checks stay enabled. Configuration changes and database restores require no restart.

The existing `alexa_link_requests`, `alexa_oauth_codes`, `alexa_oauth_grants` and `alexa_requests` tables continue to store linking state, hashed OAuth credentials and delivery-deduplication data. See [Alexa integration details](docs/alexa-integration.md).

Alexa date changes (Prompt 06) use the shared `deferTask` operation and account/session-owned date drafts/pending confirmations. Account zone/local day, current access and a task revision including original date/recurrence/timer state are checked again immediately before commit. `alexa-rescheduling.ts` provides calendar-day calculations, strict single-day resolution and preservation of local due-time seconds/milliseconds through the existing DST conversion. Both details and the saved filtered list are rebuilt after a save; audit notes and recurrence anchors remain under the existing operation. No Amazon reminder is updated.

Alexa sporadic tasks (Prompt 07) use the new shared `readSporadicTasks` (the web query/order is unchanged), bounded authorized `readSporadicHistory` (supported by `task_history_task_action_time` on task/action/timestamp/id), and existing `completeSporadicTask` for repeatable completion effects. Task revisions include `last_completed_at` and `completed_sporadic` event count so simultaneous actions against one revision cannot both reward; a new confirmed action after a completion remains legitimate. Dialogue state includes a separate sporadic detail/history view with stable event snapshots and bounded paging. The current invocation is `jahosi taskwhack`; both English models include date/sporadic intents. Those historical Prompts 06/07 did not include goal browsing or background reconciliation; current 2.2.1 additions are documented below.

Alexa task notes (Prompt 08) use shared `readTaskNotePage` and `appendTaskNote`. The web retains its full-history response and 5,000-character validation; Alexa additions use a documented 300 UTF-16-unit limit with full escaped preview and explicit confirmation. Invalid, oversized or ambiguous dictation disarms prior confirmation. Author, timestamp and achievements remain in the shared transaction. `task_notes_task_time` supports one-note queries ordered by `(created_at,id)`; fixed cursor directions avoid loading an entire history. Long notes split losslessly into bounded escaped-SSML fragments (1,100-character content budget), with Next/Previous/Repeat/Back and a distinct next-note skip. Legacy XML-invalid characters become replacement characters for presentation only; new voice drafts reject invalid XML characters. Account/session state stores the cursor, part and note-content revision; reads/resume and confirmations recheck target access/revision, and changed/deleted notes invalidate stale views. Request claims, consumed pending actions and presentation tokens prevent retries. Notes are separate from descriptions and require explicit reading. Notes/Add note, scrolling and confirmation share voice operations on authorised ordinary, closed, sporadic and goal parents without reopening them. Six-topic help includes note examples and aliases. Shared-device disclosure and temporary draft/spoken-content retention are documented.

Alexa ordinary-task start uses the shared `changeTaskStatus` / `transitionTaskStatus` operations. Named, stable current-page ordinal and selected-task flows create an account/session-bound `startTask` pending action and require confirmation. Exact optional limits are 5, 10, 15 or 60 minutes. Immediate account/access/revision checks and retry claims guard each write. Already started targets retain their clock/limit, including concurrent web starts; Alexa does not reopen closed tasks or start dedicated task categories. Task reads and revision snapshots include `started_at` and `time_limit_expires_at`; Echo Show details render their persisted status, duration and expiry state. No Amazon timer or new permission is involved. See [Prompt 05 validation](outputs/alexa-prompt05/validation.md) for local tests, successful combined development build 10 and GB/US text profiling; backend deployment/device acceptance remain outstanding.

`alexa_link_diagnostics` stores only an auto-incrementing `id`, `created_at` timestamp and fixed `reason` code. Up to forty events from the last twenty-four hours are shown in Admin → Superuser → Alexa. `services/alexa-link-diagnostics.ts` maps codes to safe troubleshooting text; request data, user identifiers, credentials and token/code values are never recorded. Diagnostic failures do not interrupt OAuth. `GET /api/admin/alexa` and successful settings saves include these admin-only diagnostics; token endpoints continue to return standard OAuth error codes.

#### `site_settings`
| Column | Type | Notes |
|---|---|---|
| `key` | TEXT PK | Setting identifier (e.g. `'arcade_daily_play_minutes'`) |
| `value` | TEXT NOT NULL | Stored as text; cast to the appropriate type in application code |

Seeded on first run:
| Key | Default | Description |
|---|---|---|
| `arcade_daily_play_minutes` | `'5'` | Global daily arcade play limit (minutes). Applied to all users. Admin-editable via `PUT /api/admin/arcade-settings`. |
| `collectible_drop_sensitivity` | `'2'` | Multiplier applied to collectible loot-drop probability. Admin-editable via `PUT /api/admin/arcade-settings`; valid range is 0.1–5. Default `2` doubles the original drop sensitivity. |

#### `arcade_games`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID for the admin registration |
| `achievement_key` | TEXT UNIQUE NOT NULL | Achievement card/slot where the game is displayed |
| `title` | TEXT NOT NULL | Display title in Progress and Arcade overlay |
| `subtitle` | TEXT NOT NULL | Overlay subtitle |
| `icon` | TEXT NOT NULL | Short text/emoji for the Arcade header |
| `game_id` | TEXT UNIQUE NOT NULL | Must match `window.TaskItArcade.register({ gameId })` |
| `script_path` | TEXT NULL | Safe `/js/...js` path selected by admin |
| `sort_order` | INTEGER NOT NULL DEFAULT 0 | Unlock order for enabled games |
| `enabled` | INTEGER NOT NULL DEFAULT 1 | 1 = visible in user arcade catalogue |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `updated_at` | INTEGER NOT NULL | Unix ms; used for dynamic script cache busting |

The table is seeded with the four implemented games and disabled placeholder slots. `INSERT OR IGNORE` preserves later admin edits.

#### `arcade_high_scores`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID score row |
| `user_id` | TEXT NOT NULL | Private FK → users.id; never returned publicly |
| `game_id` | TEXT NOT NULL | Matches `arcade_games.game_id` |
| `score` | INTEGER NOT NULL | Integer score, validated server-side as 0–1,000,000,000 |
| `pseudonym` | TEXT NOT NULL | Snapshot of the user's anonymous arcade name at submit time |
| `created_at` | INTEGER NOT NULL | Unix ms |

Indexed by `(game_id, score DESC, created_at ASC)` so public top-score reads are fast and deterministic.

#### `task_reminders_sent`
| Column | Type | Notes |
|---|---|---|
| `task_id` | TEXT NOT NULL | FK → tasks.id |
| `reminder_type` | TEXT NOT NULL | `'7_day'`, `'1_day'`, `'on_day'` |
| `sent_at` | INTEGER NOT NULL | Unix ms when sent |
| PK | (`task_id`, `reminder_type`) | Prevents duplicate sends |

#### `task_push_reminders_sent`
| Column | Type | Notes |
|---|---|---|
| `task_id` | TEXT NOT NULL | FK → tasks.id |
| `reminder_type` | TEXT NOT NULL | `'7_day'`, `'1_day'`, `'on_day'` |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `sent_at` | INTEGER NOT NULL | Unix ms when the user's push reminder was delivered |
| PK | (`task_id`, `reminder_type`, `user_id`) | Prevents duplicate per-user push sends |

### Alexa conversational verification (2.3.1)

A central command boundary withdraws incompatible pending actions/drafts while retaining only validated selection/navigation context. It runs even when a new command fails. Supported draft corrections create fresh confirmations; no-deadline/no-recurrence answers explicitly clear prior values. Reminder-time correction disarms the former time before validation; Repeat/Resume reconstruct the current reminder proposal from validated server state instead of potentially overwritten last speech. Goal Help handles completed read-only checklist items and empty goal/checklist views without suggesting unsupported writes. Reminder-management confirmations bind to the tracked link ID and version as well as task revision.

The reminder worker rechecks its version immediately after token refresh/GET and before recording failures; stale outcomes cannot disable newer cancellation work or delay a newer date job. A create response revalidates task/access/account/connection before reporting success. Known stale provider IDs are retained and cancelled through queued work when possible, otherwise reported as manual cleanup. No stale create is automatically repeated. Two adversarial suites cover user conversations and controlled provider interleavings. Read `outputs/alexa-oppositional/validation.md` for actual local results and remaining deployment/device gates.

### Alexa goals and reminder reconciliation (2.2.1)

`readLongTermGoals` extracts the website query unchanged: non-archived goals, including completed goals, ordered by creation; creator or currently assigned group member only. Alexa has dedicated goal choices/detail state, description parts and explicit checklist/note reads. Goal description changes are included in the hashed selection revision. Goal browse/detail/checklist controls do not offer mutations or fabricated progress fields.

`alexa-reminder-schema.ts` installs encrypted-user-credential, tracked-link and durable-job tables. Links store provider ID, local time/zone, region/locale, opt-in/future scope, predecessor occurrence, applied/sent fingerprints, version, event timestamp and visible result/reason. Task/access/account SQLite triggers enqueue atomically; shared `spawnNextOccurrence` carries only explicit future preferences to the actual new ID. `alexa-reminders.ts` exchanges reciprocal codes through the fixed LWA endpoint, encrypts credentials with AES-256-GCM using the existing DB protection key and refreshes them without storing envelope API tokens. Global Amazon skill credentials remain under existing DB-managed Alexa settings; normal reads omit secrets.

A startup/30-second worker claims per-link leases, reads current task/access state, GETs the captured provider ID and checks versions before PUT/DELETE. Manual edits pause sync; deletion disables future scope. Sent fingerprints reconcile successful timed-out PUTs; unknown create outcomes block blind retry. Past/nonexistent saved wall times are unschedulable. Backoff stops after six failures; authorization failures need relinking. Local task success is distinct from remote status. Profile/voice/APL provide inspect/cancel/disable. Unlink/account deletion attempts cancellation first; remaining reminders require manual cleanup after credentials disappear. Existing request signature/timestamp/skill verification is preserved for lifecycle requests, including sessionless events.

The provider disallows out-of-session creation. Each opted-in next occurrence stays `needs_session` until an explicit new Alexa request creates its reminder; no background POST or repeating-provider-schedule workaround is used. Full design, provider references and undeployed reciprocal/event setup are in [reminder synchronization](docs/alexa-reminder-synchronization.md). Current local build/test/model evidence is in `outputs/alexa-prompts09-10/validation.md`.

#### `task_notes`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `task_id` | TEXT NOT NULL | FK → tasks.id |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `note` | TEXT NOT NULL | Free text progress note |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `task_subtasks`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `task_id` | TEXT NOT NULL | FK → tasks.id |
| `title` | TEXT NOT NULL | Sub-task description, max 255 chars |
| `completed` | INTEGER NOT NULL DEFAULT 0 | 0 = pending, 1 = done |
| `completed_by` | TEXT | FK → users.id; NULL until ticked |
| `completed_at` | INTEGER | Unix ms; NULL until ticked |
| `sort_order` | INTEGER NOT NULL DEFAULT 0 | Ascending display order |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `feedback_messages`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `subject` | TEXT NOT NULL | Max 200 chars |
| `message` | TEXT NOT NULL | Max 4000 chars |
| `contact_ok` | INTEGER NOT NULL DEFAULT 0 | 1 = user consented to follow-up contact |
| `read_at` | INTEGER | NULL = unread; set when admin views |
| `created_at` | INTEGER NOT NULL | Unix ms |
| `status` | TEXT NOT NULL DEFAULT `'not_started'` | `'not_started'`, `'in_progress'`, `'completed'`, `'archived'` (migration) |

#### `user_alerts`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `message` | TEXT NOT NULL | Short notification text |
| `read_at` | INTEGER | NULL = unread |
| `created_at` | INTEGER NOT NULL | Unix ms |

#### `push_subscriptions`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `user_id` | TEXT NOT NULL | FK → users.id |
| `endpoint` | TEXT NOT NULL | Push service URL (HTTPS); unique index prevents duplicate registrations |
| `keys_p256dh` | TEXT NOT NULL | Browser-generated EC public key (base64url) |
| `keys_auth` | TEXT NOT NULL | Browser-generated auth secret (base64url) |
| `created_at` | INTEGER NOT NULL | Unix ms |

Stale rows (push service returned 410/404) are deleted automatically by the scheduler when a delivery attempt fails.

---

### 4.6 Runtime Migrations (addCol)

These `ALTER TABLE … ADD COLUMN` statements run on every server start but only take effect when the column does not yet exist:

| Table | Column | Definition |
|---|---|---|
| `users` | `role` | `TEXT NOT NULL DEFAULT 'user'` |
| `users` | `failed_logins` | `INTEGER NOT NULL DEFAULT 0` |
| `users` | `locked_until` | `INTEGER` |
| `users` | `email_verified` | `INTEGER NOT NULL DEFAULT 1` |
| `users` | `locale` | `TEXT NOT NULL DEFAULT 'en-GB'` |
| `users` | `last_active_at` | `INTEGER` |
| `users` | `ics_token` | `TEXT` |
| `users` | `gamification_enabled` | `INTEGER NOT NULL DEFAULT 1` (new databases; registration explicitly sets 1 on upgraded databases) |
| `users` | `gamification_notice_seen` | `INTEGER NOT NULL DEFAULT 0` |
| `users` | `two_factor_enabled` | `INTEGER NOT NULL DEFAULT 1` |
| `users` | `freeze_credits` | `INTEGER NOT NULL DEFAULT 0` |
| `users` | `friend_key` | `TEXT` |
| `users` | `arcade_tokens` | `INTEGER NOT NULL DEFAULT 0` |
| `users` | `daily_play_minutes` | `INTEGER NOT NULL DEFAULT 5` |
| `users` | `arcade_pseudonym` | `TEXT` |
| `tasks` | `due_date` | `INTEGER` |
| `tasks` | `recur_interval` | `INTEGER` |
| `tasks` | `recur_unit` | `TEXT` |
| `tasks` | `notify_email` | `INTEGER NOT NULL DEFAULT 1` |
| `tasks` | `notify_7day` | `INTEGER NOT NULL DEFAULT 1` |
| `tasks` | `notify_1day` | `INTEGER NOT NULL DEFAULT 1` |
| `tasks` | `notify_overdue` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `notify_onday` | `INTEGER NOT NULL DEFAULT 1` |
| `tasks` | `notify_popup_7day` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `notify_popup_1day` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `notify_popup_onday` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `completed_at` | `INTEGER` |
| `tasks` | `completed_by` | `TEXT` |
| `tasks` | `streak_current` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `streak_longest` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `streak_frozen` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `xp_multiplier` | `REAL NOT NULL DEFAULT 1.0` |
| `tasks` | `original_due_date` | `INTEGER` |
| `tasks` | `xp_claimed` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `is_sporadic` | `INTEGER NOT NULL DEFAULT 0` |
| `tasks` | `last_completed_at` | `INTEGER` |
| `tasks` | `is_long_term_goal` | `INTEGER NOT NULL DEFAULT 0` |
| `groups` | `invite_name` | `TEXT NOT NULL DEFAULT ''` |
| `groups` | `gamification_enhanced` | `INTEGER NOT NULL DEFAULT 0` |
| `group_members` | `xp_share` | `INTEGER NOT NULL DEFAULT 1` |
| `magic_tokens` | `purpose` | `TEXT NOT NULL DEFAULT 'login'` |
| `feedback_messages` | `status` | `TEXT NOT NULL DEFAULT 'not_started'` |

**Backfill logic** also runs on startup:
- Any `users` row with a NULL/empty `friend_key` gets a new generated key.
- Any `groups` row with an empty `invite_name` gets a new unique word pair.

---

### 4.7 Seeded Data

On first run (or when the relevant tables are empty):

**`task_types`** (global, `group_id = NULL`):  
`Urgent`, `Routine`, `Hobby`, `Household`, `Kids`, `Financial`, `Vehicle`, `Leisure`

**`smtp_settings`** (id=1 singleton):  
Seeded from `SMTP_*` env vars.

**`achievements`** (INSERT OR IGNORE, idempotent):  
See §14.2 for full list.

**`xp_events`** (INSERT OR IGNORE, idempotent):  
See §14.1 for full list.

---

## 5. Server — Node.js/Express

### 5.1 Entry Point (`server/src/index.ts`)

**Imports:**
- `express`, `helmet`, `fs`, `path`
- `rateLimit`, `ipKeyGenerator` from `express-rate-limit`
- `jwt` from `jsonwebtoken`
- `db` from `./db` (initialises database on import)
- `APP_VERSION`, `BASE_URL`, `CORS_ORIGIN`, `JWT_SECRET`, `PORT` from `./config`
- `startScheduler` from `./services/scheduler`
- All 8 route modules

**Key local variables:**
- `app` — Express application instance
- `generalLimiter` — 200 req / 15 min (IP-based)
- `authLimiter` — 20 req / 15 min (IP-based, applied to `/api/auth`)
- `authenticatedLimiter` — 2000 req / 15 min (per-user JWT ID, fallback to IP)
- `swContent` — Service Worker file content with `__APP_VERSION__` replaced

**Startup sequence:**
1. Import `db` → runs all schema creation, migrations, backfills, seeds
2. Configure Express (trust proxy, rate limiters, CORS, Helmet, JSON parser)
3. Register health-check: `GET /readyz`
4. Register version: `GET /api/version`
5. Register ICS feed: `GET /calendar/:token/tasks.ics`
6. Register 8 API route groups
7. Serve `/sw.js` dynamically (version-injected)
8. Serve static files from `public/`
9. SPA fallback: `GET *` → `public/index.html`
10. Call `startScheduler()`
11. `app.listen(PORT)`

---

### 5.2 Rate Limiters

| Limiter | Window | Max | Applied to | Key |
|---|---|---|---|---|
| `generalLimiter` | 15 min | 200 | Static files, ICS feed, SPA fallback | IP |
| `authLimiter` | 15 min | 20 | `/api/auth/*` | IP |
| `authenticatedLimiter` | 15 min | 2000 | All other `/api/*` routes | JWT user ID (fallback: IP) |

---

### 5.3 Middleware

| Middleware | File | Description |
|---|---|---|
| `authMiddleware` | `middleware/auth.ts` | Verifies `Authorization: Bearer <JWT>`, attaches `req.user`, updates `last_active_at` |
| `adminMiddleware` | `middleware/admin.ts` | Reads `users.role` from DB; 403 if not `'admin'` |

**`AuthPayload` interface** (extended onto `Request`):
```typescript
interface AuthPayload {
  id: string;
  username: string;
  email: string;
  role?: string;
}
```
Attached to `req.user` by `authMiddleware`.

---

### 5.4 API Route Map

| Method | Path | Auth | Rate | Handler |
|---|---|---|---|---|
| `GET` | `/readyz` | None | None | Health check |
| `GET` | `/api/version` | None | None | Returns `{ version }` |
| `GET` | `/calendar/:token/tasks.ics` | Token in URL | general | ICS feed |
| `POST` | `/api/auth/register` | None | auth | Register user |
| `POST` | `/api/auth/login` | None | auth | Password + OTP step 1 |
| `POST` | `/api/auth/verify-otp` | None | auth | OTP step 2 → JWT |
| `POST` | `/api/auth/magic-link` | None | auth | Request magic link |
| `GET` | `/api/auth/magic-link/verify` | None | auth | Consume magic link → JWT |
| `POST` | `/api/auth/forgot-password` | None | auth | Request password reset |
| `POST` | `/api/auth/reset-password` | None | auth | Consume reset token |
| `GET` | `/api/tasks` | JWT | authed | List tasks (filtered; excludes sporadic and long-term goals) |
| `POST` | `/api/tasks` | JWT | authed | Create task |
| `GET` | `/api/tasks/sporadic` | JWT | authed | List sporadic (maintenance) tasks |
| `POST` | `/api/tasks/create-sporadic` | JWT | authed | Create sporadic task |
| `PUT` | `/api/tasks/:id/complete-sporadic` | JWT | authed | Mark sporadic task done (resets status, stamps last_completed_at) |
| `GET` | `/api/tasks/long-term-goals` | JWT | authed | List long-term goals |
| `POST` | `/api/tasks/create-long-term-goal` | JWT | authed | Create long-term goal |
| `PATCH` | `/api/tasks/:id` | JWT | authed | Update task fields (supports `isLongTermGoal` to convert goal → task) |
| `PATCH` | `/api/tasks/:id/status` | JWT | authed | Change task status (triggers gamification on complete) |
| `PATCH` | `/api/tasks/:id/archive` | JWT | authed | Toggle archive flag |
| `PATCH` | `/api/tasks/:id/defer` | JWT | authed | Change due date |
| `PATCH` | `/api/tasks/:id/fast-forward` | JWT | authed | Advance recurring task's due date |
| `DELETE` | `/api/tasks/:id` | JWT | authed | Delete task (spawns next recurrence if recurring) |
| `GET` | `/api/tasks/:id/notes` | JWT | authed | List task notes |
| `POST` | `/api/tasks/:id/notes` | JWT | authed | Add progress note |
| `GET` | `/api/tasks/:id/subtasks` | JWT | authed | List sub-tasks for a task |
| `POST` | `/api/tasks/:id/subtasks` | JWT | authed | Create a sub-task |
| `PATCH` | `/api/tasks/:id/subtasks/:subId` | JWT | authed | Update sub-task (title and/or completed); sets parent to 'started' on first tick; awards XP |
| `DELETE` | `/api/tasks/:id/subtasks/:subId` | JWT | authed | Delete a sub-task |
| `GET` | `/api/groups` | JWT | authed | List user's groups |
| `POST` | `/api/groups` | JWT | authed | Create group |
| `GET` | `/api/groups/invite/:token` | None | authed | Look up invite info |
| `PATCH` | `/api/groups/:id/name` | JWT | authed | Rename group |
| `DELETE` | `/api/groups/:id` | JWT | authed | Delete group |
| `GET` | `/api/groups/:id/members` | JWT | authed | List group members |
| `POST` | `/api/groups/join` | JWT | authed | Join by invite name + shared key |
| `POST` | `/api/groups/:id/invite` | JWT | authed | Generate invite token |
| `POST` | `/api/groups/:id/friend-invites` | JWT | authed | Invite friend by username (admin) |
| `GET` | `/api/groups/:id/qr` | JWT | authed | Generate QR code invite |
| `POST` | `/api/groups/friend-invites/:inviteId/respond` | JWT | authed | Recipient accepts or refuses |
| `DELETE` | `/api/groups/:id/members/:userId` | JWT | authed | Admin removal or self leave (`me`) |
| `POST` | `/api/groups/invite/:token/accept` | JWT | authed | Accept invite token |
| `PATCH` | `/api/groups/:id/members/:userId/role` | JWT | authed | Change member role |
| `PATCH` | `/api/groups/:id/gamification-enhanced` | JWT | authed | Toggle group gamification enhanced |
| `PATCH` | `/api/groups/:id/members/me/xp-share` | JWT | authed | Toggle XP share for self |
| `GET` | `/api/task-types` | JWT | authed | List task types |
| `POST` | `/api/task-types` | JWT | authed | Create task type |
| `DELETE` | `/api/task-types/:id` | JWT | authed | Delete task type |
| `PATCH` | `/api/users/me/locale` | JWT | authed | Update locale |
| `GET` | `/api/users/me/two-factor` | JWT | authed | Read email two-factor preference |
| `PATCH` | `/api/users/me/two-factor` | JWT | authed | Change email two-factor preference; requires current password |
| `GET` | `/api/users/me/notification-preferences` | JWT | authed | Get default reminder flags plus preferred local push time/timezone |
| `PATCH` | `/api/users/me/notification-preferences` | JWT | authed | Update default reminder flags plus preferred local push time/timezone |
| `PATCH` | `/api/users/me/password` | JWT | authed | Change password |
| `DELETE` | `/api/users/me` | JWT | authed | Delete own account (cascade) |
| `POST` | `/api/users/:id/report` | JWT | authed | Report a user |
| `POST` | `/api/users/:id/block` | JWT | authed | Block a user |
| `DELETE` | `/api/users/:id/block` | JWT | authed | Unblock a user |
| `GET` | `/api/users/blocks` | JWT | authed | List blocked users |
| `POST` | `/api/users/me/feedback` | JWT | authed | Submit feedback |
| `GET` | `/api/users/me/alerts` | JWT | authed | List user alerts (max 50) |
| `PATCH` | `/api/users/me/alerts/:id/read` | JWT | authed | Mark alert as read |
| `GET` | `/api/users/me/ics-token` | JWT | authed | Get/create ICS token |
| `POST` | `/api/users/me/ics-token/rotate` | JWT | authed | Rotate ICS token |
| `GET` | `/api/gamification/profile` | JWT | authed | Full gamification profile |
| `PATCH` | `/api/gamification/opt-in` | JWT | authed | Enable/disable gamification |
| `POST` | `/api/gamification/notice-seen` | JWT | authed | Persist first-reward note acknowledgement |
| `GET` | `/api/gamification/achievements` | JWT | authed | Achievements catalogue with unlock status |
| `GET` | `/api/gamification/streaks` | JWT | authed | All recurring task streaks |
| `GET` | `/api/gamification/leaderboard/group/:groupId` | JWT | authed | Group XP leaderboard |
| `GET` | `/api/gamification/leaderboard/friends` | JWT | authed | Friends XP leaderboard |
| `POST` | `/api/gamification/streaks/:taskId/freeze` | JWT | authed | Apply streak freeze |
| `GET` | `/api/gamification/catalogue` | JWT | authed | Full active collectibles catalogue |
| `GET` | `/api/gamification/inventory` | JWT | authed | Authenticated user's owned collectible inventory |
| `GET` | `/api/gamification/inventory/pending` | JWT | authed | Recover the current pending drop as `{ drop }` (null when absent); no-store response |
| `POST` | `/api/gamification/inventory/claim` | JWT | authed | Claim pending loot drop → persisted to inventory |
| `POST` | `/api/gamification/inventory/recycle` | JWT | authed | Discard pending drop for XP consolation bonus |
| `PATCH` | `/api/gamification/arcade/daily-limit` | JWT | authed | Set daily arcade play limit (minutes) |
| `POST` | `/api/gamification/arcade/spend-token` | JWT | authed | Atomically deduct 1 arcade token |
| `PUT/PATCH/POST` | `/api/gamification/arcade/pseudonym` | JWT | gamification enabled | Set anonymous arcade display name |
| `POST` | `/api/gamification/arcade/high-scores` | JWT | gamification enabled + pseudonym | Submit anonymous game score |
| `GET` | `/api/gamification/arcade/high-scores/:gameId` | JWT | authed | Top 20 anonymous scores for enabled game |
| `GET` | `/api/friends` | JWT | authed | List friends |
| `DELETE` | `/api/friends/:friendId` | JWT | authed | Remove friend |
| `GET` | `/api/friends/my-key` | JWT | authed | Get own friend key |
| `POST` | `/api/friends/add-by-key` | JWT | authed | Add friend by username+key |
| `POST` | `/api/friends/invite` | JWT | authed | Generate friend invite link |
| `GET` | `/api/friends/invite/:token` | None | authed | Look up invite sender |
| `POST` | `/api/friends/invite/:token/accept` | JWT | authed | Accept friend invite |
| `GET` | `/api/admin/smtp` | JWT+Admin | authed | Get SMTP settings |
| `PUT` | `/api/admin/smtp` | JWT+Admin | authed | Update SMTP settings |
| `GET` | `/api/admin/users` | JWT+Admin | authed | List all users ordered by `last_active_at DESC`, with never-seen users last |
| `GET` | `/api/admin/locked` | JWT+Admin | authed | List locked accounts |
| `POST` | `/api/admin/users/:id/unlock` | JWT+Admin | authed | Unlock account |
| `PUT` | `/api/admin/users/:id/role` | JWT+Admin | authed | Change user role |
| `GET` | `/api/admin/reports` | JWT+Admin | authed | List user reports |
| `PUT` | `/api/admin/reports/:id/resolve` | JWT+Admin | authed | Resolve report |
| `GET` | `/api/admin/stats` | JWT+Admin | authed | Dashboard stats |
| `GET` | `/api/admin/feedback` | JWT+Admin | authed | List feedback messages |
| `PUT` | `/api/admin/feedback/:id/read` | JWT+Admin | authed | Mark feedback as read |
| `PATCH` | `/api/admin/feedback/:id/status` | JWT+Admin | authed | Update feedback status |
| `POST` | `/api/admin/feedback/:id/reply` | JWT+Admin | authed | Reply to feedback (creates user_alert) |
| `GET` | `/api/admin/xp-events` | JWT+Admin | authed | List XP event catalogue |
| `PATCH` | `/api/admin/xp-events/:key` | JWT+Admin | authed | Update XP event value/enabled |
| `GET` | `/api/admin/collectible-categories` | JWT+Admin | authed | List active collectible categories |
| `POST` | `/api/admin/collectible-categories` | JWT+Admin | authed | Create collectible category |
| `PATCH` | `/api/admin/collectible-categories/:id` | JWT+Admin | authed | Rename collectible category |
| `DELETE` | `/api/admin/collectible-categories/:id` | JWT+Admin | authed | Soft-delete collectible category |
| `GET` | `/api/admin/collectibles` | JWT+Admin | authed | List active collectible items (includes `icon_filename`) |
| `POST` | `/api/admin/collectibles` | JWT+Admin | authed | Create collectible item (optional `iconFilename` field) |
| `PATCH` | `/api/admin/collectibles/:id` | JWT+Admin | authed | Update collectible item fields (optional `iconFilename`; `null`/`""` clears icon) |
| `DELETE` | `/api/admin/collectibles/:id` | JWT+Admin | authed | Soft-delete collectible item |
| `POST` | `/api/admin/collectibles/seed` | JWT+Admin | authed | Bulk-seed categories and items from JSON |
| `GET` | `/api/admin/collectibles/server-icons` | JWT+Admin | authed | List PNG filenames available in `public/collectables/` for use as item icons |
| `GET` | `/api/push/vapid-public-key` | None | authed | Returns `{ publicKey }` — 503 if VAPID not configured |
| `POST` | `/api/push/subscribe` | JWT | authed | Upsert a Web Push subscription (endpoint + p256dh + auth keys) |
| `DELETE` | `/api/push/subscribe` | JWT | authed | Remove a push subscription by endpoint |

---

### 5.5 Special HTTP Endpoints

| Endpoint | Description |
|---|---|
| `GET /readyz` | Health check — returns `{ ok: true, service: 'taskit', version, timestamp }` |
| `GET /api/version` | Returns `{ version }` — used by `public/js/version.js` |
| `GET /sw.js` | Serves Service Worker with `__APP_VERSION__` replaced at runtime |
| `GET /calendar/:token/tasks.ics` | Private ICS calendar feed — 64-char hex token required |
| `GET *` (fallback) | Returns `public/index.html` for SPA client-side routing |

---

## 6. Server Route Files — Functions & Variables

### 6.1 `routes/auth.ts`

**Local helpers:**
| Name | Type | Description |
|---|---|---|
| `getBaseUrl(req)` | function | Returns `BASE_URL ?? req.protocol://req.host` |
| `isValidEmail(email)` | function | Non-regex email validation (ReDoS-safe) |
| `MAX_USERNAME_LEN` | const | `50` |
| `MAX_EMAIL_LEN` | const | `254` (RFC 5321) |
| `MAX_PASSWORD_LEN` | const | `128` |
| `UserRow` | interface | `{ id, username, email, password_hash, role, failed_logins, locked_until, email_verified, locale, last_active_at }` |

**Route handlers:**
| Handler | Description |
|---|---|
| `POST /register` | Creates user (email_verified=0), sends verification magic link, awards `signup` XP. If Turnstile is enabled, validates CAPTCHA token via `verifyTurnstileToken()` before proceeding. |
| `GET /turnstile` | **Public (no auth required).** Returns `{ site_key, enabled }` for registration form to conditionally display CAPTCHA widget. Secret key never exposed. |
| `POST /login` | Validates bcrypt hash, email verification, and lockout; issues JWT directly when two_factor_enabled=0, otherwise sends an OTP with only its SHA-256 hash stored |
| `POST /verify-otp` | Timing-safe hash compare, marks OTP used, issues JWT |
| `POST /magic-link` | Generates `purpose='login'` magic token, sends email (always returns 200) |
| `GET /magic-link/verify` | Marks token used, sets email_verified=1, issues JWT |
| `POST /forgot-password` | Generates `purpose='reset'` token, sends email (always returns 200) |
| `POST /reset-password` | Validates reset token, updates bcrypt hash, clears lockout |

**Turnstile CAPTCHA Integration:**
| Component | Details |
|---|---|
| `verifyTurnstileToken(token, secret, req)` | POSTs to Cloudflare Siteverify with the saved widget secret and a ten-second timeout; returns `{ success, errorCodes }`. Validates token type/length and an approved request hostname before sending; requires `success=true`, action `signup`, and the exact frontend hostname. Production does not allow loopback hostnames. |
| Token verification | Occurs **before** user creation. Failed or expired tokens return 400; missing saved keys, rejected secrets, or service outages return 503. Enabled CAPTCHA is never bypassed because an environment secret is missing. |
| Disabled CAPTCHA | When `turnstile_settings.enabled=0`, registration accepts requests without token and skips verification. |
| Database check | Reads enabled status and the saved site/secret key pair from `turnstile_settings`; the public settings endpoint exposes only the site key and enabled status. The request Host selects row 1 or row 2; environment values seed missing rows. |

---

### 6.2 `routes/tasks.ts`

**Local helpers:**
| Name | Type | Description |
|---|---|---|
| `ALLOWED_STATUSES` | Set | `{ 'not_started', 'started', 'complete' }` |
| `ALLOWED_RECUR_UNITS` | Set | `{ 'days', 'weeks', 'months', 'years' }` |
| `URGENT_TASK_TYPE` | const | `'urgent'` — used in ORDER BY clause |
| `hasTaskAccess(task, userId)` | function | Returns true if userId === task.created_by OR the task has `group_id` and the user is a group member; personal tasks remain creator-only |
| `isGroupTaskAssignee(task, taskId, userId)` | function | Returns true only when the task has `group_id` and the user is assigned |
| `resolveAssigneeIdsForGroup(groupId, assigneeIds)` | function | Returns valid assignee IDs only for members of the selected group; returns empty for Personal tasks |
| `computeNextDue(dueDateMs, interval, unit)` | function | Computes next occurrence date; uses `Date` methods for days/weeks/months/years |

**Route handlers:**
| Handler | Description |
|---|---|
| `GET /` | Lists tasks with filters (groupId, assignedToMe, status, archived, typeId); excludes `is_sporadic=1` and `is_long_term_goal=1`; personal tasks are visible only to creators; group tasks are visible to group members and group-task assignees |
| `POST /` | Creates task, awards `create_task` XP, inserts selected group-member assignees for group tasks only, creates assignment alerts |
| `GET /sporadic` | Lists all non-archived sporadic tasks for the user with friendly last-completed timestamps |
| `POST /create-sporadic` | Creates a sporadic task (`is_sporadic=1`, no due date) |
| `PUT /:id/complete-sporadic` | Resets sporadic task to `not_started`, stamps `last_completed_at`, awards XP |
| `GET /long-term-goals` | Lists all non-archived long-term goals for the user |
| `POST /create-long-term-goal` | Creates a long-term goal (`is_long_term_goal=1`, no due date); supports optional xpMultiplier |
| `PATCH /:id` | Updates any task field; supports `isLongTermGoal` to clear the flag and convert a goal to a regular task; clears assignees when moving to Personal and re-validates assignees against the selected group; preserves completed_at/by sync |
| `PATCH /:id/status` | Changes status; on `started`: accepts optional `timeLimitMinutes` (5/10/15/60) and stores `started_at` + `time_limit_expires_at`; on `complete`: awards double XP if `time_limit_expires_at` is still in the future (`TIMED_TASK_XP_MULTIPLIER = 2`), spawns next recurrence (if any), awards XP/freeze, checks achievements |
| `PATCH /:id/defer` | Updates due_date only |
| `PATCH /:id/fast-forward` | Advances recurring due_date by one interval; clears reminder sent records |
| `PATCH /:id/archive` | Toggles `archived` flag |
| `DELETE /:id` | Cascade-deletes assignees, notes, reminders; spawns recurrence first if recurring |
| `GET /:id/notes` | Returns notes with author username |
| `POST /:id/notes` | Adds note, calls `checkAndGrantAchievements` |

**XP/gamification calls on status → complete:**
1. `awardTaskXp(userId, typeId, xpMultiplier)` — skill XP; if `time_limit_expires_at` was still in the future at completion time, `xpMultiplier` is multiplied by `TIMED_TASK_XP_MULTIPLIER` (= 2) to award double XP. The response includes `doubleXpAwarded: true` when this applies.
2. `awardFreezeCredit(userId)` — +1 freeze credit
3. `consumeFreezeCredit(userId)` — if freeze was consumed this completion
4. `checkAndGrantAchievements(userId)` — achievement unlock check

---

### 6.3 `routes/groups.ts`

**Local helpers:**
| Name | Type | Description |
|---|---|---|
| `getBaseUrl(req)` | function | Same as auth.ts |
| `isValidEmail(email)` | function | Same as auth.ts |

**Route handlers (selected):**
| Handler | Description |
|---|---|
| `GET /invite/:token` | Public — returns group name for pre-login invite display |
| `GET /` | Lists user's groups with member count |
| `POST /` | Creates group; generates unique `invite_name` (loop up to 1000 attempts); awards `create_group` XP |
| `POST /join` | Joins by `invite_name` + `shared_key` (case-insensitive match) |
| `POST /:id/invite` | Optional `{ email }` sends via `sendGroupInvite()`; awards `send_group_invite` XP |
| `GET /:id/qr` | Generates multi-use invite; returns URL for QR rendering |
| `POST /invite/:token/accept` | Validates token, adds user as member |
| `PATCH /:id/gamification-enhanced` | Toggles `gamification_enhanced` on the group (admin only) |
| `PATCH /:id/members/me/xp-share` | Toggles `xp_share` for current user in the group |

---

The group membership routes available in 1.27.2 are:

| Method | Path | Behaviour |
|---|---|---|
| POST | `/api/groups/:id/friend-invites` | Admin only; `{ username }` resolves within their friends; 201 `{ id, expires_at }`; 400 invalid/unavailable friend; 409 member or duplicate pending invite |
| POST | `/api/groups/friend-invites/:inviteId/respond` | Recipient only; `{ action: "accept" or "refuse", xp_share?: boolean }`; 200 `{ status, group_id }`; 404 for other accounts; 410 if resolved incompatibly, expired or cancelled |
| DELETE | `/api/groups/:id/members/:userId` | Admin removes another member; any member uses `me` or own ID to leave; 409 if it would remove the last admin |

Accept writes membership and response in one transaction. Repeating the same terminal response is idempotent and does not recreate membership after removal. XP sharing defaults to true. Invitations are separate from read/dismiss state and cannot be dismissed through `/me/alerts/:id/read`. All existing demotion routes protect the last admin.

Leaving/removal atomically clears group task assignments, transfers tasks authored by the departing user and group ownership (if applicable) to a remaining admin, cancels pending invitations involving the departing member, and revokes email/QR tokens they created. Creator access otherwise survives membership deletion, so ownership transfer is required to revoke access. Removal is not a ban on rejoining with other valid credentials. Group deletion now transactionally removes tasks and their dependent records and cascades account-bound invitations; referenced task types are retained without the deleted group scope.

Validation: `node scripts/test-group-membership.js` after building the server covers permissions, malformed input, duplicate/foreign/expired/resolved requests, Alerts overflow, XP opt-out, rollback, blocks, unfriend, demotion, leaving, removal, task access revocation, link revocation and populated group deletion. `node scripts/test-group-invitations-ui.js` checks invitation card actions and safe text rendering.

Operational upgrade check for 1.27.2: build the server, restart the process serving requests, and verify `/api/version` reports `1.27.2`. `public/index.html` is read from disk while Express routes stay loaded in memory; replacing frontend files or rebuilding `server/dist` without restarting can expose new UI against old routes, producing a non-JSON 404 and no saved invitation. The database migration runs when the updated backend starts. Resend invitations whose original POST failed.

### 6.4 `routes/taskTypes.ts`

Three handlers:
- `GET /` — Returns all types visible to the user (global + any group-specific types for their groups)
- `POST /` — Creates a new type (optionally scoped to a `groupId`)
- `DELETE /:id` — Deletes a type (only if no tasks reference it, or only by creator/group admin)

---

### 6.5 `routes/users.ts`

| Handler | Description |
|---|---|
| `PATCH /me/locale` | Validates against `ALLOWED_LOCALES`, updates DB |
| `GET /me/notification-preferences` | Returns saved default reminder flags plus `{ pushSchedule: { localTime, timeZone } }` |
| `PATCH /me/notification-preferences` | Validates email/popup boolean flags and optional `pushSchedule`, then updates the user row |
| `POST /:id/report` | Inserts `user_reports` row |
| `POST /:id/block` | Idempotent insert into `user_blocks` |
| `DELETE /:id/block` | Removes block row |
| `GET /blocks` | Returns list of blocked users |
| `POST /me/feedback` | Inserts `feedback_messages` (max 4000 chars) |
| `PATCH /me/password` | bcrypt compare then bcrypt hash new password |
| `GET /me/two-factor` | Returns the authenticated user's `{ enabled }` preference |
| `PATCH /me/two-factor` | Validates a boolean and current password, updates preference, and clears pending OTP sessions |
| `DELETE /me` | Full account cascade delete in a transaction |
| `GET /me/alerts` | Pending account-bound group invitations followed by last 50 `user_alerts`; invitation cards include `type: group_invite`, `invite_id`, `group_id`, `group_name`, `inviter_username`, `message`, `read_at: null`, `created_at`, `expires_at` |
| `PATCH /me/alerts/:id/read` | Sets `read_at` |
| `GET /me/ics-token` | Returns existing or generates new 32-byte hex ICS token |
| `POST /me/ics-token/rotate` | Always generates a new 32-byte hex ICS token |

---

### 6.6 `routes/gamification.ts`

| Handler | Description |
|---|---|
| `GET /profile` | Calls `getGamificationProfile(userId)` |
| `PATCH /opt-in` | Sets `gamification_enabled`; on first enable calls `checkAndGrantAchievements` |
| `GET /achievements` | Full catalogue with `unlockedAt` per user |
| `GET /streaks` | Calls `getStreaksForUser(userId)` |
| `GET /leaderboard/group/:groupId` | Aggregated XP by group member |
| `GET /leaderboard/friends` | Aggregated XP for user + friends |
| `POST /streaks/:taskId/freeze` | Calls `applyStreakFreeze(userId, taskId)` |
| `GET /catalogue` | Returns all active (non-archived) collectibles joined with category; no ownership filter — used to render unowned silhouettes |
| `GET /inventory` | Returns full `user_inventory` joined with collectible and category details, ordered by `acquired_at DESC` |
| `GET /inventory/pending` | Returns `{ drop }` for the authenticated user. The shared browser API wrapper checks after successful mutations and on app startup, surfacing drops from every XP event, including sporadic tasks and recycling. Pending drops still expire after ten minutes and are held in server memory. |
| `POST /inventory/claim` | Validates the pending collectible is active, inserts only if the user does not already own it, then consumes the pending entry after the transaction succeeds. Failed writes retain the reward for retry; 404 if absent, expired, or already owned; 410 if archived. |
| `POST /inventory/recycle` | Calls `getPendingDrop()`, consumes it via `claimPendingDrop()`, awards `recycle_drop` XP via `awardEventXp()`; 404 if no pending drop |
| `GET /arcade/games` | Returns enabled rows from `arcade_games` ordered by `sort_order`; frontend uses this to build `ARCADE_GAME_ORDER`, `ARCADE_GAMES`, and dynamic script loading metadata |
| `PATCH /arcade/daily-limit` | Validates `minutes` is integer 1–180; UPDATE `users.daily_play_minutes` |
| `POST /arcade/spend-token` | Atomic DB transaction: `UPDATE users SET arcade_tokens = arcade_tokens - 1 WHERE id = ? AND arcade_tokens > 0`; returns new balance; 400 if no tokens |
| `PUT/PATCH/POST /arcade/pseudonym` | Validates a 2–10 character anonymous arcade name; rejects contact-info patterns and obvious vulgarity heuristics; UPDATE `users.arcade_pseudonym` |
| `POST /arcade/high-scores` | Requires gamification and saved pseudonym; validates enabled `gameId` and integer score; INSERT `arcade_high_scores` with pseudonym snapshot |
| `GET /arcade/high-scores/:gameId` | Returns rank, pseudonym, score, createdAt, and `isMine`; deliberately omits account username, email, and user ID |

---

### 6.7 `routes/friends.ts`

| Handler | Description |
|---|---|
| `GET /invite/:token` | Public — returns sender name |
| `GET /my-key` | Returns `{ username, friend_key }` |
| `POST /add-by-key` | Timing-safe key match; creates bidirectional friendship; creates alert for target |
| `POST /invite` | Invalidates old invite, creates new 7-day invite token; awards `send_app_invite` XP |
| `POST /invite/:token/accept` | Creates bidirectional friendship; marks invite used; creates alert for sender |
| `GET /` | Lists friends with `friends_since` |
| `DELETE /:friendId` | Removes both directions from `user_friends` |

---

### 6.8 `routes/admin.ts`

Requires both `authMiddleware` + `adminMiddleware`.

**Local helpers:**
| Name | Type | Description |
|---|---|---|
| `getOriginalAdminId()` | function | Lazily resolves (and caches) the founding admin user ID — prefers `ADMIN_EMAIL` match, falls back to earliest `created_at` |
| `isOriginalAdmin(userId)` | function | Returns `true` if userId matches the founding admin (who cannot be demoted) |
| `_originalAdminId` | `string \| null \| undefined` | Module-level cache; `undefined` = not yet resolved |
| `ALLOWED_RARITIES` | Set | `{ 'common', 'rare', 'epic' }` — validated on collectible create/update |

| Handler | Description |
|---|---|
| `GET /smtp` | Returns SMTP settings (omits `pass`) |
| `PUT /smtp` | Updates SMTP settings (empty pass = keep existing) |
| `GET /alexa` | Admin-only, no-store read of database settings and readiness; returns `clientSecretConfigured` instead of the secret |
| `GET /alexa/client-secret` | Admin-only on-demand reveal of the current saved secret; `Cache-Control: private, no-store` and `Pragma: no-cache`; called by the password field eye toggle |
| `PUT /alexa` | Validates/saves `enabled`, `skillId`, `clientId`, optional `clientSecret` and `redirectUris`; blank secret preserves the current one; applies immediately |
| `GET /turnstile/:site` | Returns settings for `taskit` or `taskwhack`, omitting the secret. Legacy `/turnstile` selects TaskIt. |
| `PUT /turnstile/:site` | Updates only that site; a blank secret retains its current value. Changing the site key requires a matching replacement secret. Legacy `/turnstile` selects TaskIt. |
| `GET /arcade-games` | Lists all arcade game registrations for admin management |
| `POST /arcade-games` | Creates an arcade game registration; validates achievement key, game ID, sort order, enabled flag, and safe script path |
| `PATCH /arcade-games/:id` | Updates arcade game metadata/configuration |
| `DELETE /arcade-games/:id` | Deletes an arcade game registration |
| `GET /arcade-game-files` | Scans `public/js` for compatible game files (`game-*.js` or files under `public/js/games/`) |
| `GET /arcade-settings` | Returns `{ arcadeDailyPlayMinutes }` from `site_settings` |
| `PUT /arcade-settings` | Validates `arcadeDailyPlayMinutes` is integer 1–180; writes to `site_settings` **and** runs `UPDATE users SET daily_play_minutes = ?` so the change is applied to all users immediately |
| `GET /users` | All users ordered by most recent `last_active_at`, with never-seen users last; response includes `last_active_at`, `is_locked`, `open_reports`, `is_original_admin` |
| `GET /locked` | Users with `locked_until > now` |
| `POST /users/:id/unlock` | Clears `failed_logins` and `locked_until` |
| `PUT /users/:id/role` | Changes role to `'admin'` or `'user'` (cannot self-change; original admin cannot be demoted) |
| `GET /reports` | All user reports with reporter/reported names |
| `PUT /reports/:id/resolve` | Marks report resolved |
| `GET /stats` | Returns `{ totalUsers, activeToday, totalTasks, tasksToday }` |
| `GET /feedback` | All feedback messages with user details |
| `PUT /feedback/:id/read` | Sets `read_at` |
| `PATCH /feedback/:id/status` | Updates workflow status |
| `POST /feedback/:id/reply` | Creates `user_alerts` row for the submitter |
| `GET /xp-events` | Lists all XP events |
| `PATCH /xp-events/:key` | Updates `xp_value` and/or `enabled` |
| `GET /collectible-categories` | Lists non-archived `item_categories` ordered by name |
| `POST /collectible-categories` | Creates a new `item_categories` row; 201 with new row |
| `PATCH /collectible-categories/:id` | Renames a category; 404 if not found or archived |
| `DELETE /collectible-categories/:id` | Soft-deletes (sets `archived=1`); 204 No Content |
| `GET /collectibles/server-icons` | Returns array of `.png` filenames available in `public/collectables/` for use as collectible icons |
| `GET /collectibles` | Lists non-archived collectibles joined with category (includes `icon_filename`); ordered by category then name |
| `POST /collectibles` | Creates a new collectible (name, categoryId, rarity required; description, iconFilename optional); validates rarity, category, and icon filename; 201 |
| `PATCH /collectibles/:id` | Partial update of name/description/categoryId/rarity/iconFilename; validates all provided fields; pass `iconFilename: null` or `""` to clear the icon |
| `DELETE /collectibles/:id` | Soft-deletes collectible (`archived=1`); 204 No Content |
| `POST /collectibles/seed` | Bulk-seed: accepts JSON array of `{ name, items: [{ name, description?, rarity }] }`; existing entries (matched by name) are skipped; returns `{ categoriesCreated, categoriesReused, itemsCreated, itemsSkipped }` |

---

### 6.9 `routes/push.ts`

Handles Web Push subscription management. VAPID keys must be set in `.env` for push to function.

**Constants:**
| Name | Value | Description |
|---|---|---|
| `BASE64URL_RE` | `/^[A-Za-z0-9\-_]+={0,2}$/` | Validates p256dh and auth key material |
| `P256DH_MAX_LEN` | `200` | Max chars for the p256dh key |
| `AUTH_MAX_LEN` | `50` | Max chars for the auth key |

| Handler | Description |
|---|---|
| `GET /vapid-public-key` | Public (no auth). Returns `{ publicKey }` if VAPID is configured; 503 otherwise. |
| `POST /subscribe` | Upsert push subscription. Validates endpoint (must be HTTPS URL) and key format. If the endpoint already belongs to another user, silently returns 200 without altering ownership. Inserts a new row or refreshes keys for an existing row. |
| `DELETE /subscribe` | Removes the subscription matching the given endpoint for the authenticated user only. |

---

## 7. Services

### 7.1 `services/gamification.ts`

All public functions:

| Function | Signature | Description |
|---|---|---|
| `xpThresholdForLevel(level)` | `(number) → number` | Cumulative XP needed to reach `level`. Formula: `100 * (level-1) * level / 2` |
| `computeLevel(totalXp)` | `(number) → number` | Derives level from XP. Formula: `floor((1 + sqrt(1 + 4*xp/50)) / 2)` |
| `BASE_TASK_XP` | `const = 50` | Fallback XP per task completion |
| `getXpEventValue(key)` | `(string) → number` | Reads `xp_events` table; returns 0 if disabled |
| `awardEventXp(userId, eventKey)` | `(string, string) → SkillRow \| null` | Awards XP to the `'Activity'` skill only while gamification is enabled |
| `computeDynamicTitle(userId)` | `(string) → string \| null` | Returns highest-skill title string |
| `awardTaskXp(userId, typeId, xpMultiplier?)` | `(string, string, number?) → SkillRow \| null` | Awards task-completion XP to skill matching type name; checks gamification_enabled |
| `checkAndGrantAchievements(userId)` | `(string) → string[]` | Evaluates all achievement rules; inserts newly earned rows; returns newly unlocked keys |
| `getGamificationProfile(userId)` | `(string) → GamificationProfile` | Full profile: enabled, title, totalXp, freezeCredits, skills[], achievements[] |
| `computeNewStreakValues(...)` | `(curr, longest, frozen, completedAt, dueDate) → {newStreak, newLongest, freezeConsumed}` | Pure function (no DB) — calculates streak result after a completion |
| `awardFreezeCredit(userId)` | `(string) → void` | +1 `freeze_credits` if gamification enabled |
| `consumeFreezeCredit(userId)` | `(string) → void` | MAX(0, freeze_credits - 1) |
| `applyStreakFreeze(userId, taskId)` | `(string, string) → string \| null` | Atomic deduct credit + set `streak_frozen=1`; returns error string or null |
| `getStreaksForUser(userId)` | `(string) → StreakRow[]` | Returns active recurring tasks with streak data |
| `resetOverdueStreaks()` | `() → void` | Called by scheduler hourly; handles frozen and unfrozen overdue tasks |
| `rollLootDrop(userId, xpGained)` | `(string, number) → LootDropResult \| null` | **(private)** Rolls for a loot drop based on XP gained; selects only active, unowned items, falling back across rarities when the rolled tier is exhausted and reporting the selected item's actual rarity. Stores result in `pendingDrops`; returns null if RNG misses, the active catalogue is fully owned, or a drop is already pending. Existing inventory copies are preserved. |
| `claimPendingDrop(userId)` | `(string) → LootDropResult \| null` | Atomically removes and returns the pending drop from the in-memory cache; returns null if none or expired |
| `getPendingDrop(userId)` | `(string) → LootDropResult \| null` | Non-destructively peeks at the pending drop; returns null if none or expired |

**`GamificationProfile` interface:**
```typescript
interface GamificationProfile {
  enabled: boolean;
  title: string | null;
  totalXp: number;
  level: number;               // overall level derived from totalXp
  xpToNextLevel: number;       // XP remaining until the next overall level
  freezeCredits: number;
  arcadeTokens: number;
  dailyPlayMinutes: number;
  skills: Array<{ skill_name: string; xp: number }>;  // sorted by xp desc; no per-skill level
  achievements: Array<{
    id: string; key: string; name: string; description: string; unlockedAt: number | null;
  }>;
}
```

**`LootDropResult` interface:**
```typescript
interface LootDropResult {
  collectibleId: string;
  collectibleName: string;
  rarity: string;        // 'common' | 'rare' | 'epic'
  categoryName: string;
  iconFilename: string | null;  // PNG filename from public/collectables/, or null
}
```

**Loot Drop Engine constants:**
| Constant | Value | Description |
|---|---|---|
| `PENDING_DROP_TTL_MS` | `600 000` (10 min) | How long a pending drop stays claimable before it expires |
| `BASE_DROP_RATE_PER_50_XP` | `0.25` | Base 25% drop chance per 50 XP earned before `collectible_drop_sensitivity` is applied |
| `MAX_DROP_CHANCE` | `0.75` | Drop probability cap (75%) |
| `XP_SCALE_FACTOR` | `50` | XP unit used to scale drop probability |
| `TOTAL_RARITY_WEIGHT` | `100` | Sum of all `RARITY_WEIGHTS` entries |
| `RARITY_WEIGHTS` | `[common:70, rare:25, epic:5]` | Weighted rarity distribution |

**`TITLE_TIERS` constant:**
| minLevel | prefix |
|---|---|
| 10 | `'Guru of'` |
| 7 | `'Master'` |
| 5 | `'Expert'` |
| 3 | `'Skilled'` |
| 1 | `'Apprentice'` |

---

### 7.2 `services/mail.ts`

**Constants:**
| Name | Value |
|---|---|
| `DEFAULT_FROM` | `process.env.SMTP_DEFAULT_FROM \|\| 'noreply@taskit.jahosi.co.uk'` |

**Functions:**
| Function | Description |
|---|---|
| `getTransporter()` | Reads `smtp_settings` from DB; returns Nodemailer transporter or `null` if disabled |
| `sendMagicLink(to, token, baseUrl, purpose)` | Sends magic link for `'login'` or `'verify'` purpose; link = `${baseUrl}?token=${token}` |
| `sendOTP(to, code)` | Sends 6-digit 2FA code; expires in 10 min |
| `sendGroupInvite(to, groupName, inviteUrl, inviterName?)` | Sends group invitation email |
| `sendPasswordReset(to, token, baseUrl)` | Link = `${baseUrl}?resetToken=${token}` |
| `sendTaskReminder(to, task, reminderLabel?)` | Overdue or upcoming reminder; uses `task.due_date` |

All functions fall back gracefully when SMTP is not configured (`console.warn` + `console.info` the link/code to server log).

---

### 7.3 `services/scheduler.ts`

**Constants:**
```
REMINDER_WINDOWS = [
  { type: '7_day', offsetDays: 7, minDueOffsetMs: 6d,  maxDueOffsetMs: 8d,  label: '7 days' },
  { type: '1_day', offsetDays: 1, minDueOffsetMs: 0,   maxDueOffsetMs: 2d,  label: '1 day'  },
  { type: 'on_day', offsetDays: 0, minDueOffsetMs: -1d, maxDueOffsetMs: 0,  label: 'today'  },
]
```
Candidate windows are intentionally broad enough for per-user local-time push scheduling. Email sends use `task_reminders_sent`; push sends use per-user rows in `task_push_reminders_sent`.

**Functions:**
| Function | Description |
|---|---|
| `sendPushNotificationsForUser(userId, taskId, taskTitle, windowLabel)` | Sends a Web Push payload to all subscriptions for the user; removes stale subscriptions (410/404); returns `true` if at least one delivery succeeded |
| `getScheduledPushTimestamp(taskDueDate, window, user)` | Resolves the exact UTC timestamp for a user's preferred local push reminder time |
| `isPushReminderDueNow(task, window, user, now)` | Applies the scheduler lookback window to decide whether a user's push reminder should fire on this hourly run |
| `sendReminders()` | Async; queries candidate tasks for each reminder window; sends email when due and not yet recorded in `task_reminders_sent`; sends push per recipient when the saved local time is due and not yet recorded in `task_push_reminders_sent` |
| `startScheduler()` | Registers `node-cron` expression `'0 * * * *'` (top of every hour); calls `sendReminders()` and `resetOverdueStreaks()` |

The scheduler resolves both email and push applicability independently per task and per timing window:
- **Email applicable**: `notify_email = 1` AND the window-specific email flag (e.g. `notify_7day = 1`).
- **Push applicable**: the window-specific push flag (e.g. `notify_popup_7day = 1`), independent of email settings, then checked against the recipient's saved `push_reminder_time` + `push_time_zone`.

Tasks with any applicable channel are fetched; tasks where neither channel applies for the current window are skipped.

---

## 8. Middleware Files

### 8.1 `middleware/auth.ts`

```
authMiddleware(req, res, next):
  1. Extract 'Bearer <token>' from Authorization header
  2. jwt.verify(token, JWT_SECRET) → payload: AuthPayload
  3. DB lookup: users WHERE id = payload.id → { last_active_at, locked_until }
  4. If user not found → 401
  5. If locked_until > now → 423
  6. Attach payload to req.user
  7. If last_active_at < today start → UPDATE last_active_at = now
  8. next()
```

### 8.2 `middleware/admin.ts`

```
adminMiddleware(req, res, next):
  1. req.user?.id must be present
  2. DB: SELECT role FROM users WHERE id = req.user.id
  3. If role !== 'admin' → 403
  4. next()
```

---

## 9. Configuration & Constants Files

### 9.1 `config.ts`

Loads `.env` via `dotenv/config`. All exports are module-level `const`s — see §3 for the full table.

### 9.2 `constants.ts`

Exports:
- `ALLOWED_LOCALES: ReadonlySet<string>` — 40 BCP-47 locale tags accepted for user locale preference.

### 9.3 `wordlists.ts`

**Exported arrays:**
| Export | Size | Use |
|---|---|---|
| `ADJECTIVES` | ~160 words | First word of group `invite_name` and `friend_key` |
| `VERBS` | ~160 words | (Available but not currently used in production name generation) |
| `ANIMALS` | ~80 words | Second word of group `invite_name` |
| `NOUNS` | ~80 words | Second word of `friend_key` |

**Internal array:**
| Name | Size | Use |
|---|---|---|
| `PASSWORD_WORDS` | ~120 words | Word component of `shared_key` |

**Exported functions:**
| Function | Returns | Format |
|---|---|---|
| `generateGroupName()` | string | `ADJECTIVES[rand] + ANIMALS[rand]` e.g. `"BoldAntelope"` |
| `generateSharedKey()` | string | `PASSWORD_WORDS[rand] + 3-digit-number` e.g. `"brave123"` |
| `generateFriendKey()` | string | `ADJECTIVES[rand] + NOUNS[rand]` e.g. `"BraveOcean"` |

**Internal helper:**
- `pick<T>(arr: T[]): T` — `arr[Math.floor(Math.random() * arr.length)]`

---

## 10. Frontend SPA — `public/index.html`

The entire application UI and all client-side logic is contained in a single HTML file. All JavaScript is inline (`<script>` tag). CSS comes from `app.css` and `tailwind.css`. The file is ~4000 lines.

For unauthenticated users, the top of the file renders the public marketing / landing experience, including SEO metadata, Open Graph / Twitter cards, JSON-LD structured data, competitor comparison copy, and a visible FAQ block. Authenticated users continue into the SPA proper after login.

---

### 10.1 Global State Variables

| Variable | Type | Initial value | Description |
|---|---|---|---|
| `token` | string | localStorage/sessionStorage `taskitToken` or `''` | Current JWT |
| `currentUser` | object\|null | localStorage/sessionStorage `taskitUser` or `null` | `{ id, username, email, role, locale }` |
| `taskTypes` | array | `[]` | Cached task types from `/api/task-types` |
| `groups` | array | `[]` | Cached groups from `/api/groups` |
| `tasksMap` | Map | `new Map()` | `task.id → task` for O(1) lookup by ID |
| `currentFilter` | object | `{ status:'', groupId:'', typeId:'', archived:false, assignedToMe:false, showGroupTasks:true }` | Active task list filters |
| `currentDetailTask` | object\|null | `null` | Task currently open in the detail modal |
| `blockedUserIds` | Set | `new Set()` | Set of user IDs the current user has blocked |
| `gamificationEnabled` | boolean | `false` | Mirrors `currentUser.gamification_enabled` in-memory |
| `unlockedArcadeKeys` | Set | `new Set()` | Keys from fetched `ARCADE_GAME_ORDER` that the current user may open. Populated by achievement **count** (N earned achievements → first N enabled games in order), not by specific achievement identity. Admins get all keys. |
| `ARCADE_GAME_ORDER` | array | `[]` | Populated from `GET /api/gamification/arcade/games`; enabled achievement keys in unlock order |
| `ARCADE_GAMES` | object | `{}` | Populated from the same endpoint; maps achievement key to title/icon/subtitle/gameId/scriptPath metadata |
| `arcadeLoadedScripts` | Map | `new Map()` | Tracks dynamically loaded game scripts by game ID/path/update timestamp |
| `activeArcadeGameInstance` | object\|null | `null` | Registered `TaskItArcade` module currently mounted in the Arcade frame |
| `loginMode` | string | `'password'` | `'magic'` or `'password'` — auth form mode |
| `_otpSessionId` | string\|null | `null` | OTP session ID from `/api/auth/login` response |
| `_resetToken` | string\|null | `null` | Password reset token from URL |
| `currentGroupId` | string\|null | `null` | Currently active group context |

---

### 10.2 Constants

| Constant | Value | Description |
|---|---|---|
| `POPUP_WINDOW_7D_MIN_MS` | `6 * 24 * 3600000` | Browser popup notification 7-day window min |
| `POPUP_WINDOW_7D_MAX_MS` | `8 * 24 * 3600000` | Browser popup notification 7-day window max |
| `POPUP_WINDOW_1D_MIN_MS` | `22 * 3600000` | Browser popup notification 1-day window min |
| `POPUP_WINDOW_1D_MAX_MS` | `50 * 3600000` | Browser popup notification 1-day window max |
| `POPUP_WINDOW_0D_MIN_MS` | `0` | Browser popup notification on-day window min |
| `POPUP_WINDOW_0D_MAX_MS` | `25 * 3600000` | Browser popup notification on-day window max |

---

### 10.3 Function Catalogue

#### Utility / Core
| Function | Description |
|---|---|
| `userLocale()` | Returns `currentUser.locale` or `'en-GB'` |
| `fmtDate(ts)` | `toLocaleDateString(userLocale())` |
| `fmtDateTime(ts)` | `toLocaleString(userLocale())` |
| `taskDueDay(ts)` | Local calendar date expressed as a UTC day number for DST-safe date comparisons |
| `fmtTaskDueDate(ts, now, status)` | Friendly card/detail due labels; days, weeks, calendar months/years, with exact dates beyond tomorrow; completed tasks are never labelled overdue |
| `api(method, path, body)` | Wrapper for `fetch('/api' + path)` with JWT auth header; throws on non-OK; preserves `/auth/login` 401 as a friendly credentials error instead of logging out |
| `toast(msg, type)` | Creates and auto-removes a toast notification (success/error/info) |
| `escHtml(str)` | HTML-escapes a string (replaces `&`, `<`, `>`, `"`, `'`) |
| `copyToClipboard(text)` | `navigator.clipboard.writeText` with textarea fallback |
| `fallbackCopy(text)` | Textarea-based copy for browsers without clipboard API |

#### Auth & Session
| Function | Description |
|---|---|
| `toggleLoginMode()` | Switches between magic-link and password login UI |
| `handleMagicLinkSend(e)` | POST `/auth/magic-link` |
| `handlePasswordLogin()` | POST `/auth/login`; shows OTP modal when required, otherwise stores the authenticated session directly |
| `resetRegistrationTurnstile()` | Resets only the explicitly rendered registration widget after a failed signup; stale-widget errors are contained and trigger reinitialization. Successful signup never resets Turnstile. |
| `initializeRegistrationTurnstile()` | Loads saved settings even before the SDK is ready; concurrent initialization is coalesced, existing widgets are reused, and expiry refreshes the challenge. Registration requires a token when enabled and guards duplicate submissions. |
| `handleOTPVerify()` | POST `/auth/verify-otp`; calls `storeAuth()` |
| `cancelOTP()` | Hides OTP modal, clears `_otpSessionId` |
| `handleLogin(e)` | Legacy combined login handler (delegates to magic/password) |
| `showTab(tab)` | Switches between Login and Register tabs |
| `handleRegister(e)` | POST `/auth/register` |
| `storeAuth(data, rememberMe)` | Stores JWT and user in localStorage or sessionStorage |
| `logout()` | Clears storage, resets state, shows landing page |
| `goToAuth(tab)` | Shows auth page, sets active tab |
| `showForgotPassword()` / `hideForgotPassword()` | Toggle forgot-password UI |
| `handleForgotPassword()` | POST `/auth/forgot-password` |
| `handleResetPassword()` | POST `/auth/reset-password` using `_resetToken` |
| `toggleChangePassword()` | Toggle change-password form in profile |
| `handleChangePassword()` | PATCH `/users/me/password` |
| `initApp()` | Main app initialisation: loads data, handles URL params (invite tokens, reset tokens) |

#### Navigation
| Function | Description |
|---|---|
| `showPage(page)` | Shows one of `tasks`, `groups`, `progress`, `profile`, `admin`; updates nav active state |

#### Task Types
| Function | Description |
|---|---|
| `loadTypes()` | GET `/task-types`; populates `taskTypes` and filter/form selects |
| `handleTypeSelectChange()` | Handles "Add new type…" option in task form dropdown |
| `confirmAddNewType()` | POST `/task-types` |
| `cancelAddNewType()` | Resets the type select to previous value |

#### Groups
| Function | Description |
|---|---|
| `loadGroups()` | GET `/api/groups`; populates `groups` and filter select |
| `renderGroups()` | Renders group cards in the Groups view |
| `openCreateGroupModal()` / `closeCreateGroupModal()` | Modal visibility |
| `handleCreateGroup(e)` | POST `/api/groups` |
| `openJoinGroupModal()` / `closeJoinGroupModal()` | Modal visibility |
| `handleJoinGroup(e)` | POST `/api/groups/:id/join` via invite_name lookup |
| `openGroupMembers(groupId)` | GET `/api/groups/:id/members`; renders members modal |
| `sendEmailInvite()` | POST `/api/groups/:id/invite/email` |
| `generateGroupQR()` | POST `/api/groups/:id/invite/qr`; renders QR code |
| `renameGroup()` | PUT `/api/groups/:id` |
| `toggleGroupGamification(enabled)` | PATCH `/api/groups/:id/gamification-enhanced` |
| `updateMyXpShare(enabled)` | PATCH `/api/groups/:id/members/me/xp-share` |
| `deleteGroup()` | DELETE `/api/groups/:id` |
| `changeMemberRole(userId, newRole)` | PATCH `/api/groups/:id/members/:userId/role` |
| `reportUser(userId, username)` | POST `/api/users/:id/report` |
| `blockUser(userId, groupId)` | POST `/api/users/:id/block` |
| `unblockUser(userId, groupId)` | DELETE `/api/users/:id/block` |

#### Task layout (1.27.2)

Significantly Overdue defaults to `aria-expanded="true"` and a visible list, while the whole section remains hidden if empty. DOM order below it is the main task grid, add-task action, Sporadic Tasks, then Long-term Goals. Sporadic Tasks has 24px top spacing and defaults to `aria-expanded="true"`, a down arrow and a visible flex list; the existing heading toggle still collapses/reopens it. Closed sporadic-style drawers use 15px symmetric block padding; closed far-future drawers use 5px block padding, reducing each previous total height by 5px while keeping contents centred. The guide control has equal 36px dimensions and a 50% border radius.

Friend-removal coverage is in `scripts/test-friend-removal.js`: friends-only inline links, safe names, Cancel, explicit confirmation, duplicate clicks, in-flight controls, retryable failures, account changes and expired sessions. It is included automatically in `npm test`.

#### Tasks
| Function | Description |
|---|---|
| `loadTasks()` | GET `/api/tasks` with current filter params; populates `tasksMap` |
| `renderTasks(tasks)` | Renders task cards sorted by urgency/due-date; far-future cards use the same 12px vertical separation as other card lists |
| `statusMeta(status)` | Returns `{ label, cls }` for a status string |
| `toggleFilterPanel()` | Opens/closes the floating filter dialog beneath the top-right Filters button, updates `aria-expanded`, and focuses the first control |
| `positionFilterPanel()` | Anchors popup below the button; clamps horizontal position to viewport and limits height; updates on scroll/resize |
| `closeFilterPanel(restoreFocus)` | Closes popup, updates expanded/active state, optionally restores focus |
| `dismissFilterPopupOutside(event)` | Dismisses on outside pointer or focus changes without clearing selections; Escape also closes with focus restoration |
| `updateFilterBadge()` | Updates active-filter count badge |
| `setFilter(key, value)` | Updates `currentFilter` and calls `loadTasks()` |
| `applyFilters()` | Reads all filter form controls into `currentFilter` and calls `loadTasks()` |
| `openTaskModal(task?)` | Opens create (null) or edit (task) modal; populates form fields; collapses Notes panel (auto-expands if task has existing notes); hides assignee row; due date uses `type="date"` (date only, no time) |
| `closeTaskModal()` | Hides task modal |
| `openFabMenu()` | Shows the FAB popup menu (New Task / Sporadic Task / Long-term Goal) |
| `closeFabMenu()` | Hides the FAB popup menu |
| `openTaskModalWithMode(mode)` | Opens task modal pre-configured for `'task'`, `'sporadic'`, or `'goal'` |
| `setRelativeDueDate(dateInputId, numInputId, unitInputId)` | Computes a date offset (days/weeks/months from today) and writes it to the target date input |
| `loadGroupMembersForTask(selectedIds?)` | Populates assignee checkboxes for selected group; shows/hides `assigneeRow` depending on whether a group is selected |
| `handleTaskSubmit(e)` | POST or PATCH `/api/tasks[/:id]`; builds request body including all notification flags |
| `openDetailById(id)` | Looks up task in `tasksMap` and calls `openDetail()` |
| `openDetail(task)` | Renders task detail modal |
| `loadTaskNotes(taskId)` | GET `/api/tasks/:id/notes`; renders note list |
| `toggleAddNoteForm()` | Shows/hides add-note input |
| `submitNote()` | POST `/api/tasks/:id/notes` |
| `closeDetailModal()` | Hides detail modal |
| `quickStatus(status, completionConfirmed)` | Card-menu and detail status actions; Complete opens the confirmation popup before PATCH `/api/tasks/:id/status` |
| `confirmTaskCompletion()` | Completes the selected task through `quickStatus('complete', true)` |
| `copyCurrentTaskToNew()` | Fetches source subtasks, completes the source normally, then opens a fresh task draft with its title and new subtask rows |
| `handleTaskCardClick(event)` | Delegates status-menu and card clicks; Complete opens the popup directly without opening task detail |
| `clearTaskFilters()` | Inline × resets filter state and controls, closes popup, restores focus, and reloads tasks |
| `saveTaskReminderDefaults(body)` | After successful new-task creation, optionally PATCHes the six email/popup reminder choices to user notification preferences; preserves push settings and reports defaults failures without retrying task creation |
| `editCurrentTask()` | Opens edit modal pre-filled with `currentDetailTask` |
| `archiveCurrentTask()` | PATCH `/api/tasks/:id/archive` |
| `toggleDeferSection()` | Shows/hides defer controls; defaults to 1 week from today and previews the resolved calendar date |
| `updateDeferRelativeDate()` | Recomputes the hidden defer date and preview text when the relative number/unit changes |
| `confirmDefer()` | PATCH `/api/tasks/:id/defer` |
| `deleteCurrentTask()` | DELETE `/api/tasks/:id` |
| `deleteTaskFromCard(event, taskId)` | Stops card-click propagation and deletes a task from the top-right card bin button |
| `deleteTaskWithConfirmation(task, options?)` | Shared friendly confirmation and `DELETE /api/tasks/:id` flow used by card and detail deletes |
| `renderStreakInDetail(task)` | Renders streak section in detail modal |
| `handleApplyFreeze()` | POST `/api/gamification/streaks/:taskId/freeze` |
| `stopRecurring()` | PATCH to clear `recur_interval`/`recur_unit` |
| `toggleRecurChangeForm()` | Shows/hides recurrence-change UI |
| `saveRecurChange()` | PATCH recurrence fields |
| `toggleRecurFields()` | Shows/hides recur interval/unit fields based on checkbox |
| `setNotesPanel(open)` | Opens or closes the collapsible Notes panel; updates `aria-expanded` and toggle icon |

Collapsible task sections (`significantly-overdue-list`, `sporadic-list`, and `goals-list`) are reopened with `display: flex` so their shared `.sporadic-tasks` column gap remains active. Keep this behavior if adding new card sections, otherwise vertical spacing will drift from regular task cards.
| `toggleNotesPanel()` | Toggles the Notes panel open/closed; focuses the textarea when opening |

#### Gamification
| Function | Description |
|---|---|
| `loadGamificationProfile()` | GET `/api/gamification/profile`; updates strip and full profile |
| `renderGamifStrip(profile, streaks)` | Updates the compact XP strip at top of Tasks view (shows overall level, XP progress bar, best streak) |
| `renderGamificationProfile(profile, streaks)` | Full Progress page render (banner with level + XP bar, XP breakdown donut chart, achievements, streaks, leaderboards, inventory) |
| `xpThresholdForLevel(n)` | Pure JS equivalent of the server-side level threshold formula — used by the strip and banner to compute progress within the current level without a server round-trip |
| `handleGamifToggle(checked)` | PATCH `/api/gamification/opt-in` |
| `toggleGroupLeaderboard()` | Toggle between friends/group leaderboard |
| `renderLeaderboardTable(rows, myId, allowFriendRemoval = false)` | Renders leaderboard HTML; friends-only mode adds escaped `[Remove]` controls beside other users; handlers use data attributes and event listeners |
| `loadFriendMyKey()` | GET `/api/friends/my-key` |
| `addFriendByKey()` | POST `/api/friends/add-by-key` |
| `generateFriendInvite()` | POST `/api/friends/invite`; renders QR |
| `loadFriendsLeaderboard()` | GET `/api/gamification/leaderboard/friends` |
| `removeFriend(friendId, username)` | Opens native `removeFriendDialog` with escaped text via `textContent` and Cancel initially focused; does not send a deletion |
| `confirmRemoveFriend()` | DELETE `/api/friends/:friendId` only on confirmation; guards duplicate submits and account changes, disables actions while pending, shows retryable errors, refreshes leaderboard and restores focus after success |
| `loadGroupLeaderboards()` | GET leaderboard for each group with gamification_enhanced |
| `showGamificationRewardNote(profile, hasDrop)` | Shows the first-reward opt-out note once per account; POST `/api/gamification/notice-seen` persists acknowledgement |
| `maybeShowArcadePseudonymPrompt()` | Shows the automatic arcade-name introduction once per account in this browser; localStorage remembers it across reloads |
| `isLootDropDismissed(drop)` | Checks the per-account dismissal record for a unique reward `dropId`; later rewards remain independent even for the same collectible |
| `reviewPendingLootDrop()` | Fetches and manually reopens an unclaimed reward from the My Collection notice |
| `loadInventory()` | Renders owned catalogue items in colour; ignores stale loads and responses from a previous session; reports read failures instead of marking owned items unowned |
| `renderArcadePseudonymControls()` | Syncs the Progress/Gamify arcade-name input and current-name badge from `arcadePseudonym` |
| `saveGamifArcadePseudonym()` | Saves `/api/gamification/arcade/pseudonym` from the Progress/Gamify section; client tries PUT then PATCH/POST for compatibility |

#### Notifications
| Function | Description |
|---|---|
| `toggleNotifModal()` | Shows/hides alerts modal |
| `refreshNotifications()` | GET `/api/users/me/alerts`; renders unread count badge |
| `dismissAlert(alertId)` | PATCH `/api/users/me/alerts/:id/read` |

#### Admin
| Function | Description |
|---|---|
| `loadAdminStats()` | GET `/api/admin/stats`; updates stat counters |
| `showAdminTab(tab)` | Switches admin sub-tabs (`smtp`, `users`, `gamify`, `feedback`) |
| `loadAdminPage()` | Loads all admin data sections |
| `handleSmtpSave(e)` | PUT `/api/admin/smtp` |
| `loadUsersPanel()` | GET `/api/admin/users`; caches the admin user list already sorted by last seen |
| `renderUsersList()` | Applies admin user filters/search and renders user rows with role, lock/report badges, last seen, and join date |
| `fmtAdminLastSeen(ts)` | Formats `last_active_at` for the Users tab, returning `Never` when no activity is recorded |
| `loadLockedAccounts()` | GET `/api/admin/locked` — results rendered inline within the Users tab |
| `unlockAccount(userId)` | POST `/api/admin/users/:id/unlock` |
| `loadUserReports()` | GET `/api/admin/reports` — results rendered inline within the Users tab |
| `resolveReport(reportId)` | PUT `/api/admin/reports/:id/resolve` |
| `loadAdminFeedback()` | GET `/api/admin/feedback` |
| `setFeedbackStatus(id, status)` | PATCH `/api/admin/feedback/:id/status` |
| `sendFeedbackReply(id)` | POST `/api/admin/feedback/:id/reply` |
| `loadXpEvents()` | GET `/api/admin/xp-events` — rendered in Gamify tab |
| `saveXpEvent(key)` | PATCH `/api/admin/xp-events/:key` |
| `loadAdminArcadeGames()` | GET `/api/admin/arcade-games`, `/api/admin/arcade-game-files`, and `/api/gamification/achievements`; renders Arcade Games admin card |
| `renderAdminArcadeGameControls()` | Populates achievement/script selects and game registration list |
| `adminSaveArcadeGame()` | POST/PATCH arcade game registration from Admin > Gamify > Arcade Games |
| `adminDeleteArcadeGame(id)` | DELETE arcade game registration |
| `adminTestArcadeGame(achievementKey)` | Refreshes catalogue and opens the selected game as an admin preview |

#### Profile / Settings
| Function | Description |
|---|---|
| `saveLocale()` | PATCH `/api/users/me/locale` |
| `submitFeedback()` | POST `/api/users/me/feedback` |
| `confirmDeleteAccount()` | Double-confirmation then DELETE `/api/users/me` |
| `loadInviteReferral()` | GET `/api/users/me/referral`; loads the user’s stable three-word referral code and verified signup count |
| `shareInvite()` | Shares `/?referral=word-word-word` using the device share menu |
| `getPendingReferral()` | Captures a referral code until successful registration, without an expiry |
| `loadBlockedUsers()` | GET `/api/users/blocks` |
| `loadIcsLink()` | GET `/api/users/me/ics-token`; renders ICS URL |
| `copyIcsLink()` | Copies ICS calendar URL to clipboard |
| `rotateIcsToken()` | POST `/api/users/me/ics-token/rotate` |
| `initCookieNotice()` | Shows cookie notice if not dismissed |
| `dismissCookieNotice()` | Sets `localStorage.taskitCookieDismissed` |

#### PWA / Service Worker
| Function | Description |
|---|---|
| `performAppUpdate()` | Calls `registration.update()` then `window.location.reload()` |
| `checkVersion()` | GET `/api/version`; if mismatch shows update banner |

#### Navigation / History
| Function | Description |
|---|---|
| `getPageFromLocation()` | Reads `#page` or `?page=` and returns a supported SPA page key |
| `writeAppHistory(state, options)` | Pushes or replaces lightweight TaskIt! app state in browser history after login |
| `restoreAppState(state)` | Restores a page, task detail panel, or task editor from `popstate` history |
| `showPage(page, options)` | Toggles the main SPA pages and writes page state unless history updates are skipped |
| `initOverlayHistoryTracking()` | Observes `.modal-overlay` visibility changes and pushes overlay stack states into browser history |
| `initDialogCloseButtons()` | Adds one accessible top-right × button to every dialog sheet; delegates to its existing close/cancel routine |
| `initGlobalGestureGuards()` | Blocks multi-touch and iOS gesture events across the app shell to prevent pinch/browser gestures during game controls |
| `closeTopOpenOverlay()` | Closes the most recently opened visible popup before app-page history is restored |
| `openDetail(task, options)` | Opens the task detail modal and pushes `{ detailTaskId }` into history |
| `closeDetailModal(options)` | Closes the task detail modal, using `history.back()` when it represents the current history state |
| `openTaskModal(task, options)` | Opens the task create/edit modal and pushes modal state into history |
| `closeTaskModal(options)` | Closes the task modal, using `history.back()` when it represents the current history state |

#### Arcade
| Function | Description |
|---|---|
| `setArcadeCatalogue(games)` | Converts enabled rows from `/gamification/arcade/games` into `ARCADE_GAME_ORDER` and `ARCADE_GAMES` |
| `arcadeScriptSrc(game)` | Builds a dynamic script URL with a version query from `APP_VERSION`, the catalogue row `updatedAt`, and a launch timestamp |
| `arcadeEnsureGameScript(game)` | Injects the configured game script for the current launch and clears any previously registered module for the same script path first |
| `openArcade(badgeKey)` | Opens arcade modal; authorises via `unlockedArcadeKeys`; loads the configured script; mounts only the module registered by that script path |
| `arcadeSpendToken()` | Uses active game `spendToken()` when present; otherwise POSTs `/api/gamification/arcade/spend-token`, updates token balance, and calls active game `addTime(seconds)` when available |
| `submitArcadeHighScore(gameIdOrPayload, maybeScore)` | POST `/api/gamification/arcade/high-scores`; prompts for pseudonym first if missing |
| `getArcadeHighScores(gameId)` | GET `/api/gamification/arcade/high-scores/:gameId`; returns up to 20 anonymous rows for current and future games |
| `renderArcadeHighScores(container, rows, status)` | Shared accessible Rank/Player/Score table; uses the container's document, constructs names as text, marks personal rows, and supports loading/empty/error captions. Exposed as `TaskItArcade.renderHighScores()` |
| `mountArcadeWithHighScores(frame, context, definition)` | Default opening/results flow; defers game mount until Start Game, binds `context.finishRound(score, message)` and `context.submitScore(score)` to one submission per run, stops gameplay before results, and ignores callbacks from previous rounds |
| `closeArcade()` | Gives normal Back/Escape to `handleBack()` first; from results/menu, reads any legacy exit score, dispatches `arcade:close`, unmounts, clears timers, and hides the modal. Forced app navigation with `updateHistory: false` bypasses internal Back handling |

**Unlock model:** the server returns enabled games from `arcade_games` ordered by `sort_order`. A user with N total achievements earned (any) may play the first N enabled games in this list; the identity of the achievements is irrelevant. Admins can manage order, metadata, enabled state, and script file from **Admin > Gamify > Arcade Games**.

**Anonymous high scores:** scoreboards are intentionally decoupled from social graph visibility. A score row stores `user_id` privately for abuse investigation and personal highlighting, but public table responses expose only `pseudonym`, `score`, rank, timestamp, and `isMine`. Game modules can submit by calling `window.TaskItArcade.submitScore({ gameId, score })`, dispatching `arcade:score` from `#arcadeOverlay`, or implementing `getHighScore()` / `getScore()` for the shell to read on close.

**Arcade Back behavior:** opening an arcade game pushes an app-history state. Browser/PWA Back first gives the active game a chance to handle the event through `handleBack()`, then closes the arcade and restores the previous TaskIt page/overlay state. This keeps game menu transitions and app navigation in the same Back flow.

**Shared score screens (v1.28.2):** new modules receive the host's opening and results screens automatically. `context.finishRound(score, message)` (or bound `context.submitScore(score)`) submits and shows Play Again; Back during play reads `getHighScore()` / `getScore()` and shows results, and the next Back leaves. The controller returns a null legacy exit score to prevent duplicate submission. Second Look, Labyrinth, and Whac-A-Bug register `highScoreScreens: 'game'` to keep their menus and call the same table renderer. Labyrinth calls the parent's renderer with an iframe-owned container and includes `/games/css/arcade.css`. See [the contributor guide](server/games/arcade-game-guide.md) for scoring formulas and lifecycle details.

**Game changes (v1.28.2):** Whac-A-Bug ramps every 15 elapsed seconds, caps spawn speed at 2.5×, shortens rewarding-bug lifetimes, increases error weight, and reduces golden weight/time rewards. Consumed bugs cannot score again during their animation. All seven games use finer integer scoring based on timing, accuracy, progress, or difficulty; existing score records are retained. Hangman uses a centred vertical layout and QWERTY rows. Job Search uses a 10×10 grid and a larger word list below it; generation retries crowded placements and has a guaranteed row-per-word fallback. Hangman's 303-word pool and Job Search's 301-word pool are restricted to 4–10 letters, with length weights `[1, 6, 24, 38, 24, 6, 1]` centred on seven; Job Search samples six unique targets without replacement.

**Arcade regression checks:** `scripts/test-arcade-high-scores.js` covers the shared renderer, default flow, Back/replay, safe pseudonyms, and native-menu reuse; `scripts/test-arcade-scoring.js` checks fine timing and scoring priorities across all seven games; `scripts/test-arcade-words.js` checks length bounds, uniqueness, sampled bell-curve frequencies, and 1,000 solvable grids; `scripts/test-whac-a-bug.js` checks difficulty, bonuses, single-hit scoring, results, and timer cleanup. `scripts/run-tests.js` discovers these automatically.

**Labyrinth port:** `/js/game-labyrinth.js` registers `gameId: "maze"` and loads `/labyrinth/labyrinth.html` in a same-origin iframe with an app-version query string. The iframe preserves the source game's single-page layout and broad page-level CSS without leaking selectors into `public/index.html`. Parent/iframe `postMessage` calls bridge TaskIt-owned operations: `getScores`, `submitScore`, `spendHintToken`, and `stateChanged`. The generic arcade token button calls a game-specific `spendToken()` hook when present, so Labyrinth spends a token for an extra hint instead of adding time. The parent arcade surface and the Labyrinth iframe both block two-finger scroll/pinch defaults with capture-phase non-passive handlers for multi-touch/native gesture events, while leaving normal single-finger taps available for buttons and menus. Do not apply broad `touch-action: none` rules to the iframe, `html`, `body`, or whole game surface; some mobile WebViews suppress iframe-internal tap activation when those are present. Joystick zones call `preventDefault()` only for their own touch controls.

**Labyrinth renderer:** Three.js is self-hosted at `/labyrinth/assets/vendor/three.min.js`, copied from exact-pinned `three@0.128.0`. The Labyrinth loader uses a same-origin `<script>` tag and keeps CDN fallback disabled. This avoids widening Helmet CSP to third-party script origins and avoids the source game's older `fetch` + `new Function` path, which would conflict with the no-`unsafe-eval` CSP hardening. Normal TaskIt launches require this Three/WebGL path; the older CPU ray renderer remains in the source as an emergency renderer but is no longer selected silently at startup. The service worker treats `/labyrinth/labyrinth.html` as a standalone static page and precaches the page and renderer asset; arcade wrapper scripts are loaded from their configured game files instead of a hard-coded service-worker game-script cache.

---

### 10.4 Key HTML Element IDs

| ID | Element | Purpose |
|---|---|---|
| `toastContainer` | div | Toast notification container |
| `update-banner` | div | "New version" update prompt |
| `landingPage` | div | Landing/marketing page |
| `authPage` | div | Auth form page |
| `appPage` | div | Main app container |
| `tasksPage` | div | Tasks view |
| `groupsPage` | div | Groups view |
| `progressPage` | div | Gamification/Progress view |
| `profilePage` | div | User profile/settings view |
| `adminPage` | div | Admin panel view |
| `taskGrid` | div | Task card list |
| `filterPanel` | div | Collapsible task filters |
| `filterActiveBadge` | span | Count of active filters |
| `filterToggleBtn` | button | Top-right floating popup toggle; `aria-controls`, `aria-expanded`, `aria-haspopup` |
| `filterPanel` | div, dialog role | Fixed-position popup, keyboard/outside dismissal; selection changes apply without closing |
| `clearFiltersBtn` | button | Inline × within Filters control; visible only with active filters |
| `removeFriendDialog` | native dialog | Modal confirmation, native focus containment and Escape cancellation; close clears pending selection |
| `filterAll/NotStarted/Started/Complete` | buttons | Status filter chips |
| `filterGroup` | select | Group filter dropdown |
| `filterType` | select | Type filter dropdown |
| `filterArchived` | checkbox | Show archived toggle |
| `filterAssignedToMe` | checkbox | Assigned-to-me filter |
| `tasksGamifStrip` | div | Gamification XP strip |
| `stripSkillName` | span | Static "Level" label in strip |
| `stripSkillBadge` | span | Overall level number in strip |
| `stripBarFill` | div | XP progress bar fill (overall level progress) |
| `stripXpSub` | div | XP subtitle text ("N XP to Level X+1") |
| `stripStreak` | div | Streak count in strip |
| `stripAchBadge` | div | Achievement unlock indicator |
| `taskModal` | div | Create/edit task modal |
| `taskEditId` | input | Hidden edit task ID |
| `taskType` | select | Type select in task form |
| `taskGroup` | select | Group select in task form |
| `taskDueDate` | input[date] | Due date (date only, no time — stored as midnight local) |
| `dueDateRelativeRow` | div | Relative-date shortcut row ("or in X days/weeks/months from now") |
| `taskRecurEnabled` | checkbox | Enable recurrence checkbox |
| `taskXpMultiplierRow` | div | XP multiplier row (group-only) |
| `taskXpMultiplier` | input | XP multiplier value |
| `assigneeRow` | div | "Assign To" form row — hidden until a group is selected |
| `assigneeContainer` | div | Assignee checkboxes container (inside `assigneeRow`) |
| `notesToggleBtn` | button | Notes collapsible toggle button |
| `notesToggleIcon` | span | Arrow icon inside notes toggle (▶ / ▼) |
| `notesPanel` | div | Collapsible notes panel (hidden by default; auto-expanded when editing a task with existing notes) |
| `fabMenu` | div | FAB popup menu (New Task / Sporadic / Goal) |
| `fabMenuOverlay` | div | Click-away overlay for FAB popup menu |
| `loginForm` | form | Login form |
| `registerForm` | form | Register form |
| `loginEmail` | input | Login email |
| `loginPassword` | input | Login password |
| `regUsername` | input | Registration username |
| `regEmail` | input | Registration email |
| `regPassword` | input | Registration password |
| `regConfirmPassword` | input | Registration confirm password |
| `regLocale` | select | Registration locale |
| `rememberMeMagic` | checkbox | Remember me (magic link) |
| `rememberMePassword` | checkbox | Remember me (password) |
| `otpCode` | input | 2FA OTP code input |
| `forgotEmail` | input | Forgot password email input |
| `resetNewPassword` | input | New password in reset form |
| `resetConfirmPassword` | input | Confirm password in reset form |
| `profileLocale` | select | Locale setting in profile |
| `currentPassword` | input | Current password in change form |
| `newPassword` | input | New password in change form |
| `confirmNewPassword` | input | Confirm new password |
| `changePasswordForm` | div | Change password form container |
| `changePasswordSection` | div | Change password toggle button |
| `groupList` | div | Group cards container |
| `createGroupModal` | div | Create group modal |
| `createGroupName` | input | New group name input |
| `joinGroupModal` | div | Join group modal |
| `joinGroupName` | input | Group invite name to join |
| `joinGroupKey` | input | Group shared key |
| `joinGroupXpShare` | checkbox | XP share preference on join |
| `notifyEmail7day` | checkbox | Email 7-day reminder toggle |
| `notifyEmail1day` | checkbox | Email 1-day reminder toggle |
| `notifyEmailOnday` | checkbox | Email on-day reminder toggle |
| `fabNewTask` | button | Floating action button (new task) |
| `feedbackMessage` | textarea | Feedback message input |
| `feedbackContactOk` | checkbox | Feedback contact consent |
| `cookieNotice` | div | Cookie consent banner |
| `navTasks/Groups/Progress/Profile/Admin` | buttons | Bottom navigation buttons |
| `authFooterVersion` | span | Version string in auth footer |

---

### 10.5 Pages / Views

The SPA has 5 main pages toggled by `showPage(page)`:

| `page` arg | Main div ID | Loaded by |
|---|---|---|
| `'tasks'` | `tasksPage` | `loadTasks()`, `loadGamificationProfile()` |
| `'groups'` | `groupsPage` | `loadGroups()` |
| `'progress'` | `progressPage` | `loadGamificationProfile()` |
| `'profile'` | `profilePage` | `loadBlockedUsers()`, `loadIcsLink()`, `refreshNotifications()` |
| `'admin'` | `adminPage` | `loadAdminPage()` (only if `currentUser.role === 'admin'`) |

Additionally there are overlay pages: `landingPage`, `authPage`.

Browser history is part of the app state after authentication. `showPage(page)` pushes or replaces `{ app:'taskit', page }`; task details add `{ detailTaskId }`; task create/edit modals add `{ modal:'task', modalTaskId }`; other `.modal-overlay` popups add an `overlays` stack. The global `popstate` listener closes the topmost visible overlay before calling `restoreAppState()`, so Back/Forward unwinds popup windows before returning to previous TaskIt! pages or leaving the app shell.

---

### 10.6 Authentication & Session Flow

**Token storage:**
- `rememberMe = true` → `localStorage` (persists across browser sessions)
- `rememberMe = false` → `sessionStorage` (cleared on browser close)

**Keys used:**
| Key | Storage | Content |
|---|---|---|
| `taskitToken` | localStorage / sessionStorage | JWT string |
| `taskitUser` | localStorage / sessionStorage | JSON `{ id, username, email, role, locale }` |
| `taskitCookieDismissed` | localStorage | `'1'` when cookie notice dismissed |
| `pendingInvite` | sessionStorage | Group invite token for post-login join |
| `pendingFriendInvite` | sessionStorage | Friend invite token for post-login accept |

**JWT payload:**
```json
{ "id": "<uuid>", "username": "...", "email": "...", "role": "user|admin", "locale": "en-GB" }
```
Expiry: 7 days (normal) or 30 days (`rememberMe = true`).

---

### 10.7 Storage Keys

| Key | Type | Purpose |
|---|---|---|
| `taskitToken` | localStorage / sessionStorage | JWT authentication token |
| `taskitUser` | localStorage / sessionStorage | Serialised user object |
| `taskitCookieDismissed` | localStorage | Cookie banner dismiss flag |
| `pendingInvite` | sessionStorage | Group invite token awaiting post-login use |
| `pendingFriendInvite` | sessionStorage | Friend invite token awaiting post-login use |

---

## 11. Frontend JS Files (`public/js/`)

| File | Description |
|---|---|
| `version.js` | Fetches `/api/version`, populates all `.page-version` elements with the version string |
| `qrcode.js` | Third-party QR code generator library — exposes global `QRCode` constructor |
| `game-hangman.js` | Hangman mini-game implementation; registers with `window.TaskItArcade.register({ gameId:'hangman', mount, unmount })` |
| `game-wordsearch.js` | Word search mini-game implementation; registers with `TaskItArcade` |
| `game-code-breaker.js` | Code Breaker mini-game — colour-code puzzle; registers with `TaskItArcade` |
| `game-whac-a-bug.js` | Whac-a-Bug mini-game — timed reaction game; implements `addTime(seconds)` for token extensions |
| `games/*.js` | Optional contributor game modules listed by Admin > Gamify > Arcade Games |

Arcade game module contract:

```js
window.TaskItArcade.register({
  gameId: 'my_game',
  mount(frame, context) {},
  unmount() {},
  addTime(seconds) {}, // optional
});
```

Game scripts are loaded after the app is already running, so modules must not rely on `DOMContentLoaded` for startup. The detailed contributor workflow lives at `/arcade-game-guide.html`.

---

## 12. Service Worker (`public/sw.js`)

**Constant:**
- `CACHE_NAME` — Set to `'taskit-__APP_VERSION__'` in source; the server replaces `__APP_VERSION__` with the real version string at runtime (via `/sw.js` dynamic endpoint).

**Precached static assets:**
```
'/', '/app.css?v=<version>', '/tailwind.css?v=<version>', '/manifest.json?v=<version>',
'/js/version.js?v=<version>', '/js/qrcode.js?v=<version>', '/js/game-labyrinth.js?v=<version>',
'/labyrinth/labyrinth.html?v=<version>', '/labyrinth/assets/vendor/three.min.js',
'/privacy-policy.html', '/user-guide.html', '/howto.html'
```

**Cache strategy:**
| Request | Strategy |
|---|---|
| `/api/*` | Network-first; returns `503` JSON on network failure |
| `/calendar/*` | Network-first |
| SPA navigate (not standalone pages) | Network-first; updates cached root shell (`/`) |
| Standalone pages, including `/labyrinth/labyrinth.html` | Network-first; cache fallback |
| Versioned assets with `?v=` | Network-first; cache fallback |
| Other static assets | Cache-first; falls through to network |

**HTTP cache headers:** all `.html` files are served with `Cache-Control: no-cache`, including standalone iframe documents such as `/labyrinth/labyrinth.html`. CSS is also revalidated. JavaScript remains long-lived/immutable at the HTTP layer, so app-owned dynamic script loaders must include release-specific `?v=` query keys.

**Lifecycle:**
- `install` — Opens `CACHE_NAME` cache, adds all static assets, `skipWaiting()`
- `activate` — Deletes all caches not matching `CACHE_NAME`, `clients.claim()`

---

## 13. PWA Manifest (`public/manifest.json`)

| Field | Value |
|---|---|
| `name` | `"TaskIt! – Task Management"` |
| `short_name` | `"TaskIt!"` |
| `start_url` | `"/"` |
| `display` | `"standalone"` |
| `orientation` | `"any"` |
| `background_color` | `"#f5f3ff"` |
| `theme_color` | `"#7c3aed"` |
| `lang` | `"en-GB"` |
| `categories` | `["productivity", "utilities"]` |
| `icons` | 72×72 through 512×512 (maskable + any purpose) from `/icons/` |
| `shortcuts` | "My Tasks" → `/?page=tasks` |

---

## 14. Gamification Engine — Detailed Mechanics

### 14.1 XP Events Catalogue

These are stored in `xp_events` and admin-configurable:

| Key | Default XP | Description |
|---|---|---|
| `signup` | 100 | Awarded on first registration |
| `create_task` | 10 | Awarded when a task is created |
| `create_group` | 25 | Awarded when a group is created |
| `send_app_invite` | 15 | Awarded when a friend invite link is generated |
| `send_group_invite` | 15 | Awarded when a group invite is sent |
| `complete_task` | 50 | Base XP per task completion (before multiplier) |
| `recycle_drop` | 15 | Awarded when the user recycles (discards) a pending loot drop |
| `complete_subtask` | 5 | Awarded each time a sub-task checklist item is ticked off |

All event XP goes to the `'Activity'` skill via `awardEventXp()`.  
Task-completion XP goes to the skill matching the task type name via `awardTaskXp()`.

Both functions compare the **overall level** (computed from total XP across all skills) before and after the award. If the overall level increases, 3 Arcade Tokens are granted.

---

### 14.2 Achievements Catalogue

| Key | Name | Condition | Arcade Game (slot #) |
|---|---|---|---|
| `first_task` | First Steps | Complete 1 task | Hangman (slot 1) |
| `task_10` | Getting Started | Complete 10 tasks | Wordsearch (slot 2) |
| `task_50` | On a Roll | Complete 50 tasks | Whac-a-Bug (slot 3) |
| `task_100` | Centurion | Complete 100 tasks | Code Breaker (slot 4) |
| `task_500` | Task Master | Complete 500 tasks | *(in development, slot 5)* |
| `detail_oriented` | Detail Oriented | Add 50 progress notes | *(in development, slot 6)* |
| `early_bird` | Early Bird | Complete 10 tasks before due date | *(in development, slot 7)* |
| `type_explorer` | Type Explorer | Complete tasks across 5 different types | *(in development, slot 8)* |
| `skill_level_5` | Specialist | Reach **overall level 5** | *(in development, slot 9)* |
| `skill_level_10` | Master of the Craft | Reach **overall level 10** | *(in development, slot 10)* |
| `streak_3` | Hat Trick | Recurring task streak of 3 | Hat Trick *(in development, slot 11)* |
| `streak_7` | Lucky Streak | Recurring task streak of 7 | Lucky Draw *(in development, slot 12)* |
| `streak_30` | Unstoppable | Recurring task streak of 30 | *(in development, slot 13)* |

**Arcade unlock model:** games unlock by achievement *count*, not identity. A user with N achievements earned (any) may play the first N enabled games returned from `arcade_games` by `sort_order`. The "Arcade Game" column shows the seeded/default slot; admins can change titles, enabled state, order, and script file from **Admin > Gamify > Arcade Games**. When a new enabled game is released at slot N, all users with >= N achievements gain access automatically.  
The Progress **Games** section displays all enabled game cards separately from achievements, with titles and descriptions on separate lines. Unlocked games use the purple `gamif-ach-game-ready` style. Locked game buttons are disabled and share the `gamif-ach-locked` style with locked achievements; a short prompt gives the remaining achievement count required to unlock each game.

The `skill_level_5` and `skill_level_10` achievements check the user's **overall level** (computed from total XP across all skills), not any individual skill's level.

Achievement IDs are identical to their keys (deterministic across restarts).  
Checking is triggered by: task completion, note creation, gamification opt-in.

---

### 14.3 Level Formula

```
xpThresholdForLevel(n) = 100 × (n-1) × n / 2

Level 1: 0 XP required
Level 2: 100 XP (cumulative)
Level 3: 300 XP
Level 4: 600 XP
Level 5: 1000 XP
Level n: 50 × n × (n-1)

computeLevel(xp) = max(1, floor( (1 + sqrt(1 + 4×xp/50)) / 2 ))
```

**Overall level** is derived from `totalXp` (the sum of XP across all `user_skills` rows for the user).  
`xpToNextLevel` = `xpThresholdForLevel(level + 1) - totalXp`

Individual skill rows in `user_skills` still store a `level` column (updated on each XP award for historical purposes), but the displayed level everywhere in the UI is the overall level computed from `totalXp`.

---

### 14.4 XP Breakdown Display

The Progress page **⭐ XP Breakdown** section renders:

1. An **SVG donut chart** — each skill is a coloured segment sized proportionally to its share of `totalXp`. Hovering/tapping a segment shows the skill name and XP as a tooltip.
2. A **legend table** — skill name, exact XP, and percentage of total, sorted by XP descending.

Skills are returned from `GET /api/gamification/profile` sorted by `xp DESC`. The `xpThresholdForLevel` helper function is duplicated in the frontend as a pure JS function to compute the current-level progress without a round-trip.

---

### 14.5 Streak System

**Tracking:** `streak_current`, `streak_longest`, `streak_frozen` columns on `tasks`.

**On task completion (`PATCH /:id/status` with `status='complete'`):**
1. `computeNewStreakValues(current, longest, frozen, completedAt, dueDate)` is called (pure, no DB).
2. If completed on time (`completedAt <= dueDate`) → `newStreak = current + 1`
3. If late but `streakFrozen = true` → freeze absorbs the miss; `newStreak = current + 1`, `freezeConsumed = true`
4. If late and not frozen → `newStreak = 0`
5. `newLongest = max(longest, newStreak)`
6. New occurrence inherits `streak_current = newStreak`, `streak_longest = newLongest`, `streak_frozen = 0`

**Hourly scheduler (`resetOverdueStreaks()`):**
- Frozen overdue tasks: clears `streak_frozen` (freeze absorbs the miss)
- Unfrozen overdue tasks: sets `streak_current = 0`

**Freeze credits:**
- +1 awarded per task completion (if gamification enabled)
- Spending 1 freeze: atomic DB transaction: `freeze_credits - 1` + `streak_frozen = 1`

---

### 14.6 Title Tiers

Dynamic title = overall-level-based prefix + skill-qualifier from the skill with highest XP:

| Overall level | Title format |
|---|---|
| ≥ 10 | `"Guru of <SkillName>"` |
| ≥ 7 | `"Master <SkillName>"` |
| ≥ 5 | `"Expert <SkillName>"` |
| ≥ 3 | `"Skilled <SkillName>"` |
| ≥ 1 | `"Apprentice <SkillName>"` |

Returned as `null` if the user has no skills yet or gamification is disabled.

---

## 15. Email / SMTP System

Mail configuration is stored in the `smtp_settings` table (singleton, id=1). Settings are read **at send time** (not cached), so changes via the admin UI take effect immediately.

**Mail functions called and when:**

| Function | Triggered by |
|---|---|
| `sendMagicLink(to, token, baseUrl, 'verify')` | POST `/api/auth/register` |
| `sendMagicLink(to, token, baseUrl, 'login')` | POST `/api/auth/magic-link` |
| `sendOTP(to, code)` | POST `/api/auth/login` (step 1) |
| `sendPasswordReset(to, token, baseUrl)` | POST `/api/auth/forgot-password` |
| `sendGroupInvite(to, groupName, inviteUrl, inviterName)` | POST `/api/groups/:id/invite/email` |
| `sendTaskReminder(to, task, label)` | Hourly scheduler |

**Fallback behaviour:** When SMTP is not configured or `enabled = 0`, all send functions silently skip the actual send and log the link/code to the server console at `info` level. This means magic links still "work" in development — the admin just needs to check the server logs.

---

## 16. Recurring Tasks — Spawn Logic

When a recurring task is completed (`PATCH /:id/status` with `status='complete'`):

1. `computeNextDue(task.due_date, task.recur_interval, task.recur_unit)` calculates the next due date.
2. A **new task row** is INSERTed with:
   - Same `title`, `details`, `type_id`, `created_by`, `group_id`
   - Same notification flags
   - `status = 'not_started'`
   - `archived = 0`
   - `due_date = nextDue`
   - `streak_current`, `streak_longest` from `computeNewStreakValues()`
   - `streak_frozen = 0`
   - Same `xp_multiplier`
3. All assignees from the completed task are copied to the new task.
4. All **sub-tasks** from the completed task are copied to the new task with `completed = 0`, `completed_by = NULL`, `completed_at = NULL` — so the checklist is ready to be worked through again in the next recurrence.
5. The **original task** is archived (`archived = 1`).
6. This is done in a single `db.transaction()`.

When a recurring task is **deleted** (by creator or group admin), the same spawn logic runs first (copying assignees and sub-tasks to the new occurrence with reset completion state, then preserving the schedule), then the original row is deleted.

The `PATCH /:id/fast-forward` endpoint advances the due date by one interval **without** completing the task — useful for skipping an occurrence while preserving the task's active status. It also clears `task_reminders_sent` for the task so reminders re-fire against the new date.

**`computeNextDue(dueDateMs, interval, unit)` behaviour:**
| unit | operation |
|---|---|
| `'days'` | `d.setDate(d.getDate() + interval)` |
| `'weeks'` | `d.setDate(d.getDate() + interval * 7)` |
| `'months'` | `d.setMonth(d.getMonth() + interval)` |
| `'years'` | `d.setFullYear(d.getFullYear() + interval)` |

---

## 17. ICS Calendar Feed

**URL format:** `GET /calendar/<ics_token>/tasks.ics`

- `ics_token` is a 64-char lowercase hex string (32 random bytes) stored in `users.ics_token`.
- No JWT required — the token acts as the secret.
- The token can be rotated via `POST /api/users/me/ics-token/rotate`.
- Returns a `text/calendar` response conforming to iCalendar RFC 5545.
- Includes all non-archived tasks with a `due_date` that the user owns, is assigned to, or can access via group membership.
- VEVENT fields: `UID`, `SUMMARY` (with group prefix), `DESCRIPTION` (details, type, group, status), `DTSTART`, `DTEND`, `DTSTAMP`, `CREATED`.
- Long lines are folded at 75 chars per RFC 5545 §3.1.
- `PRODID: -//TaskIt!//TaskIt! Task Manager//EN`
- `X-WR-CALNAME: TaskIt! – <username>`
- UID domain: `<task.id>@<BASE_URL hostname>` (falls back to `taskit.jahosi.co.uk`)
- Cache-Control: `no-store, no-cache, must-revalidate`

---

## 18. Web and PWA

The supported client is the web application in `public/`, served by the Node.js backend. It runs in desktop and mobile browsers and can be installed through the browser's install or Add to Home Screen option.

`public/manifest.json` supplies installation metadata and icons. `public/sw.js` supplies the service worker, offline cache fallback, and browser push handling. Installable PWA support uses the same application and build workflow as the website.

---

## 19. Scripts Directory

| File | Description |
|---|---|
| `scripts/generate-icons.js` | Node.js script — reads a source image and generates all 8 PWA icon sizes (72×72 through 512×512 PNG) into `public/icons/`. Run manually when updating the app icon. |

---

## 20. Build System & NPM Scripts

All scripts are defined in `server/package.json`:

| Script | Command | Description |
|---|---|---|
| `build:css` | `tailwindcss -i src/css/input.css -o ../public/tailwind.css --minify` | Compiles and minifies Tailwind CSS |
| `build` | `npm run build:css && tsc` | Full production build: CSS then TypeScript |
| `start` | `node dist/index.js` | Start compiled production server |
| `dev:css` | `tailwindcss ... --watch` | Watch mode for Tailwind CSS |
| `dev` | `tsx watch src/index.ts` | Development server with hot-reload via tsx |

**TypeScript output:** `server/dist/` (`.js` files, configured in `tsconfig.json`)

**Production runtime dependencies:**

| Package | Version | Purpose |
|---|---|---|
| `bcryptjs` | ^2.4.3 | Password hashing (10 rounds) |
| `better-sqlite3-multiple-ciphers` | ^12.8.0 | Synchronous SQLite with optional encryption |
| `dotenv` | ^17.4.1 | Environment variable loading |
| `express` | ^4.18.3 | HTTP server framework |
| `express-rate-limit` | ^8.3.2 | IP/user-based rate limiting |
| `helmet` | ^8.1.0 | Security HTTP headers |
| `jsonwebtoken` | ^9.0.2 | JWT sign/verify |
| `node-cron` | ^4.2.1 | Cron scheduler (1× hourly) |
| `nodemailer` | ^8.0.5 | SMTP email sending |

---

## 21. Security Model Summary

| Layer | Mechanism |
|---|---|
| Passwords | bcryptjs, 10 rounds; max 128 chars to prevent bcrypt truncation exploitation |
| OTP codes | SHA-256 hashed before storage; timing-safe comparison on verify |
| JWT | HMAC-SHA256 (`HS256`); 7-day or 30-day expiry; re-verified against DB on every request |
| Magic tokens | 32 cryptographically random bytes (hex); 15-min TTL; single-use; `purpose` field prevents cross-purpose reuse |
| Friend keys | Timing-safe comparison; whitespace and case normalised before compare |
| Account lockout | After `MAX_LOGIN_ATTEMPTS` (default 5) failures; `LOCKOUT_MINUTES` (default 30) duration |
| Database encryption | Optional AES via SQLCipher (`DB_ENCRYPTION_KEY`); raw-key form (`x'hex'`) avoids KDF |
| SQL injection | All user input passed as `?` parameters; SQL structure never interpolated from user data (column/table names validated against `VALID_IDENTIFIER` regex before ALTER TABLE in migrations) |
| Rate limiting | 3-tier: auth (20/15min), general (200/15min), authenticated (2000/15min per user ID) |
| CORS | Explicit allowlist; wildcard (`*`) disallows credentials; `Vary: Origin` header set |
| CSP | Via Helmet; `'unsafe-inline'` retained for scripts (inline SPA architecture); `frame-src` / `child-src` allow `'self'` for the same-origin Labyrinth iframe plus Cloudflare Turnstile |
| ICS token | 32 random bytes; acts as bearer secret; rotatable |
| SMTP password | Stored plaintext in `smtp_settings.pass` (admin-only accessible table) |
| Email enumeration | Magic link, forgot-password, and OTP endpoints always return `200` regardless of whether the email exists |

---

## 22. Inter-component Data Flow Diagrams

### Task Creation Flow

```
User fills task form in SPA
        │ POST /api/tasks
        ▼
handleTaskSubmit() in index.html
  → api('POST', '/tasks', { title, typeId, groupId, assigneeIds, dueDate,
                             recurInterval, recurUnit, notify*, xpMultiplier })
        │
        ▼
tasks.ts POST / handler (authMiddleware → user verified)
  1. Validate typeId exists
  2. Validate groupId membership (if provided)
  3. Validate xpMultiplier (group gamification_enhanced required)
  4. INSERT tasks row
  5. awardEventXp(userId, 'create_task') → user_skills 'Activity'
  6. INSERT task_assignees only when groupId is selected, using IDs validated against group_members
  7. INSERT user_alerts for each assignee ≠ creator
  8. SELECT back the new task
        │
        ▼
201 JSON { task + assignees }
        │
        ▼
loadTasks() → renderTasks()
```

### Task Completion Flow (Recurring)

```
User taps Complete in SPA
  → quickStatus('complete')
  → Complete task? popup
  → Complete task button, or Copy to new task
  → quickStatus('complete', true)
  → api('PATCH', '/tasks/:id/status', { status: 'complete' })
        │
        ▼
tasks.ts PATCH /:id/status
  1. Validate access (creator / group task assignee / group member)
  2. UPDATE tasks SET status='complete', completed_at=now, completed_by=userId
  3. Load full task from DB
  4. If recur_interval set:
     a. computeNewStreakValues() (pure)
     b. computeNextDue() → nextDue
     c. TRANSACTION:
        - INSERT new task with next due, streak values, xp_multiplier
        - Copy assignees
        - UPDATE old task SET archived=1
  5. Gamification (non-critical try/catch):
     a. awardTaskXp(userId, typeId, xpMultiplier) → user_skills[typeName]
     b. awardFreezeCredit(userId) → users.freeze_credits +1
     c. consumeFreezeCredit(userId) if freeze was consumed
     d. checkAndGrantAchievements(userId) → user_achievements
        │
        ▼
200 JSON { updated task }
        │
        ▼
SPA: loadTasks() + loadGamificationProfile() → renderGamifStrip()
```

### Authentication Flow (Password, with Optional Email OTP)

```
1. User enters email + password
   → POST /api/auth/login
   → bcrypt.compareSync(password, hash)
   → Check email verification and account lockout
   → If two_factor_enabled=0: issue JWT immediately; skip steps 2–3
   → Generate 6-digit OTP; store SHA-256 in otp_tokens; email via sendOTP()
   ← { status: 'otp_required', sessionId: <uuid> }

2. SPA stores sessionId in _otpSessionId; shows OTP input modal

3. User enters OTP
   → POST /api/auth/verify-otp { sessionId, code, rememberMe }
   → SHA-256(submitted code) timingSafeEqual stored hash
   → Mark otp_tokens.used = 1
   → jwt.sign({ id, username, email, role, locale })
   ← { token, user, rememberMe }

4. SPA calls storeAuth() → localStorage/sessionStorage
5. initApp() loads data, shows tasks page
```

### Hourly Scheduler Flow

```
node-cron: '0 * * * *'
        │
        ├─► sendReminders()
        │     For each REMINDER_WINDOW:
        │       Query tasks with due_date in window,
        │       not complete, not archived,
        │       notify_email=1, no reminder sent yet
        │       For each task:
        │         Collect creator + assignees for group tasks only
        │         sendTaskReminder() via SMTP
        │         INSERT task_reminders_sent
        │
        └─► resetOverdueStreaks()
              UPDATE tasks SET streak_frozen=0
                WHERE overdue AND frozen (freeze absorbs miss)
              UPDATE tasks SET streak_current=0
                WHERE overdue AND not frozen AND streak_current > 0
```

---

*End of Technical Reference Manual — TaskIt! v2.3.1*



### Verified signup referrals

`users.referral_code` is allocated lazily with three distinct random short words and a unique database index. `referrals` stores one immutable inviter per new account, bound during registration. Email verification credits the referral and checks achievements in the same transaction; token retries and subsequent logins cannot credit it twice. Invalid referral codes are ignored so registration can proceed. Existing verified accounts and self-referrals cannot be attributed. New achievements are `referral_1`, `referral_5`, and `referral_10`. Counts accumulate with gamification disabled; enabling it checks earned milestones. Referral records cascade when either account is deleted, so totals describe surviving referred accounts. No XP is awarded for referral events. Shared links and saved attribution have no timeout. Codes belonging to deleted users are silently ignored at registration; if a code is later reassigned, new signups credit its current verified owner. Existing accounts are never retroactively attributed.
