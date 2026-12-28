import { normalizePhone } from '../validators/index.js'
import { env } from '../config/env.js'
import { z } from 'zod'

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true')
const number = (max, fallback) => z.coerce.number().int().min(1).max(max).default(fallback)
const config = z.object({
  APP_TIMEZONE: z.literal('Asia/Colombo').default('Asia/Colombo'),
  AI_PROVIDER: z.literal('groq').default('groq'),
  AI_ENABLED: flag,
  GROQ_FREE_PLAN_CONFIRMED: flag,
  AI_ALLOW_REAL_RECEIPTS: flag,
  AI_PRIVACY_REVIEWED: flag,
  AI_CONTEXT_LIMIT: number(8, 4),
  AI_RETENTION_DAYS: number(90, 7),
  AI_DAILY_REQUESTS: number(100, 80),
  AI_DAILY_TOKENS: number(200000, 150000),
  AI_TIMEOUT_MS: number(30000, 12000),
  GROQ_TEXT_MODEL: z.string().default('openai/gpt-oss-20b'),
  GROQ_REASONING_MODEL: z.string().default('openai/gpt-oss-120b'),
  GROQ_VISION_MODEL: z.string().default('qwen/qwen3.8-27b'),
  WHATSAPP_PROVIDER: z.enum(['baileys', '360dialog', 'meta']).default('baileys'),
  WHATSAPP_MODE: z.enum(['sandbox', 'test', 'live']).default('test'),
  BAILEYS_SESSION_ID: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,64}$/)
    .default('globus-fitness'),
  BAILEYS_AUTO_RECONNECT: flag.default(true),
  BAILEYS_MAX_RECONNECT_ATTEMPTS: number(20, 10),
  BAILEYS_CONNECTION_TIMEOUT_MS: number(90000, 30000),
  BAILEYS_MESSAGE_TIMEOUT_MS: number(30000, 15000),
  BAILEYS_MAX_MESSAGES_PER_MINUTE: number(30, 5),
  DIALOG360_PRIOR_USAGE: z.coerce.number().int().min(0).max(25).default(0),
  WHATSAPP_ENABLED: flag,
  WHATSAPP_LIVE_SEND_ENABLED: flag,
  WHATSAPP_TEMPLATES_ENABLED: flag,
  ENABLE_BACKGROUND_WORKERS: flag,
  ENABLE_DESTRUCTIVE_CLEANUP: flag,
  CLEANUP_DRY_RUN: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  PLAN_DURATION: z.enum(['calendar', 'fixed']).default('calendar'),
  BILLING_CONFIRMED: flag,
})
export const cfg = config.parse(process.env)
export const sandbox = env.payhere.sandbox
export const models = {
  text: cfg.GROQ_TEXT_MODEL,
  reasoning: cfg.GROQ_REASONING_MODEL,
  vision: cfg.GROQ_VISION_MODEL,
}
export const dialog = cfg.WHATSAPP_PROVIDER === '360dialog'
export const baileys = cfg.WHATSAPP_PROVIDER === 'baileys'
export const sessionKeyReady = /^[A-Za-z0-9+/]{43}=$/.test(process.env.BAILEYS_SESSION_ENCRYPTION_KEY || '')
export const channel =
  cfg.WHATSAPP_PROVIDER + ':' + cfg.WHATSAPP_MODE + (baileys ? ':' + cfg.BAILEYS_SESSION_ID : '')
export const recipient = normalizePhone(process.env.DIALOG360_SANDBOX_RECIPIENT)
export const bsuid = process.env.DIALOG360_BSUID?.trim()
export const dialogReady = !!(recipient && process.env.DIALOG360_API_KEY?.trim())
export const hookReady = /^[a-zA-Z0-9_-]{32,128}$/.test(process.env.DIALOG360_WEBHOOK_SECRET || '')
if (dialog !== (cfg.WHATSAPP_MODE === 'sandbox')) throw Error('Invalid WhatsApp provider and mode')
if (
  dialog &&
  (cfg.WHATSAPP_LIVE_SEND_ENABLED ||
    (process.env.DIALOG360_BASE_URL &&
      process.env.DIALOG360_BASE_URL !== 'https://waba-sandbox.360dialog.io'))
)
  throw Error('360dialog supports sandbox only')
if (dialog && cfg.WHATSAPP_ENABLED && !dialogReady) throw Error('Missing sandbox key or registered recipient')
export const recipients = dialog
  ? [recipient].filter(Boolean)
  : ((baileys ? process.env.BAILEYS_TEST_RECIPIENTS : process.env.WHATSAPP_TEST_RECIPIENTS) || '')
      .split(',')
      .map(normalizePhone)
      .filter((v) => /^94\d{9}$/.test(v))
export const bank =
  process.env.BANK_ACCOUNT_NUMBER?.trim() &&
  process.env.BANK_NAME?.trim() &&
  process.env.BANK_ACCOUNT_NAME?.trim()
    ? {
        bankName: process.env.BANK_NAME.trim(),
        accountName: process.env.BANK_ACCOUNT_NAME.trim(),
        accountNumber: process.env.BANK_ACCOUNT_NUMBER.trim(),
        branch: process.env.BANK_BRANCH?.trim() || '',
        accountType: process.env.BANK_ACCOUNT_TYPE?.trim() || '',
      }
    : null
export const bankText = bank
  ? [
      bank.bankName,
      'Account holder ' + bank.accountName,
      'Account number ' + bank.accountNumber,
      bank.branch,
      bank.accountType,
    ]
      .filter(Boolean)
      .join(' · ')
  : 'Contact the gym for verified bank instructions.'
function requireKeys(...keys) {
  for (const key of keys) if (!process.env[key]?.trim()) throw Error('Missing ' + key)
}
if (Object.values(models).some((id) => !id.trim())) throw Error('Missing model ID')
export const aiBlock = !cfg.AI_ENABLED
  ? 'disabled'
  : !process.env.GROQ_API_KEY?.trim()
    ? 'missing-key'
    : !cfg.GROQ_FREE_PLAN_CONFIRMED
      ? 'free-plan-unconfirmed'
      : !cfg.AI_PRIVACY_REVIEWED
        ? 'privacy-unconfirmed'
        : null
if (aiBlock) {
  cfg.AI_ENABLED = false
  if (aiBlock !== 'disabled') console.warn('Groq unavailable', aiBlock, 'Using local replies and manual review.')
}
if (!cfg.AI_PRIVACY_REVIEWED) cfg.AI_ALLOW_REAL_RECEIPTS = false
if (baileys && cfg.WHATSAPP_ENABLED) {
  if (!sessionKeyReady) throw Error('Supply a 32-byte base64 session key')
  if (cfg.WHATSAPP_MODE === 'test' && !recipients.length) throw Error('Missing Baileys test allowlist')
  if (cfg.WHATSAPP_MODE === 'live' && (!env.production || !cfg.WHATSAPP_LIVE_SEND_ENABLED || !bank))
    throw Error('Live sending requires explicit production approval and bank settings')
}
if (!baileys && !dialog && cfg.WHATSAPP_ENABLED) {
  requireKeys(
    ...[
      'ACCESS_TOKEN',
      'PHONE_NUMBER_ID',
      'BUSINESS_ACCOUNT_ID',
      'APP_SECRET',
      'VERIFY_TOKEN',
      'GRAPH_API_VERSION',
    ].map((k) => 'WHATSAPP_' + k),
  )
  if (
    !/^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_API_VERSION) ||
    !/^\d+$/.test(process.env.WHATSAPP_PHONE_NUMBER_ID)
  )
    throw Error('Invalid Meta configuration')
  if (cfg.WHATSAPP_MODE === 'test' && !recipients.length) throw Error('Missing test allowlist')
  if (cfg.WHATSAPP_MODE === 'live' && (!env.production || sandbox || !bank || !cfg.BILLING_CONFIRMED))
    throw Error('Live messaging requires production billing and verified bank configuration')
}
