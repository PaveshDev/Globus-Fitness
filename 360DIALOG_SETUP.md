# Globus Fitness WhatsApp sandbox

This is the optional 360dialog rollback guide. [Baileys](BAILEYS_SETUP.md) is the default. The Express backend selects one WhatsApp provider. The seven agents, Groq, PostgreSQL, receipt approval and PayHere stay in place. No new schema, frontend environment variables or Vercel secrets are needed. All instructions for actual sends require separate authorization.

## Local development

Use Node 24 and npm ci at the root. Use a disposable PostgreSQL database with the existing migrations and seeded plans for testing. See [the existing setup](server/AGENTS-README.md). Keep both DATABASE_URL and DIRECT_URL pointed at the same test database for setup. Never reset Neon. Run npm run dev:server and npm run dev:client from the root.

Keep credentials in ignored server/.env locally and the Render API service's private Environment settings remotely. Add missing fields individually. Do not replace existing secrets, change payment mode, enable paid plans or put credentials in Vite.

```dotenv
WHATSAPP_PROVIDER=360dialog
WHATSAPP_MODE=sandbox
WHATSAPP_ENABLED=false
WHATSAPP_LIVE_SEND_ENABLED=false
WHATSAPP_TEMPLATES_ENABLED=false
ENABLE_BACKGROUND_WORKERS=false
DIALOG360_API_KEY=
DIALOG360_BASE_URL=https://waba-sandbox.360dialog.io
DIALOG360_SANDBOX_RECIPIENT=
DIALOG360_BSUID=
DIALOG360_PRIOR_USAGE=0
DIALOG360_WEBHOOK_SECRET=
DIALOG360_WEBHOOK_URL=https://globus-fitness-api.onrender.com/api/whatsapp/360dialog/webhook
ADMIN_WHATSAPP_NUMBER=
```

- The [official sandbox guide](https://docs.360dialog.com/docs/get-started/sandbox) describes sending START to [the sandbox chat](https://wa.me/551146733492?text=START) from your own phone. Store the returned key privately. For a disclosed key send NEW KEY from the same phone, replace the backend secret and verify the webhook again. Rotation invalidates the old key immediately, preserves quota and webhook settings and is limited to once per 24 hours.
- Set DIALOG360_SANDBOX_RECIPIENT to the Sri Lankan phone associated with the key and the consenting test member. The backend normalizes local and international formats. For a BSUID-only key, verify the ownership mapping yourself and set DIALOG360_BSUID as well. The phone still gates access to the matching database member. The API receives recipient for BSUID or to for phone, never both. Other members are suppressed. Do not map another person's account.
- Keep BANK_NAME, BANK_ACCOUNT_NAME and BANK_ACCOUNT_NUMBER as verified server values. Keep leading zeroes. ADMIN_WHATSAPP_NUMBER optionally adds the public gym number to instructions. The existing website uses its own public WhatsApp link. No Meta keys are required for the sandbox.
- Set DIALOG360_PRIOR_USAGE to all earlier messaging requests outside this database. The 25-request budget includes rejections. Local reservations count even uncertain network failures. A 429 stops further sends. The dashboard count is an estimate, shared across key rotation. Avoid running this account against multiple databases. A local five-attempt per minute cap can defer work before transmission. A lost response is never retried automatically.

## Webhook and Render

Use a unique random 32-byte secret encoded as 64 hex characters. Keep it private. The base URL above must already serve this version of the API before registration. For local testing use an HTTPS tunnel to the local Express port and the same path. Registration changes the single callback for the sandbox. Do not point real customer chats at a tunnel.

1. On Render set the backend variables above, leaving workers and sends off until authorized. Render must reach the right database. Keep destructive cleanup off and real AI receipt processing disabled. Use an always-running process for timely reminders. A sleeping instance delays work. Only start one worker scheduler per environment.
2. When approved, enable WHATSAPP_ENABLED and restart the backend. From the root, with the same sandbox settings in the executing environment, run `node server/scripts/dialog-webhook.js --register`. The script appends the private path secret, submits the HTTPS URL using POST /v1/configs/webhook and checks it with GET. Run without --register for a read-only check. Do not paste callback URLs containing the secret into chat or logs.
3. The sandbox guide documents a URL and no verifiable signature for this callback. The private path is a fallback capability. Redact request paths in proxies and monitoring, restrict access to platform logs and rotate the path if exposed. Use only synthetic data. Incoming events must match the configured identity. Matching callbacks alone cannot verify money. The separate Meta endpoint still requires HMAC authentication.
4. Message the sandbox chat from the configured account. Check Administration → AI agents → WhatsApp for inbound activity. The sandbox page does not guarantee a freeform window exemption. The app conservatively requires a recent verified-recipient inbound event within [the normal service window](https://docs.360dialog.com/docs/get-started/pricing/free-vs-billed-messaging), with a one-minute margin. START may be consumed by the sandbox, so send a plain greeting before registration. STOP opts an existing member out. START opts back in when forwarded. Unregistered messages go to manual follow-up.

## First authorized automatic welcome test

Use one fresh test member and an isolated database with no pending sends. Enable ENABLE_BACKGROUND_WORKERS and WHATSAPP_ENABLED only when ready to spend sandbox quota. Keep live sends and templates off. Restart, check the worker heartbeat and send a greeting from the fixed recipient before registering. Register on the website using the same phone and explicitly opt into WhatsApp. Check the bank details on the member dashboard. An unpaid walk-in with recorded consent follows the same flow. A cash-paid walk-in must have collection confirmed and queues only the paid welcome. Use separate synthetic fixtures for those scenarios.

Watch Recent messages. API acceptance records a message ID. Delivery requires a delivered or read callback. Verify the text on the phone. Do not click Send test message during the automatic test. It is a separate confirmed send with a preview and a one-test-per-minute limit. Disable workers and messaging after the test. Registrations created while sandbox messaging is disabled are recorded as suppressed and are not automatically replayed.

## Wording, receipts and troubleshooting

- Edit the freeform sandbox registration greeting in AI agents. Preview with sample data. Supported greeting fields are {memberName} and {gymName}. The protected payment section is generated separately. Edit other copy and placeholders in server/src/agents/messages.js. The test editor changes one test only. Editable text never becomes an approved template.
- With templates explicitly enabled the sandbox test form supports the documented disclaimer, first_welcome_messsage and interactive_template_sandbox names. Inventory can vary. There is no automatic substitution for a closed service window. The sandbox cannot upload or retrieve files by media ID. Use Payments on the website for synthetic receipt uploads. A sandbox file triggers human follow-up and guidance. Verify against bank records before approval. Do not send real financial documents to the sandbox or Groq.
- Inspect failed, suppressed and uncertain work in AI agents. Check recipient identity, consent, window, worker heartbeat, agent pauses and quota. Invalid key means check or rotate the secret. Recipient denied means check the binding. Never redirect a message or replay an uncertain send. Review the test chat and provider status first. Webhook status reflects observed inbound traffic, not continuous connectivity.
- For production, arrange a separate business account and reviewed provider adapter, production webhook authentication, approved templates and billing authorization. This adapter refuses other origins and live mode. The retained Meta adapter uses WHATSAPP_PROVIDER=meta and test or live mode with separate credentials. Follow its setup and production safeguards in server/AGENTS-README.md. Switching providers does not replay another provider's queued messages. Keep test and production databases separate.
