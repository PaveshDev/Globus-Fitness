import { db } from '../config/database.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { account, plans, selectPlan, enqueue, day } from './supervisor.js'
import { bankText, cfg, sandbox, recipients } from './config.js'
import { download, outgoing, send } from './whatsapp.js'
import { submit } from './receipts.js'
import { ai } from './provider.js'

const phrases = {
  en: [
    'Admission',
    'Send a receipt image or PDF.',
    'Open daily',
    'Free weights, strength machines and cardio.',
    'Please contact the gym team.',
    'Choose a plan',
  ],
  si: [
    'ඇතුළත් වීමේ ගාස්තුව',
    'ගෙවීම් රිසිට්පත රූපයක් හෝ PDF ලෙස එවන්න.',
    'දිනපතා විවෘතයි',
    'බර, ශක්ති පුහුණු යන්ත්‍ර සහ කාඩියෝ උපකරණ ඇත.',
    'කරුණාකර අපගේ කාර්ය මණ්ඩලය අමතන්න.',
    'සැලසුමක් තෝරන්න',
  ],
  ta: [
    'சேர்க்கைக் கட்டணம்',
    'ரசீதைப் படம் அல்லது PDF ஆக அனுப்பவும்.',
    'தினமும் திறந்திருக்கும்',
    'எடைகள், வலிமைப் பயிற்சி மற்றும் கார்டியோ கருவிகள் உள்ளன.',
    'தயவுசெய்து எங்கள் குழுவைத் தொடர்பு கொள்ளவும்.',
    'ஒரு திட்டத்தைத் தேர்ந்தெடுக்கவும்',
  ],
  singlish: [
    'Athul weeme gaasthuwa',
    'Receipt eka photo ekak hari PDF ekak hari widihata ewanna.',
    'Hema daama arala',
    'Weights, strength machines saha cardio thiyenawa.',
    'Gym team eka amathanna.',
    'Plan ekak thoranna',
  ],
}
export function fallback(text) {
  const language = /[\u0d80-\u0dff]/.test(text)
    ? 'si'
    : /[\u0b80-\u0bff]/.test(text)
      ? 'ta'
      : /kiyada|keeyada|welawa|kohomada|thiyenaw|kawadada|arala/i.test(text)
        ? 'singlish'
        : 'en'
  const intent = /time|open|hours|welawa|arala|වේලා|විවෘත|நேர|திற/i.test(text)
    ? 'hours'
    : /equipment|weights|cardio|උපකරණ|கருவி/i.test(text)
      ? 'equipment'
      : /plans?|renew|මාස|සැලසු|மாத|திட்ட/i.test(text)
        ? 'plans'
        : /start|join|admission|fee|kiyada|keeyada|ඇතුළ|ගාස්තු|கட்டண|சேர்க்கை/i.test(text)
          ? 'admission'
          : 'help'
  return { intent, language, escalate: intent === 'help' }
}
export function reply({ language, intent }, menu = '') {
  const p = phrases[language]
  if (intent === 'hours') return p[2] + ' · 06:00 – 22:00'
  if (intent === 'equipment') return p[3]
  if (intent === 'plans' && menu) return p[5] + '\n' + menu
  if (['plans', 'admission'].includes(intent)) return p[0] + ' · LKR 2,500\n' + bankText + '\n' + p[1]
  return p[4]
}
async function menuFor(userId) {
  if ((await admissionStatus(userId)).status !== 'APPROVED') return {}
  const rows = await db.plan.findMany({
    where: { active: true, id: { in: plans }, currency: 'LKR' },
    orderBy: { months: 'asc' },
  })
  const choices = rows.map((p) => ({
    id: String(plans.indexOf(p.id) + 1),
    title: p.title.slice(0, 24),
    description: 'LKR ' + p.amountMinor / 100,
  }))
  return { choices, menu: choices.map((p) => p.id + '. ' + p.title + ' · ' + p.description).join('\n') }
}
export async function incoming(job) {
  const { userId, key, payload } = job
  const p = await db.agentMembership.findUnique({
    where: account(userId),
    include: { user: { select: { id: true, name: true } } },
  })
  if (!p || p.stoppedAt) return
  if (!p.optedAt) return enqueue(db, 1, 'human', key, userId, { reason: 'Consent required' })
  if (payload.media) {
    if ((await admissionStatus(userId)).status === 'APPROVED' && !p.selected) {
      await enqueue(db, 1, 'human', key, userId, { reason: 'Receipt received without plan selection' })
      await enqueue(db, 1, 'send', key, userId, {
        type: 'reply',
        body: 'Please select a plan and resend your receipt.',
      })
      return
    }
    const file = await download(payload.media)
    return serializable(async (tx) => {
      if (await tx.payment.findUnique({ where: { idempotencyKey: job.payload.source } })) return
      const current = await tx.agentMembership.findUnique({ where: account(userId) })
      const approved = (await admissionStatus(userId, tx)).status === 'APPROVED'
      await submit(tx, p.user, approved ? current.selected : 'admission', file, null, job.payload.source)
    })
  }
  const text = payload.text || ''
  if (!text) return enqueue(db, 1, 'human', key, userId, { reason: 'Unsupported message' })
  if (/^[1-4]$/.test(text) && (await admissionStatus(userId)).status === 'APPROVED') {
    return serializable((tx) => selectPlan(tx, userId, plans[Number(text) - 1]))
  }
  const history = await db.agentJob.findMany({
    where: {
      userId,
      sandbox,
      kind: 'context',
      created: { gt: new Date(Date.now() - cfg.AI_RETENTION_DAYS * day) },
    },
    orderBy: { created: 'desc' },
    take: cfg.AI_CONTEXT_LIMIT,
  })
  // Only short, non-sensitive service questions may leave the application.
  const safe =
    cfg.AI_PRIVACY_REVIEWED &&
    !text.includes('[redacted]') &&
    !/\d|@|password|secret|token|nic|account|https?:|pin\b/i.test(text) &&
    !text.toLowerCase().includes(p.user.name.toLowerCase())
  const local = fallback(text)
  const prediction =
    safe &&
    (await ai.converse(
      text,
      history.map((h) => h.payload.intent),
    ))
  const answer = prediction || local
  if (/refund|dispute|fraud|complaint|manager|human|scam|wrong payment/i.test(text)) answer.escalate = true
  if (answer.escalate || ['unknown', 'help'].includes(answer.intent)) {
    await enqueue(db, 1, 'human', key, userId, { reason: 'Customer needs help' })
    answer.intent = 'help'
  }
  const { menu, choices } = answer.intent === 'plans' ? await menuFor(userId) : {}
  await serializable(async (tx) => {
    await enqueue(tx, 1, 'context', key, userId, answer)
    await enqueue(tx, 1, 'send', key, userId, {
      type: 'reply',
      body: reply(answer, menu),
      choices: choices?.length ? choices : null,
    })
  })
}
export async function dispatch(job) {
  const { type, body, choices } = job.payload
  const member = job.userId
    ? await db.agentMembership.findUnique({
        where: account(job.userId),
        include: { user: { select: { phone: true } } },
      })
    : job.payload
  if (!member || (member.optedAt && new Date(member.optedAt) > job.created && type !== 'expiry')) return null
  if (type === 'test' && (cfg.WHATSAPP_MODE !== 'test' || !recipients.includes(member.user?.phone))) return null
  const phone = member.user?.phone || member.phone
  if (type === 'expiry' && (await db.user.findUnique({ where: { phone } }))) return null
  if (
    type === 'renewal' &&
    (member.expiry?.toISOString() !== job.payload.expiry ||
      member.expiry <= new Date() ||
      (member.selected && member.proofAt))
  )
    return null
  if (type === 'overdue' && member.phase !== 'PLAN_PAYMENT_OVERDUE') return null
  if (type === 'welcome' && member.phase !== 'REGISTERED_UNPAID') return null
  const menu = type === 'approval' ? await menuFor(job.userId) : {}
  const messages = {
    welcome:
      'Welcome to Globus Fitness! ' +
      reply({ language: 'en', intent: 'admission' }) +
      ' Reply STOP to opt out.',
    ack: 'Receipt received. Our team will independently verify the payment.',
    approval: 'Admission approved. ' + body + '\n' + (menu.menu || ''),
    selection: 'Selected ' + body + '. ' + bankText + ' Please send the receipt.',
    activation: 'Membership confirmed. ' + body,
    expiry: 'Your registration window has expired. You may register again anytime.',
    overdue: 'Your selected plan payment is overdue. Please contact the gym.',
    rejected: 'We could not verify your payment. Please contact the gym before resubmitting.',
  }
  const payload = outgoing(
    phone,
    member,
    type,
    messages[type] || body,
    choices || (menu.choices?.length ? menu.choices : null),
  )
  return payload ? send(payload) : null
}
