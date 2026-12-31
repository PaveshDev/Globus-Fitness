# Globus Fitness Club

Globus Fitness connects the [club website](https://globus-fitness.vercel.app/), front desk and WhatsApp to one membership record. Members can join, submit a transfer receipt, check coverage and ask questions by text or voice. Staff record cash sales. The club administrator verifies bank transfers, manages prices and assigns staff access.

[![Animated path from a WhatsApp voice note through transcription and schedule lookup to a reply](client/public/agent-preview.svg)](https://globus-fitness.vercel.app/agent-tour.html)

**[Open the interactive WhatsApp walkthrough](https://globus-fitness.vercel.app/agent-tour.html)** · [Run locally](#local-development) · [Agent configuration](server/AGENTS-README.md) · [WhatsApp pairing](BAILEYS_SETUP.md)

Choose **Voice note**, **Receipt**, **Fitness tips** or **Staff login**. Pause, move one step at a time or replay the conversation. The walkthrough uses fictional examples and makes no account, messaging or model requests. GitHub displays the preview. The controls run on the website.

## From a message to a reply

A member asks “Nalaiki gym open panratha?” on Saturday. The voice agent turns the note into text. The concierge resolves “tomorrow” in Sri Lanka, checks the Sunday closure and replies in Tamil with Monday’s hours. A question about an individual payment follows a different path and uses the sender’s own records.

| Component | Responsibility |
| --- | --- |
| [WhatsApp intake](server/src/agents/whatsapp.js) | Match the sender, check timestamps and consent, and deduplicate inbound messages. |
| [Supervisor](server/src/agents/supervisor.js) and [worker](server/src/agents/worker.js) | Queue jobs in PostgreSQL, enforce pauses, track delivery and run scheduled work. |
| [Voice agent](server/src/agents/voice.js) | Validate short recordings and transcribe eligible notes using Whisper. |
| [Concierge](server/src/agents/concierge.js) | Combine recent context, club hours, current fees and account data. Route eligible fitness questions to [coaching](server/src/agents/fitness.js). |
| [Receipt review](server/src/agents/receipts.js) and billing | Check uploaded evidence and flag discrepancies. An administrator checks the actual deposit before approving a transfer. |
| Admission watchdog, renewals and overdue accounts | Check deadlines, send eligible reminders and flag overdue plans for follow-up. |
| [Group onboarding](server/src/agents/groupOnboarding.js) | Check admission, coverage and participation before adding a member or offering an invitation. |
| [Account recovery](server/src/agents/accountRecovery.js) | Deliver verification codes and staff invitations without putting reusable passwords into messages. |

The language model can help interpret a question or suggest budget-friendly Sri Lankan meals. The server checks admission and current paid coverage before providing fitness coaching. Model output cannot approve a payment or grant a role.

## Using the dashboards

| Role | Where to go | What to do |
| --- | --- | --- |
| Member | `/member` | View membership dates, upload a receipt and review personal payments. |
| Walk-in staff | `/admin` | Register visitors, find a member by phone and record admission, renewal or day-pass cash. Another cashier must record the staff member’s own payment. |
| Staff with membership | **Front desk** / **My membership** | Switch areas with one login. Personal enrollment and work permissions remain separate. |
| Club administrator | `/admin` | Review slips, reconcile walk-in cash, manage fees, assign staff and monitor WhatsApp. |

### Staff invitations

1. Open **Manage walk-in staff**. Select **New staff** or find an **Existing account** by phone. Gym enrollment is optional. Promotion preserves existing membership history and signs out previous sessions.
2. Check the number and enter your administrator password. The account recovery worker queues a WhatsApp welcome with a single-use login code.
3. The recipient signs in with the phone number and code within 15 minutes. The setup session permits password creation only. After saving, sign in again with the new password.
4. For a missing or expired invitation, check the WhatsApp connection and worker status. Look up the account under **Existing account** and choose **Resend one-time code**. Reissuing invalidates the earlier code. Active setup sessions must finish or expire first.

### Staff membership options

In **Manage walk-in staff**, the club administrator can select a new hire or look up an existing account by phone. Staff sign in once and use **My membership** for personal gym access.

| Option | What happens |
| --- | --- |
| Staff only | Front desk access with no personal gym enrollment or admission reminders. |
| Regular | Existing coverage stays in place. If admission remains unpaid after 48 hours without a pending receipt, WhatsApp sends one inactive notice and stops reminders. The staff login still works. Late admission starts 30 days of coverage on approval. |
| Complimentary | The administrator grants gym access without recording a payment. Billing pauses and no admission or renewal is due. Revoking the grant restores regular billing using the original paid dates. |

The system records grants and revocations in the audit log. Resolve pending receipt reviews before changing coverage. Staff cannot grant themselves access or record their own cash payments.

### Payments

The one-time LKR 2,500 admission covers the first 30 days from membership registration. The administrator sets the monthly and day-pass prices in **Manage fees**. New quotes use the saved rates. Existing payments retain their recorded amounts.

For a bank transfer, compare the original receipt, payer and amount with the club’s bank statement. Enter the statement transaction ID in **Slip review → Verified bank reference** and confirm the decision. Investigate conflicting details before approval. A pending receipt does not activate coverage.

## Project map

- [client/src](client/src) holds the React 19 and Vite site, authentication forms and dashboards.
- [server/src/routes](server/src/routes) exposes the Express 5 API. [Services](server/src/services) implement accounts, fees and payment rules.
- [server/prisma](server/prisma) contains the Prisma 7 PostgreSQL schema, migrations and seeds.
- [server/test](server/test) contains unit and integration tests. [client/public](client/public) contains the standalone walkthrough.

### Receipt file retention

In **Slip review → Older receipts**, the main administrator can inspect pending files from previous months. Confirming approval or rejection removes the original file in the same transaction. Download a copy before confirming if needed. A failed decision leaves the file intact.

The background worker schedules one cleanup per Sri Lanka calendar day for the configured payment environment. The supervisor and receipt agent must be running. It keeps every file uploaded during the current month. In April, for example, reviewed March files are eligible for cleanup from April 1 at midnight in Sri Lanka. For earlier uploads it permanently clears the original image or PDF and download link only after approval or rejection. Pending reviews, unreviewed files and chargebacks are protected regardless of age. An old upload reviewed today can expire on the next run.

Payment records, extracted details, bank references, review decisions and duplicate detection hashes remain. This rule is independent of the unpaid registration cleanup switch. It does not delete WhatsApp messages or external copies.

### WhatsApp voice notes

The Baileys worker accepts regular direct WhatsApp voice notes from opted-in members. Administrators can pause **WhatsApp voice notes** independently under **AI agents**. Voice notes must be Ogg Opus, up to 60 seconds and 2 MiB. View-once notes, groups and audio attachments are ignored. The app sends the recording to Groq Whisper Large V3 Turbo for transcription when Groq and privacy review are enabled. Inform members about external processing and ask them to keep passwords and verification codes out of recordings.

The queue holds an encrypted, sender-bound download reference until claimed. Jobs expire after ten minutes. Audio and the raw transcript are processed in memory. The concierge uses recent context and the same membership checks as text chat. Responses are text. Type plan numbers and START or STOP to make changes.

Each member can submit four notes per five minutes and use up to twelve transcription attempts per rolling day. The worker also caps attempts at eight per minute and uses the configured daily request limit separately for Whisper. The admin usage count includes reservations before downloading. Audio does not consume the chat token budget. Unclear speech, service failures and limits prompt a typed question. Repeated excess requests are ignored.

## Local development

Use Node.js 24+, npm 11+ and a dedicated PostgreSQL database. Copy [server/.env.example](server/.env.example) to `server/.env`. Set `DATABASE_URL`, a matching `DIRECT_URL` if needed, `CLIENT_ORIGIN` and a random `JWT_SECRET` of at least 32 characters. Keep credentials outside Git and out of browser-visible `VITE_` variables. Leave live messaging, AI and destructive cleanup disabled during setup.

```sh
npm ci
npm run prisma:generate
npm run db:migrate --workspace server
node --env-file=server/.env server/scripts/seed-plans.js
npm run dev
```

Open [the website](http://localhost:5173/) or [the agent walkthrough](http://localhost:5173/agent-tour.html). Vite proxies `/api` to Express on port 5000. Check [liveness](http://localhost:5000/api/health) and [database readiness](http://localhost:5000/api/ready).

For a full image seed with Cloudinary configured, use `npm run db:setup`. To bootstrap an administrator, register a controlled account and run `npm run admin:promote --workspace server -- <phone>` with its registered number. Keep that command restricted to trusted operators.

## Cloudinary image storage

Use Cloudinary for the original gym photos and delivery URLs.

Keep the upload credentials in the ignored `server/.env` file or deployment secret store.

```dotenv
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Only the server needs the upload secret. It sends the original binary file in an authenticated multipart request.

Place the original file in `Image/` and run the sync and build commands.

```sh
npm run images:sync --workspace server
npm run build
```

The sync verifies every remote original by downloading it and comparing byte length and SHA-256. It reuses unchanged uploads, safely resumes a partial run, updates Neon metadata, and writes the public manifest only when all originals are verified. Commit/deploy the generated `client/src/data/imageManifest.json` along with the application. When adding a new image, reference its filename in the relevant component/data source.

At runtime the deployed frontend reads images directly from Cloudinary's HTTPS CDN. It does not need the original `Image/` folder, Cloudinary upload credentials, or an API request to display these images. The existing `/api/images/:filename` endpoints remain compatible by redirecting to Cloudinary. Account and payment features still require Express and Neon.

## Enable PayHere Lite

Each PayHere checkout covers one payment. Create a PayHere merchant account and register the frontend domain under **Integrations**. Obtain the Merchant ID and domain-specific Merchant Secret. Use a separate sandbox account/integration for testing.

Configure these settings in `server/.env` or deployment secret storage.

```dotenv
PAYHERE_MERCHANT_ID=
PAYHERE_MERCHANT_SECRET=
PAYHERE_SANDBOX=true
PUBLIC_API_URL=https://your-api-domain.example
CLIENT_ORIGIN=https://your-frontend-domain.example
```

`PUBLIC_API_URL` is the public HTTPS API origin, without `/api`. PayHere needs a publicly reachable `POST /api/payments/payhere/notify` endpoint. The browser is redirected to PayHere's hosted checkout and returns to `/member/payments`. The server verifies the signed notification before recording payment. History polls for up to one minute after return and has a manual refresh button.

Test successful, failed, cancelled, and delayed notifications with your real sandbox integration. Once merchant/domain approval and sandbox testing are complete, use the live integration credentials and set `PAYHERE_SANDBOX=false`. Existing sandbox records remain clearly marked. Changing environments does not turn test payments into live payments.

## API guide

| Endpoint | Access / purpose |
| --- | --- |
| `POST /api/auth/register` | Create member and session |
| `POST /api/auth/login` | Sign in with phone and password |
| `POST /api/auth/logout` | Revoke current session |
| `GET /api/auth/me`, `GET /api/members/me` | Current authenticated profile |
| `GET /api/images` | Public image metadata and Cloudinary delivery URLs |
| `GET /api/images/:filename` | Compatibility redirect to the Cloudinary original |
| `GET /api/payments/options` | Authenticated member's eligible plans, admission status, and gateway availability |
| `GET /api/payments?page=1` | Current member's history |
| `POST /api/payments/checkout` | Create/reuse pending order and return signed hosted-checkout fields |
| `POST /api/payments/payhere/notify` | Signed, form-encoded gateway notification |
| `GET /api/admin/members?page=1` | Admin-only member list |
| `GET /api/admin/payments?page=1` | Admin-only payment list |
| `GET /api/admin/admissions?page=1` | Admin-only paid admissions and notification audit records |
| `POST /api/admin/admissions/:paymentId/confirm-notification` | Admin attests `{ "notified": true }` after sending the confirmation in the manual admission workflow |
| `GET /api/payments/fees` | Public monthly and day-pass prices |
| `POST /api/admin/fees` | Admin price update with password and previous prices |
| `POST /api/admin/staff/lookup`, `POST /api/admin/staff` | Admin account lookup, staff invitation, enrollment and resend |
| `POST /api/admin/members/cash` | Staff or administrator cash entry |
| `POST /api/auth/profile/password` | Authenticated password change or session-bound first setup |

## Verification and release

```sh
npm run lint
npm run build
npm run prisma:validate
npm test
npm run test:integration
```

Use an isolated, freshly migrated database for integration tests. Set `NODE_ENV=test` and point both database URLs at `127.0.0.1` with database name `globus_agents_test`. Seed plans first. Some suites skip when these safeguards are absent. Check skipped counts. The Baileys integration suite simulates the WhatsApp connection and checks the staff invitation, session restrictions, cash permissions and payment workflow. The JavaScript project has no separate type-check script.

For deployment, generate Prisma Client, apply migrations, build the site and start Express with `npm start`. Set the exact HTTPS client origin, keep database certificate verification enabled and proxy `/api` through the site origin. Check readiness, WhatsApp connection and worker health after restart. Follow the [agent release checklist](server/AGENTS-README.md) before enabling external processing or live delivery.
