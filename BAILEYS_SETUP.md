# Globus Fitness WhatsApp setup

## Operating boundary

Baileys is an unofficial WhatsApp Web client. Linking a device gives the process access to the gym account. WhatsApp can change its protocol, revoke sessions or restrict accounts. Review the [project's warning](https://github.com/WhiskeySockets/Baileys), applicable terms, consent and data handling before any use. Prefer a separate gym test account and synthetic receipts. Do not use the service for bulk outreach. No paid service, live send or production migration is enabled by these changes.

## Architecture

The Node 24 API runs one WhatsApp provider. The existing registration services, membership states, manual payment review, seven agents, Groq and PayHere remain in place. The AI concierge cannot approve payments. The worker reads durable AgentJob rows for the current payment environment, provider, messaging mode and session ID. Other providers' outbound messages are never replayed through Baileys. The WhatsAppSession table holds an encrypted Baileys authentication snapshot, a renewable 60-second lease and restoration state. A new owner must claim the lease before opening a socket. Writes require a current unexpired owner token. The owner renews every 15 seconds. Session keys, binary Signal records and queued media descriptors use Node AES-256-GCM with independent random nonces and context binding. The session key is never sent to the browser.

When Render owns the gym account, set BAILEYS_AUTO_RECONNECT=false on any local development server sharing the database and keep it true on Render. Restart the local server after this change. A waiting server checks for ownership every 30 seconds. Website logout does not unlink WhatsApp. Use Reconnect for a saved session and scan a QR only when linking is required.

Use a single long-running API instance for the socket, admin controls and worker. The lease prevents concurrent ownership, but QR challenges and control commands are process-local. Multiple instances behind a load balancer would need owner-aware routing for pairing and control. A large account should be load-tested because each key write persists the whole encrypted snapshot.

## Installation and migration

1. From the repository root with Node 24, run `npm ci`. The server workspace pins baileys 7.3.1 and qrcode 1.5.4. No browser or separate messaging server is needed.
2. Keep server/.env private. Retain database, JWT, client origin, Cloudinary, HNB, PayHere and Groq settings. For local integration use an isolated PostgreSQL database. Set both DATABASE_URL and DIRECT_URL to that database. Never point integration tests at Neon production.
3. Inspect `server/prisma/migrations/202612280001_whatsapp_session/migration.sql`. It adds one table. Check existing migration history and any drift. Back up the target database. Obtain explicit production approval before applying anything there. Never reset or force-sync an existing database.
4. Run `npm run prisma:validate -w server`, `npm run prisma:generate -w server`, and only on an approved target `npm run db:migrate -w server`. For a fresh disposable database seed the standard plans with `node server/scripts/seed-plans.js`. Retain existing payment settings. Use distinct test and production databases and keys.
5. Run `npm run dev:server` and `npm run dev:client`. Sign in as an administrator. The connection panel is under Administration → AI agents.

## Backend settings

```dotenv
WHATSAPP_PROVIDER=baileys
WHATSAPP_ENABLED=false
WHATSAPP_MODE=test
WHATSAPP_LIVE_SEND_ENABLED=false
BAILEYS_SESSION_ID=globus-fitness
BAILEYS_SESSION_ENCRYPTION_KEY=
BAILEYS_AUTO_RECONNECT=true
BAILEYS_MAX_RECONNECT_ATTEMPTS=10
BAILEYS_CONNECTION_TIMEOUT_MS=30000
BAILEYS_MESSAGE_TIMEOUT_MS=15000
BAILEYS_TEST_RECIPIENTS=
BAILEYS_MAX_MESSAGES_PER_MINUTE=5
ENABLE_BACKGROUND_WORKERS=false
ENABLE_DESTRUCTIVE_CLEANUP=false
CLEANUP_DRY_RUN=true
```

Generate exactly 32 random bytes encoded as standard base64 with a trusted secret manager. The existing local ignored file has a generated key. Use a separate key for an isolated production database. Keep a secure backup. The same persistent database, session ID and key must survive restarts. Never paste the key into chat, a log, Git, Vite or the browser. Changing it without rotating the session prevents decryption.

The test allowlist accepts comma-separated Sri Lankan local or international numbers. Use one consenting test recipient different from the sender for the first test. The number is checked against the current registered member. A nonmatching recipient is suppressed, never redirected. The first configured number must be registered and opted in for the manual test. Incoming groups, broadcasts, self messages, historical sync and unknown or conflicting LID identities are ignored. No Meta or 360dialog credentials or webhook are needed.

## Linking and first controlled test

Only perform the following after explicit approval to link a device and send a real test. Linking may receive private conversations. Before enabling workers inspect pending jobs and agent settings. Workers also run the existing schedules.

1. In the test backend set BAILEYS_TEST_RECIPIENTS to the test member's number, WHATSAPP_ENABLED=true and keep WHATSAPP_MODE=test and live sending false. Keep workers off during initial pairing. Restart.
2. Open Administration → AI agents → Connect WhatsApp. On the gym phone open WhatsApp → Linked devices → Link a device. Scan the temporary QR in the modal. The modal updates and closes on connection. Cancel or press Escape to abandon linking. Never share the QR or pairing code. Keep analytics, request-body logging and screen recording off for this surface.
3. Alternatively expand Pair with a phone number and enter the gym account's Sri Lankan number. Choose Generate pairing code. In Linked devices choose the phone-number linking option where supported and enter the displayed code. Use QR if unavailable.
4. Confirm the displayed account. Set ENABLE_BACKGROUND_WORKERS=true on the isolated backend and restart. Verify automatic restore and worker heartbeat. If it fails use Reconnect. Registrations made while messaging was disabled are suppressed and will not be replayed.
5. Register a new allowlisted test member on the website, opting into WhatsApp. Expect one personalized unpaid reminder with the configured bank instructions. Confirm it on the recipient phone. A separate manual test is not required. The optional preview and confirmed Send test message action creates another real queued job.
6. For a separate authorized test, upload a synthetic image or PDF or send it in the direct gym chat. Validated JPEG, PNG, WebP and PDF files are capped at 10 MiB. Private downloads require account or admin access. Inspect the original and verify funds independently. Only an explicit admin approval can activate the first 30 days and queue payment confirmation. Admin-created unpaid members receive the reminder. Explicitly collected cash creates only the paid welcome. Do not approve fictitious payments on production. Real AI document processing stays gated by AI_ALLOW_REAL_RECEIPTS and AI_PRIVACY_REVIEWED.
7. Verify STOP suppresses messages and START restores consent for future jobs. Disable workers and disconnect when finished.

## Administration and diagnostics

AI agents shows the current account, connection state, last connection, worker status, recent receipts, queue counts and recent delivery activity. Refresh the dashboard for updated counts. Edit the freeform registration greeting with {memberName} and {gymName}. Verified payment instructions and amounts are generated separately by server/src/agents/messages.js. The test editor applies to one message only.

Queued work is revalidated after reconnection. Pending means waiting and processing means claimed. Accepted means the local send returned an ID. Sent, delivered and read require provider events and are cumulative milestones. Read receipts may be absent. An uncertain send can already have arrived. Inspect the recipient chat before taking any action. The worker does not automatically resend uncertain attempts. Failed or suppressed jobs can reflect opt-out, recipient mismatch, expired validity or changed payment state. The rate cap defers requests before sending. Reminder timing uses Asia/Colombo. For automatic removal of unpaid registrations after 48 hours, review the eligibility rules in server/AGENTS-README.md and set ENABLE_DESTRUCTIVE_CLEANUP=true and CLEANUP_DRY_RUN=false.

Temporary failures use bounded backoff. A restart-required event reopens a socket with the saved session. Replaced, invalid, restricted or logged-out states stop automatic retries. Inspect Linked devices on the phone, the database connection and the encryption key. Do not bypass restrictions. If another process owns the lease, wait for shutdown or lease expiry. A standby instance does not pair on its own.

Disconnect pauses the device and preserves encrypted credentials. Reconnect resumes a valid saved session. Log out linked device while connected to invalidate the linked session and clear local authentication. If offline, also remove the linked device on the phone. For rotation, drain outstanding encrypted media jobs, log out, confirm unlinking, stop all instances, install the replacement key and pair again. If the key is lost, unlink on the phone, select a fresh session ID and key and re-pair. Old encrypted data cannot be recovered without its original key.

## Render and Vercel

The existing Express service is https://globus-fitness-api.onrender.com. Keep the established API build and start settings and run Prisma generation in the server build. From the repository root the start command is `npm start -w server`. Configure Render Environment with backend-only secrets, the correct CLIENT_ORIGIN and the persistent database. Use a stable session ID. The service handles SIGTERM and SIGINT. No public socket URL or webhook is required. Keep the existing Vercel VITE_API_BASE_URL pointing at the API including /api. No new client variables are needed.

[Render Free web services](https://render.com/docs/free) can sleep after 15 minutes without inbound traffic. The outgoing WhatsApp connection is not a reliable keep-awake mechanism. A stored session helps reconnect after wake, but cannot process messages or timers during sleep. Continuous service requires an always-running host with outbound WebSockets. Do not change plans without authorization.

Only after separate approval and account-policy review should a production backend use live mode with NODE_ENV=production, verified bank settings, WHATSAPP_ENABLED and WHATSAPP_LIVE_SEND_ENABLED both true. Test allowlists do not apply in live mode. No PayHere mode change is required.

## Tests and rollback

Run `npm test`, `npm run lint`, `npm run build` and `npm run prisma:validate -w server`. For integration tests use NODE_ENV=test and both database URLs on 127.0.0.1 with the disposable database named globus_agents_test. Apply migrations, seed plans and run `npm run test:integration -w server` or from the root `node --test --test-concurrency=1 server/test/integration/*.test.js`. Use synthetic data only. Test doubles exercise the socket and delivery events. They cannot validate real WhatsApp authentication, account availability or actual handset delivery.

To roll back, stop workers, disconnect or log out, disable WhatsApp and restart all instances. Set WHATSAPP_PROVIDER=360dialog and WHATSAPP_MODE=sandbox per [360dialog setup](server/AGENTS-README.md#optional-360dialog-sandbox), or WHATSAPP_PROVIDER=meta and WHATSAPP_MODE=test per [Meta setup](server/AGENTS-README.md). Configure only the chosen provider. Inspect that provider's outstanding jobs before reenabling anything. Leave the additive session table intact. Never run different providers on overlapping deployments.
