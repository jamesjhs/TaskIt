# Site-specific Turnstile CAPTCHA configuration

TaskIt/Jahosi and TaskWhack use independent saved key pairs. Both TaskWhack
hostnames share one widget. The request `Host` selects the configuration;
`Origin` and `X-Forwarded-Host` do not select a widget.

| Configuration | Registration hostnames | Initial public site key |
|---|---|---|
| TaskIt! / Jahosi | `taskit.jahosi.co.uk` | `0x4AAAAAADHG9MF8L5deVmZ2` |
| TaskWhack! | `taskwhack.com`, `www.taskwhack.com` | `0x4AAAAAAGcjuEvTtnGDl2RX` |

## Setup through Superuser

1. Rebuild and restart the app. Existing TaskIt settings are preserved by the
   database migration; no secret is copied into the TaskWhack configuration.
2. Open **Admin → Superuser → Turnstile / CAPTCHA** from either site.
3. In each site's form, confirm the public site key and enter the secret from
   that same existing Cloudflare widget directly into its password field.
4. Enable registration CAPTCHA for that site and save its form. Each form saves
   independently, and changes apply immediately without another restart.
5. In Cloudflare, ensure the existing widgets authorise their respective
   registration hostnames. Do not create replacement widgets for these keys.

Saved secrets are never returned to the browser. A blank secret field retains
that site's current secret. Changing a saved site key requires its matching new
secret. The SMTP, VAPID, account and task settings remain independent of this.

TaskWhack CAPTCHA starts enabled with no secret. Registration is blocked until
its matching secret is entered or an administrator explicitly disables that
site's CAPTCHA. An incomplete configuration never falls back to another secret.
Existing TaskIt enabled/disabled status is retained.

## Verification

The registration widget submits the action `signup`. The existing backend calls
Cloudflare Siteverify using the selected site's saved secret and requires a
successful result with that action and the exact frontend hostname. Tokens from
another site/hostname, missing metadata, expired tokens and replayed tokens are
rejected before an account is created. Verification-service errors fail closed.

The browser receives only `{ site_key, enabled }` from `GET /api/auth/turnstile`,
with caching disabled. This endpoint automatically selects the site's profile.
Admin reads also disable caching and return only `secret_key_configured`, never
the secret value. Logs do not include secrets or challenge tokens.

Loopback hostnames are permitted for verification only outside production. For
local testing with real widgets, the frontend hostname must also be authorised
in Cloudflare. Local host aliases preserve the real site's profile selection.

After entering secrets, verify one genuine registration on each host and try
reusing the consumed token; the second request must fail. Automated tests use
stubbed Siteverify responses and cannot establish that a real key pair is valid.

## Admin API

All settings routes require authentication and the admin role.

- `GET /api/admin/turnstile/taskit` and `/taskwhack`: retrieve each configuration
  without its secret.
- `PUT /api/admin/turnstile/taskit` and `/taskwhack`: save `{ site_key, secret_key,
  enabled }` for that site. `secret_key` may be omitted or blank to retain it.
- Legacy `GET`/`PUT /api/admin/turnstile` addresses TaskIt for compatibility.

Site IDs are fixed: `turnstile_settings.id=1` for TaskIt and `id=2` for TaskWhack.
Unknown site IDs are rejected. The legacy singleton table migrates atomically
without changing the existing row's key pair, enabled flag or timestamp.

## Optional environment seeding

Prefer the Superuser forms on an existing installation. Environment values only
seed missing rows and never overwrite saved administrator settings.

- TaskIt: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`.
- TaskWhack: `TASKWHACK_TURNSTILE_SITE_KEY`, `TASKWHACK_TURNSTILE_SECRET_KEY`.

Keep any environment file ignored by git; never put secrets in source files,
command arguments or chat. Existing-widget retrieval is optional when secrets
are entered directly into Superuser. Cloudflare's guarded retrieval procedure
is at https://developers.cloudflare.com/turnstile/spin/prompt.md.
