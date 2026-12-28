import { renderMessage, getGreeting } from './messages.js'
import { Blocked } from './providers/dialog360Provider.js'
import { hash } from './receipts.js'
import { db } from '../config/database.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { account, dateText, plans, selectPlan, enqueue, day, jobKey, scope } from './supervisor.js'
import { bankText, cfg, sandbox, recipients, channel, baileys, dialog, recipient } from './config.js'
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
      : /dawas|eka\b|kiyada|keeyada|welawa|kohomada|thiyenaw|kawadada|arala/i.test(text)
        ? 'singlish'
        : 'en'
  if (/expir|days? (left|remaining)|my membership status|කල් ඉකුත්|දින කී|காலாவதி|எத்தனை நாட்கள்|dawas kiyak/i.test(text))
    return { language, intent: 'membership', escalate: false }
  if (/payment status|my payment|my slip|did you receive|ගෙවීම ලැබ|பணம் கிடைத்த|payment eka/i.test(text))
    return { language, intent: 'payment', escalate: false }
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
async function menuFor(userId, client = db) {
  if ((await admissionStatus(userId, client)).status !== 'APPROVED') return {}
  const rows = await client.plan.findMany({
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
    include: { user: { select: { id: true, name: true, phone: true } } },
  })
  if (
    !p ||
    p.stoppedAt ||
    (baileys && p.optedAt && p.optedAt > job.created && !/^start$/i.test(payload.text || ''))
  )
    return
  if (!p.optedAt) return enqueue(db, 1, 'human', key, userId, { reason: 'Consent required' })
  if (/^start$/i.test(payload.text || '')) return
  if (payload.unsupportedMedia)
    return enqueue(db, 1, 'send', key, userId, {
      type: 'reply',
      body: 'Please upload your receipt on the Payments page. This test chat cannot open files.',
    })
  if (payload.media) {
    if ((await admissionStatus(userId)).status === 'APPROVED' && !p.selected) {
      await enqueue(db, 1, 'human', key, userId, { reason: 'Receipt received without plan selection' })
      await enqueue(db, 1, 'send', key, userId, {
        type: 'reply',
        body: 'Please select a plan and resend your receipt.',
      })
      return
    }
    const file = await download(payload.media, p.user.phone)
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
      key: { startsWith: scope },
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
      history.reverse().map((h) => h.payload.intent),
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
      intent: answer.intent,
      language: answer.language,
      body: reply(answer, menu),
      choices: choices?.length ? choices : null,
    })
  })
}
export function admissionMessageAllowed(job, member, admission) {
  if (job.payload.type === 'welcome')
    return member.phase === 'REGISTERED_UNPAID' && admission.status === 'PAYMENT_REQUIRED'
  return (
    job.payload.type === 'approval' &&
    admission.status === 'APPROVED' &&
    job.key === jobKey('send', 'approval:' + admission.paymentId)
  )
}

export async function dispatch(job, client = db) {
  const { type, choices, intent, language } = job.payload
  let { body } = job.payload
  const member = job.userId
    ? await client.agentMembership.findUnique({
        where: account(job.userId),
        include: { user: { select: { phone: true, name: true, createdAt: true } } },
      })
    : job.payload
  if (!member || (member.optedAt && new Date(member.optedAt) > job.created && type !== 'expiry')) return null
  if (type === 'test' && (cfg.WHATSAPP_MODE === 'live' || !recipients.includes(member.user?.phone)))
    return null
  const phone = member.user?.phone || member.phone
  if (baileys && (!job.key.startsWith(scope) || !job.userId || !member.user?.phone)) return null
  if (
    baileys &&
    type === 'selection' &&
    (!member.selected || member.proofAt || member.selected !== job.payload.planId)
  )
    return null
  if (
    baileys &&
    type === 'expired' &&
    (member.expiry?.toISOString() !== job.payload.expiry ||
      member.expiry > new Date() ||
      member.proofAt ||
      member.phase === 'SUSPICIOUS_REVIEW')
  )
    return null
  if (type === 'welcome' && Date.now() >= Number(member.user.createdAt || job.created) + 2 * day) return null
  if (
    baileys &&
    type === 'activation' &&
    (member.phase !== 'ACTIVE_MEMBER' ||
      member.expiry <= new Date() ||
      !member.start ||
      body !== dateText(member.start) + ' – ' + dateText(member.expiry))
  )
    return null
  if (baileys && ['ack', 'rejected'].includes(type)) {
    const proof = await client.payment.findFirst({
      where: { id: job.key.split(':').at(-1), userId: job.userId, sandbox },
    })
    if (
      !proof ||
      proof.status !== (type === 'ack' ? 'PENDING' : 'FAILED') ||
      (type === 'rejected' &&
        (member.proofAt || !['REGISTERED_UNPAID', 'PLAN_SELECTED_PENDING_PAYMENT'].includes(member.phase)))
    )
      return null
  }
  if (dialog) {
    if (!job.userId || !phone || phone !== recipient) throw new Blocked('recipient-mismatch')
    if (!member.optedAt || member.stoppedAt) throw new Blocked('no-consent')
    const last = await client.agentEvent.findFirst({
      where: { action: channel + '.inbound', subject: hash(phone) },
      orderBy: { created: 'desc' },
    })
    member.inboundAt = last?.created
  }
  if (type === 'expiry' && (await client.user.findUnique({ where: { phone } }))) return null
  if (
    type === 'renewal' &&
    (member.expiry?.toISOString() !== job.payload.expiry ||
      member.expiry <= new Date() ||
      (member.selected && member.proofAt))
  )
    return null
  if (type === 'overdue' && member.phase !== 'PLAN_PAYMENT_OVERDUE') return null
  if (
    (type === 'welcome' || type === 'approval') &&
    !admissionMessageAllowed(job, member, await admissionStatus(job.userId, client))
  )
    return null
  const admission = ['welcome', 'approval'].includes(type)
  const plan = admission ? await client.plan.findUnique({ where: { id: 'admission' } }) : null
  if (admission && (plan?.currency !== 'LKR' || plan.amountMinor !== 250000)) throw new Blocked('check-plan')
  if (
    type === 'approval' &&
    (!member.start || !member.expiry || member.expiry <= new Date() || member.phase !== 'ADMISSION_APPROVED')
  )
    throw new Blocked('stale-approval')
  const menu = type === 'approval' && !dialog && !baileys ? await menuFor(job.userId, client) : {}
  // Read current, sender-scoped facts only at delivery. Never send these fields to Groq.
  if (type === 'reply' && job.userId && ['payment', 'membership'].includes(intent)) {
    const admission = await admissionStatus(job.userId, client)
    const latest = intent === 'payment' && await client.payment.findFirst({
      where: { userId: job.userId, sandbox },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    })
    body = memberReply(language, member, admission.status, latest?.status)
  }
  const payload = outgoing(
    phone,
    member,
    type,
    renderMessage(
      type,
      member,
      body,
      plan,
      (baileys || dialog) && type === 'welcome' ? await getGreeting(client) : undefined,
    ),
    choices || (menu.choices?.length ? menu.choices : null),
    job.payload.template,
  )
  return payload ? send(payload, job.key) : null
}


const statusText = {
  en: ['Admission payment due', 'Waiting for admin verification', 'Latest payment unsuccessful', 'Payment confirmed', 'Membership expires', 'Days left', 'Membership expired', 'Please contact the club to check your dates'],
  si: ['ඇතුළත් වීමේ ගාස්තුව ගෙවිය යුතුයි', 'පරිපාලකගේ තහවුරු කිරීම බලාපොරොත්තුවෙන්', 'අවසන් ගෙවීම අසාර්ථකයි', 'ගෙවීම තහවුරුයි', 'සාමාජිකත්වය අවසන් වන දිනය', 'ඉතිරි දින', 'සාමාජිකත්වය අවසන් වූ දිනය', 'දිනය පරීක්ෂා කිරීමට සමාජය අමතන්න'],
  ta: ['சேர்க்கைக் கட்டணம் செலுத்த வேண்டும்', 'நிர்வாகியின் சரிபார்ப்புக்காகக் காத்திருக்கிறது', 'கடைசிக் கட்டணம் தோல்வியடைந்தது', 'கட்டணம் உறுதி செய்யப்பட்டது', 'உறுப்பினர் காலம் முடியும் தேதி', 'மீதமுள்ள நாட்கள்', 'உறுப்பினர் காலம் முடிந்த தேதி', 'தேதியைச் சரிபார்க்க கிளப்பைத் தொடர்பு கொள்ளவும்'],
  singlish: ['Admission fee eka gewanna ona', 'Admin verify karana thuru inna', 'Anthima payment eka asarthakai', 'Payment eka confirm kala', 'Membership eka iwara wena dawasaya', 'Ithuru dawas', 'Membership eka iwara una', 'Dina balanna club ekata katha karanna'],
}

export function memberReply(language, member, admission, payment, now = Date.now()) {
  const words = statusText[language] || statusText.en
  const lines = [member.user.name.trim().split(/\s+/)[0] + ',']
  if (admission === 'AWAITING_ADMIN' || admission === 'AWAITING_VERIFICATION' || payment === 'PENDING')
    lines.push(words[1])
  else if (payment === 'FAILED') lines.push(words[2])
  else if (admission !== 'APPROVED') lines.push(words[0])
  else if (payment === 'PAID') lines.push(words[3])
  if (admission === 'APPROVED' && member.expiry) {
    const days = Math.ceil((member.expiry - now) / day)
    lines.push(words[days > 0 ? 4 : 6] + ' · ' + dateText(member.expiry))
    if (days > 0) lines.push(words[5] + ' · ' + days)
  }
  if (lines.length === 1) lines.push(words[7])
  return lines.join('\n')
}
