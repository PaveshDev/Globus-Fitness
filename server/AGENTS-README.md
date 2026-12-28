# Globus Fitness agents

The Express backend owns all integration credentials. Keep `server/.env` private. The React client uses the existing authenticated API. No model is installed locally. There is no paid failover.

## Safe setup

1. Install with Node 24 and `npm ci` at the repository root. Copy missing settings from `server/.env.example` into the server environment. Retain the existing session, origin, database, sandbox and image settings. Never put keys in Vite variables.
2. Set **both** DATABASE_URL and DIRECT_URL to a disposable PostgreSQL database first. Prisma CLI prefers DIRECT_URL. Review `server/prisma/migrations/202612270001_agents/migration.sql` and migration history. This migration only creates tables, indexes and constraints. An existing database compared during development has additional fields and attendance data. Reconcile drift, take a backup and review any baseline separately. Never apply a generated drop/reset or use db push to resolve drift.
3. On the disposable database run `npm run db:migrate -w server`, `npm run prisma:generate -w server`, then `node server/scripts/seed-plans.js`. The regular seed also syncs images externally. The plan-only seed leaves existing plans intact. Check existing amounts against LKR 2,500 admission and monthly, 7,000 quarterly, 12,000 half year, 25,000 annual. All calculations use minor units.
4. Supply verified BANK_NAME, BANK_ACCOUNT_NAME and BANK_ACCOUNT_NUMBER on the server. Preserve leading zeros. BANK_BRANCH and BANK_ACCOUNT_TYPE are optional. These are customer-facing transfer instructions. Never use sample values. Run `npm run dev:server` and `npm run dev:client`. Use the normal admin account and open Administration → AI agents.
5. Leave workers, live sends, templates, real OCR and cleanup disabled until the approval checklist is complete. Existing registration and bank receipt routes require the migration even when workers are off.

## GroqCloud

Use a dedicated organization on the **Free** plan without a billing upgrade. Verify in [account limits](https://console.groq.com/settings/organization/limits) and [rate limits](https://console.groq.com/docs/rate-limits). The [Models API](https://console.groq.com/docs/models) reports model availability, not your billing plan. Enter GROQ_API_KEY through server secrets. Run `node server/scripts/check-groq.js` for a read-only model check. This must show all three available before enabling. Confirm the actual account limits, model terms, retention and processing jurisdiction before sending customer information.

Only after confirming a free-only organization set GROQ_FREE_PLAN_CONFIRMED and AI_ENABLED true. These flags are operator attestations, not automatic billing detection. Disable immediately if plan or model eligibility changes. Defaults use openai/gpt-oss-20b for conversational routing, openai/gpt-oss-120b for ambiguous exceptions and qwen/qwen3.8-27b for [image JSON](https://console.groq.com/docs/vision). No model can authorize an action. JSON classifications select approved localized responses instead of unconstrained financial claims. Text processing requires AI_PRIVACY_REVIEWED. Context contains recent intent labels. Free quotas are shared across the deployment. Each model has rolling reservations, at most 10 requests and 8,000 budgeted tokens per minute, 80 requests and 150,000 tokens per day by default. Other applications using this account can exhaust limits sooner. HTTP 429 triggers fallback. Transient conversational failures use bounded backoff when budget remains. OCR failures go straight to manual review.

Run `node server/scripts/check-groq.js --languages` only on a verified free organization and staging database. It sends synthetic phrases and records usage, taking about three minutes. Require native-speaker review of English, Sinhala, Tamil and Singlish, including slang, disputes and mixed-language questions. The offline suite checks deterministic responses only. Both AI_ALLOW_REAL_RECEIPTS and AI_PRIVACY_REVIEWED must remain false until documented approval for real financial data. The server never trusts a customer-supplied synthetic flag.

## WhatsApp
The default provider is [Baileys in disabled test mode](../BAILEYS_SETUP.md). For the optional 360dialog Sandbox, set WHATSAPP_PROVIDER=360dialog and WHATSAPP_MODE=sandbox. Follow [the sandbox guide](../360DIALOG_SETUP.md) for configuration and limitations. The following Meta instructions apply only with WHATSAPP_PROVIDER=meta.

### Optional Meta WhatsApp Cloud API

Use the official [Meta setup](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started). Choose the Meta **test** sender and verify your personal phone as a test recipient. Set WHATSAPP_MODE=test, WHATSAPP_ENABLED=true, test phone number ID, WABA ID, app secret, server token and the supported Graph version including v. Set a unique verification token and WHATSAPP_TEST_RECIPIENTS to comma-separated 94-prefixed digits without spaces or plus signs. Keep live and template sends disabled. No bulk sender is provided.

Configure a public HTTPS **staging** callback at `/api/webhooks/whatsapp` on Express. Subscribe the app to the WABA and the messages and account_update fields. GET performs the challenge. POST verifies the original signed bytes, filters sender and account IDs, stores durable events and returns before any model or media work. Keep the raw parser ahead of JSON parsing. Use TLS and keep the app secret out of logs. Restrict access tokens to the required WABA and permissions.

For a separately authorized test, register the allowlisted number, check optional consent, enable ENABLE_BACKGROUND_WORKERS on staging, and send START from the verified number. Inside the 24-hour window the admin test button targets the first allowlisted opted-in recipient. STOP revokes permission. Outside the window, messages are suppressed by default. A suppressed message is not silently replayed. Check delivery callbacks and verify ambiguous sends in Meta before retrying. Test mode cannot deliver to other numbers. Production requires the official sender, production environment, non-sandbox billing, bank settings, BILLING_CONFIRMED, live mode and WHATSAPP_LIVE_SEND_ENABLED. Keep WHATSAPP_TEMPLATES_ENABLED false until business approval of costs and Meta approval of templates.

### Proposed utility templates

All require Meta approval before use. Submit en_US templates with one body placeholder for the corresponding server-generated details. Review sample values and the final wording with Meta. If a provider requires split variables, change the payload mapping before enabling. Template delivery may cost money.

| Name | Body |
| --- | --- |
| globus_welcome | Welcome to Globus Fitness. Admission and payment instructions are {{1}}. |
| globus_ack | Globus Fitness received your submission. Review status is {{1}}. |
| globus_approval | Your admission has been verified. Coverage and next steps are {{1}}. |
| globus_selection | You selected a plan. Transfer instructions are {{1}}. |
| globus_activation | Your membership is confirmed. Coverage details are {{1}}. |
| globus_expiry | Your registration window has closed. Next steps are {{1}}. |
| globus_renewal | Your membership is due for renewal. Payment and next coverage details are {{1}}. |
| globus_overdue | Your selected plan is overdue. Please review this update from the gym. {{1}} |
| globus_rejected | We could not confirm the transfer. Please review these instructions. {{1}} |

## Operations and policy

- Agent 0 coordinates registration, payment decisions and state changes. Existing Payment and AdmissionApproval rows remain authoritative. AgentMembership stores selection and coverage separately per sandbox. Reconcile historical coverage before enabling reminders. Existing records are never mass-backfilled or made cleanup candidates.
- Agent 1 processes opt-in messages, signed media, interactive selections and exact replies 1–4. Unrecognized or disputed requests create manager cases. Admin staff use the displayed contact and the approved support channel, then resolve the case.
- Agent 2 checks hourly. Cleanup requires both ENABLE_DESTRUCTIVE_CLEANUP=true and CLEANUP_DRY_RUN=false. Only eligible new member registrations older than 72 hours with no payments, other environment membership or unprocessed messages qualify. A single transaction rechecks eligibility, queues an expiry notice where consent exists, removes the abandoned registration and records a minimal event. Never enable without explicit authorization and a tested backup.
- Agent 3 stores new receipts in PostgreSQL, accessible through authenticated owner/admin downloads. Maximum 10 MiB, 16 MP for images. Single-page PDFs are rasterized locally in a time-limited worker. Multi-page, encrypted, malformed, unavailable or uncertain results stay manual. Only one resized JPEG goes to Groq per extraction. Verify the bank ledger independently, then enter the actual transaction reference. Duplicate files cannot be approved. Review warnings even when the extracted amount matches. Rejection does not remove existing paid days. Legacy Cloudinary links are not migrated.
- Agent 4 enforces admission first. The site includes 30 days with admission. The PDF also describes separate first billing. Confirm before production. INITIAL_START defaults to approval, with payment or registration as alternatives. For manual slips payment time is the recorded approval time. Further monthly purchases add 30 days from the later of approval or existing expiry. PLAN_DURATION=calendar clamps 3, 6 and 12 months to the destination month end in Colombo. fixed uses 90, 180 and 365 days. Multi-month production approval requires BILLING_CONFIRMED. Expiry is exclusive. Check actual expiry and admission approval for access, never phase alone.
- Agent 5 uses 08:00 Asia/Colombo with catch-up until expiry and a unique member/expiry key. Agent 6 flags proof-free selections after seven days and opens a priority manager case without terminating remaining coverage.
- Jobs are leased in PostgreSQL. Keep an always-running Node process for the worker, since a sleeping host cannot run at 08:00. A restart schedules the latest due sweep. Pause stops new claims, not in-flight operations. Review failed or uncertain sends before retrying. Monitor heartbeat, queues, warnings and token budgets. Restrict database and backup access. Retention applies to conversation payloads, not financial evidence or audit history. Define financial retention, malware scanning, monitoring and incident procedures before production.

## Verification and release

Run `npm run lint`, `npm run build`, `npm test` and `npm run prisma:validate -w server`. For integration tests use an **empty isolated** local database named globus_agents_test at 127.0.0.1 with NODE_ENV=test, both URLs explicitly set, synthetic JWT_SECRET, sandbox enabled and all external sending and inference off. Apply migrations and seed plans as above. Run `npm run test:integration -w server`. Tests exercise deletion inside that disposable database. Never point tests at Neon production. The local Cloudinary test uses original image fixtures and mocked delivery.

Before release confirm migration compatibility and rollback on a branch, verified bank details, plan rules, historical coverage, least-privilege runtime role, backup recovery, provider account eligibility, privacy review, recipient consent, multilingual accuracy, signed sandbox webhooks, template approval, quotas and a worker that stays awake. Deploy backend only after approved migration. Keep secrets exclusively on Render. Vercel continues to use same-origin /api. No automatic production deployment is part of setup.

## Implementation file inventory

- `client/src/pages/admin/AgentPanel.jsx`
- `client/src/pages/admin/agents.css`
- `server/AGENTS-README.md`
- `server/prisma/migrations/202612270001_agents/migration.sql`
- `server/scripts/check-groq.js`
- `server/scripts/seed-plans.js`
- `server/src/agents/admin.js`
- `server/src/agents/concierge.js`
- `server/src/agents/config.js`
- `server/src/agents/provider.js`
- `server/src/agents/receipts.js`
- `server/src/agents/render.js`
- `server/src/agents/supervisor.js`
- `server/src/agents/whatsapp.js`
- `server/src/agents/worker.js`
- `server/test/agents.test.js`
- `server/test/integration/agents.test.js`
- `README.md`
- `client/src/club.css`
- `client/src/components/common/AdmissionReview.jsx`
- `client/src/pages/admin/AdminDashboard.jsx`
- `client/src/pages/auth/Register.jsx`
- `client/src/pages/member/PaymentHistory.jsx`
- `package-lock.json`
- `server/.env.example`
- `server/package.json`
- `server/prisma/schema.prisma`
- `server/src/app.js`
- `server/src/config/database.js`
- `server/src/routes/adminRoutes.js`
- `server/src/routes/paymentRoutes.js`
- `server/src/server.js`
- `server/src/services/admissionService.js`
- `server/src/services/authService.js`
- `server/src/services/paymentService.js`
- `server/test/integration/api.test.js`
