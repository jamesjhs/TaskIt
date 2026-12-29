# TaskWhack Alexa integration

The implementation runs inside the existing TaskWhack Express application and uses the same database and user accounts. No Lambda function, separate task database, or AWS hosting is required. The public skill endpoint and account-linking pages use **https://www.taskwhack.com**. Amazon still provides speech recognition, skill distribution and reminder delivery.

This repository contains the server implementation, an Alexa skill manifest, UK/US English interaction models and an account-linking configuration example. It has **not been deployed, registered, built or certified in an Amazon developer account**. No Alexa Skills Kit connector was available in the connected plugin directory, ASK CLI was not installed in this workspace, and the browser access host was unavailable when console access was attempted. These are standard ASK assets that can be imported in the Alexa developer console or used with ASK CLI/SMAPI.

## Implemented behaviour

| Request | Behaviour |
| --- | --- |
| “Alexa, open task whack” | Reads outstanding tasks, due dates, recurrence and outstanding checklist items. |
| “What tasks do I have?” | Lists personal tasks and group tasks the user created or was explicitly assigned; membership alone does not grant access. Completed and archived tasks are excluded. |
| “Next” | Reads the next three tasks, or next five subtasks when viewing a checklist. |
| “List subtasks for pay bills” | Reads pending subtasks for the exact task title. Duplicate titles require renaming in the web app. |
| “Create a task” / “Create a task called wash dishes” | Prompts for title, due date, recurrence and subtasks, then asks for confirmation before saving. |
| “Remind me about pay bills” | Prompts for a time on that task's due date, confirms the date/time/time zone and requests reminders permission when needed. |

On Echo Show, list responses and task confirmations include an Alexa Presentation Language (APL) text screen. Voice-only devices receive speech and an Alexa app card. New tasks are personal Routine tasks, inherit existing notification defaults and use the app's normal recurrence fields and creation XP. Subtasks are stored in the existing checklist table.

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

## Server configuration

Set these on the production server (examples are in `server/.env.example`):

```dotenv
ALEXA_SKILL_ID=amzn1.ask.skill.YOUR_SKILL_ID
ALEXA_CLIENT_ID=taskwhack-alexa
ALEXA_CLIENT_SECRET=YOUR_LONG_RANDOM_CLIENT_SECRET
ALEXA_REDIRECT_URIS=EXACT_COMMA_SEPARATED_REDIRECT_URLS_FROM_YOUR_SKILL_CONSOLE
```

Generate and store a strong random client secret in your normal secret store. Use the same client ID and secret in the developer console. Do not place real secrets in the checked-in account-linking example. All four variables are required to enable the endpoints; an incomplete configuration returns HTTP 503. Existing JWT, database encryption, HTTPS and trusted-proxy settings continue to apply.

The redirect URI list must contain the exact HTTPS callback URLs Amazon displays for **your** skill, including each regional callback needed for your users. Do not enter TaskWhack URLs in this list, use a wildcard, or copy somebody else's vendor ID. The application validates the exact redirect URI again when redeeming the code.

Build and deploy through the existing TaskWhack deployment process, then restart the server:

```powershell
npm ci
npm run build
npm start
```

The database adds four tables automatically at startup: `alexa_link_requests`, `alexa_oauth_codes`, `alexa_oauth_grants` and `alexa_requests`. Back up the production database using the existing process before deploying schema changes.

## Alexa developer console setup

1. Sign in to [Alexa developer console](https://developer.amazon.com/alexa/console/ask) with the account that will own TaskWhack. Create a custom skill, UK English (and optionally US English), with your own hosting. Use the invocation name **task whack**.
2. Import the draft manifest in `alexa/skill-package/skill.json` through the console JSON editor or ASK tooling. Review the distribution/privacy declarations, add store icons and reviewer credentials, and complete any remaining publishing fields before certification. The supplied package is a development starting point, not a certification guarantee.
3. Set the HTTPS endpoint to `https://www.taskwhack.com/api/alexa/skill`. Select a certificate issued by a trusted certificate authority. This route must reach Node without a browser challenge, authentication redirect or CDN body transformation. Other TaskWhack routes retain their normal protections.
4. Import `alexa/skill-package/interactionModels/custom/en-GB.json` in the interaction model JSON editor. Import the matching `en-US.json` for US English. Save and **Build Model**. Local tests validate application behaviour; Amazon's build is still required to validate and train the interaction model.
5. Enable **Alexa Presentation Language** under Interfaces, including rectangular Echo Show viewports. Enable **Reminders** under Permissions. No address, contacts or general notification permission is required.
6. Enable Account Linking using **Authorization Code Grant**. Set authorization URI to `https://www.taskwhack.com/alexa/authorize` and access token URI to `https://www.taskwhack.com/alexa/token`. Use **HTTP Basic** client authentication and the configured client ID and secret. Add both scopes, `tasks:read` and `tasks:write`. Disable “Allow users to enable skill without account linking”. Domain: `www.taskwhack.com`. See `alexa/account-linking.example.json` for the equivalent API structure.
7. Copy Amazon's displayed regional redirect URLs into `ALEXA_REDIRECT_URIS`. Set `ALEXA_SKILL_ID` to this skill's ID and deploy/restart with all configuration values present.
8. Enable development testing. Use the Alexa app signed in to the same developer/test account to enable the skill, sign in with an existing verified TaskWhack account and explicitly approve the connection. Normal TaskWhack CAPTCHA, OTP and email sign-in still apply. Both login and consent must remain on the same `www.taskwhack.com` origin.
9. Test on a real Echo and Echo Show. Amazon simulator limitations mean an API mock or simulator alone cannot verify audible reminder delivery. Request a reminder for a future due task, grant permission, confirm the time zone and check its delivery. Test denied permission, disconnected accounts and shared-device privacy as well.
10. Complete Amazon certification and distribution before promising availability to other users. Keep reviewer credentials out of source control and use a dedicated test account with example tasks.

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
- Request IDs, responses and draft state are retained for twenty-four hours to deduplicate delivery retries. A request already in progress or interrupted before its result was persisted is not automatically retried; the user is told to check the app. This avoids silently creating duplicate tasks or reminders after an uncertain result.
- Amazon API requests use an allowlist of the three documented regional endpoints, bounded timeouts and no redirects. Secrets, Amazon API tokens and task contents are not written to application error logs.

## Verification

```powershell
npm run build
node scripts/test-alexa.js
node scripts/test-public-auth.js
```

The integration test uses an in-memory database and mocked Amazon API. It covers OAuth redirect validation, consent, code expiry and replay, refresh rotation, account and group isolation, subtasks, paged lists, confirmed creation and recurrence fields, duplicate deliveries, reminder permission and scheduling, changed deadlines, time zones/DST, signature rejection, skill-ID checks and revocation. `npm test` also runs this script as part of the existing test discovery.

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
