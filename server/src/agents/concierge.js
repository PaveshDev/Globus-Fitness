import { reminderTypes, reminderWindow, eligibleAdmission, incomingPending } from './admissionReminders.js'
import { wordsFor, planName, bankBlock, languageOf } from './chatCopy.js'
import { memberAnswer, personalIntents } from './memberAnswers.js'
export { memberReply } from './memberAnswers.js'
import { renderMessage, getGreeting } from './messages.js'
import { Blocked } from './providers/dialog360Provider.js'
import { hash } from './receipts.js'
import { db } from '../config/database.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { account, dateText, plans, selectPlan, enqueue, day, jobKey, scope } from './supervisor.js'
import { cfg, sandbox, recipients, channel, baileys, dialog, recipient } from './config.js'
import { download, outgoing, send } from './whatsapp.js'
import { submit } from './receipts.js'
import { ai } from './provider.js'

export function fallback(text) {
  const language = languageOf(text)
  const personal = intent => ({ language, intent, escalate: false })
  if (/^(?:hello|hi|hey|good (?:morning|evening|afternoon)|ayubowan|ආයුබෝවන්|හායි|வணக்கம்|ஹாய்)[!. ]*$/i.test(text)) return personal('greeting')
  if (/^(?:ok|🙏|👍|thanks|thank you|sthuthi|istuti|ස්තුතියි|ස්තූතියි|நன்றி)[!. 🙏]*$/iu.test(text)) return personal('thanks')
  if (/payment history|my payments\b|recent payments|past payments|ගෙවීම් ඉතිහාස|கட்டண வரலாறு/i.test(text))
    return personal('history')
  if (/last (?:successful )?payment|last paid|(?:when|how much) did i (?:last )?pay|අවසන් ගෙවීම|கடைசி கட்டணம்/i.test(text))
    return personal('lastPaid')
  if (/when did i (?:join|register)|registration date|join(?:ing)? date|register una|ලියාපදිංචි වූ|பதிவு செய்த/i.test(text))
    return personal('registration')
  if (/next (?:monthly )?(?:fee|payment|due|renewal)|how much (?:do i owe|should i pay)|renewal (?:cost|fee|price)|when .*renew|ඊළඟ ගෙවීම|அடுத்த கட்டணம்/i.test(text))
    return personal('renewal')
  if (/my (?:current )?plan|what plan am i|membership (?:start|active|valid)|என் உறுப்பினர்|මගේ සාමාජිකත්වය|when did .*start|am i active|mage plan|මගේ සැලසුම|எனது திட்டம்/i.test(text))
    return personal('membership')
  if (/expir|days? (left|remaining)|දවස් කී|நாட்கள் மீத|iwara wenne|my membership status|කල් ඉකුත්|දින කී|காலாவதி|எத்தனை நாட்கள்|dawas kiyak/i.test(text))
    return { language, intent: 'membership', escalate: false }
  if (/did i pay|payment status|my payment|my slip|did you receive|கட்டண நிலை|ගෙවීමේ තත්ත්වය|ගෙවීම ලැබ|பணம் கிடைத்த|payment eka/i.test(text))
    return { language, intent: 'payment', escalate: false }
  const intent = /time|open|hours|wela+wa|arala|වෙලාව|திறக்கும்|වේලා|විවෘත|நேர|திற/i.test(text)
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
  const w = wordsFor(language)
  if (intent === 'greeting') return '👋 ' + w.greeting
  if (intent === 'thanks') return w.thanks
  if (intent === 'hours') return '🕒 *' + w.hours + '*\n\n' + w.daily + ' · 06:00 – 22:00'
  if (intent === 'equipment') return '🏋️ *' + w.equipment + '*\n\n' + w.gear
  if (intent === 'plans' && !menu) return w.help
  if (intent === 'plans' && menu) return '📋 *' + w.menu + '*\n\n' + menu + '\n\n' + w.choose
  if (['plans', 'admission'].includes(intent))
    return '*' + w.admission + '* · LKR 2,500\n\n' + bankBlock(language) + '\n\n' + w.receipt
  return w.help
}
async function menuFor(userId, client = db, language = 'en') {
  const { status } = await admissionStatus(userId, client)
  const rows = await client.plan.findMany({
    where: { active: true, id: { in: plans }, currency: 'LKR' },
    orderBy: { months: 'asc' },
  })
  const choices = rows.map((p) => ({
    id: String(plans.indexOf(p.id) + 1),
    title: baileys ? planName(p, language) : planName(p, language).slice(0, 24),
    description: 'LKR ' + (p.amountMinor / 100).toLocaleString('en-US'),
  }))
  return { status, rows, choices: status === 'APPROVED' ? choices : [] }
}

const planCopy = {
  en: ['Available membership plans', 'Your one-time admission fee includes your first 30 days from registration. These plans are for renewals.', 'We’re reviewing your admission payment. You can choose a renewal plan after approval.', 'You can choose a renewal plan after admission is approved.', 'Average per month'],
  ta: ['உறுப்பினர் திட்டங்கள்', 'ஒருமுறை செலுத்தும் சேர்க்கைக் கட்டணத்தில் பதிவு செய்த நாளிலிருந்து முதல் 30 நாட்கள் அடங்கும். இவை புதுப்பிப்புத் திட்டங்கள்.', 'உங்கள் சேர்க்கைக் கட்டணத்தைச் சரிபார்க்கிறோம். உறுதி செய்த பிறகு திட்டத்தைத் தேர்வு செய்யலாம்.', 'சேர்க்கை உறுதியான பிறகு திட்டத்தைத் தேர்வு செய்யலாம்.', 'மாதச் சராசரி'],
  si: ['සාමාජිකත්ව සැලසුම්', 'එක් වරක් ගෙවන ඇතුළත් වීමේ ගාස්තුවට ලියාපදිංචි වූ දින සිට මුල් දින 30 ඇතුළත්. මේ සැලසුම් අලුත් කිරීම සඳහායි.', 'ඔබේ ගෙවීම පරීක්ෂා කරමින් පවතිනවා. තහවුරු කළ පසු සැලසුමක් තෝරන්න පුළුවන්.', 'ඇතුළත් වීම තහවුරු කළ පසු සැලසුමක් තෝරන්න පුළුවන්.', 'මාසික සාමාන්‍යය'],
  singlish: ['Membership plans', 'Admission fee ekata register una dawase idan mul dawas 30 athulath. Me plans renew karanna.', 'Admission payment eka check karanawa. Confirm unama plan ekak thoranna puluwan.', 'Admission confirm unama plan ekak thoranna puluwan.', 'Maasekata saamaanya gana'],
}

export function planReply({ rows, status }, language, details) {
  const w = wordsFor(language)
  if (!rows.length) return w.help
  const approved = status === 'APPROVED'
  const [title, intro, pending, unpaid, average] = planCopy[language] || planCopy.en
  const amount = value => 'LKR ' + value.toLocaleString('en-US')
  const list = rows.map(row => {
    const prefix = approved ? (plans.indexOf(row.id) + 1) + '. ' : '• '
    const line = prefix + planName(row, language) + ' · ' + amount(row.amountMinor / 100)
    return details && row.months > 1
      ? line + '\n   ' + average + ' ≈ ' + amount(Math.round(row.amountMinor / 100 / row.months))
      : line
  })
  const footer = approved ? w.choose : intro + '\n' + (status === 'PAYMENT_REQUIRED' ? unpaid : pending)
  return ['📋 *' + (approved ? w.menu : title) + '*', list.join(details ? '\n\n' : '\n'), footer].join('\n\n')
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
      notice: 'upload',
    })
  if (payload.media) {
    if ((await admissionStatus(userId)).status === 'APPROVED' && !p.selected) {
      await enqueue(db, 1, 'human', key, userId, { reason: 'Receipt received without plan selection' })
      await enqueue(db, 1, 'send', key, userId, {
        type: 'reply',
        notice: 'resend',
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
  if (/^(?:ok|👍|🙏)$/iu.test(text) && history[0]?.payload.language)
    local.language = history[0].payload.language
  const followUp = history[0]?.payload.intent === 'plans' &&
    /^(?:more |show |more plan )?(?:details?|info|tell me more|compare|விவரங்கள்|விபரம்|විස්තර|wisthara)[.!? ]*$/iu.test(text)
  const catalogue = followUp || /\b(?:available (?:\w+ )*plans?|plans|monthly plans?|membership options|packages|monthly fees?)\b|திட்டங்கள்|සැලසුම්/i.test(text) && local.intent !== 'membership'
  if (catalogue) {
    local.intent = 'plans'
    local.escalate = false
    if (followUp && /^wisthara/i.test(text)) local.language = 'singlish'
  }
  const restricted = /\[redacted\]|\b(?:nic|password|pin|secret|token|friend|someone else|another member|other members?|all customers|all members)\b|\w[’']s (?:membership|plan|payment)|මිතුර|நண்ப/i.test(text)
  const prediction =
    safe && !catalogue && !restricted && !personalIntents.includes(local.intent) && !['greeting', 'thanks'].includes(local.intent) &&
    (await ai.converse(
      text,
      history.reverse().map((h) => h.payload.intent),
    ))
  const answer = prediction || local
  if (local.language !== 'en' || /\b(?:my|when|what|how|please|does|is|are|have|can)\b/i.test(text))
    answer.language = local.language
  if (restricted || /refund|dispute|fraud|complaint|manager|human|scam|wrong payment/i.test(text)) answer.escalate = true
  if (answer.escalate || ['unknown', 'help'].includes(answer.intent)) {
    await enqueue(db, 1, 'human', key, userId, { reason: 'Customer needs help' })
    answer.intent = 'help'
  }
  const { intent } = answer
  await serializable(async (tx) => {
    await enqueue(tx, 1, 'context', key, userId, answer)
    await enqueue(tx, 1, 'send', key, userId, {
      type: 'reply',
      intent,
      language: answer.language,
      details: followUp || /details|compare|average/i.test(text),
      body: personalIntents.includes(intent) || ['plans', 'admission'].includes(intent) ? '' : reply(answer),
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
  const { type, choices, intent, notice } = job.payload
  let { language } = job.payload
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
  const reminder = reminderTypes.includes(type)
  if (reminder) {
    const now = new Date()
    if (!baileys || !job.userId || reminderWindow(member.user.createdAt, now) !== type ||
        !(await client.agentMembership.findFirst({
          where: { ...eligibleAdmission(now), userId: job.userId }, select: { userId: true },
        }))) return null
    if (await incomingPending(client, job.userId)) throw new Blocked('incoming-pending')
  }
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
      member.proofAt || member.phase === 'SUSPICIOUS_REVIEW' ||
      (job.payload.plan && job.payload.plan.id !== (member.selected || member.currentPlan)))
  )
    return null
  if (type === 'overdue' && member.phase !== 'PLAN_PAYMENT_OVERDUE') return null
  if (
    (type === 'welcome' || type === 'approval') &&
    !admissionMessageAllowed(job, member, await admissionStatus(job.userId, client))
  )
    return null
  const admission = reminder || ['welcome', 'approval'].includes(type)
  const plan = admission ? await client.plan.findUnique({ where: { id: 'admission' } }) : null
  if (admission && (plan?.currency !== 'LKR' || plan.amountMinor !== 250000)) throw new Blocked('check-plan')
  if (
    type === 'approval' &&
    (!member.start || !member.expiry || member.expiry <= new Date() || member.phase !== 'ADMISSION_APPROVED')
  )
    throw new Blocked('stale-approval')
  const catalogue = type === 'reply' && intent === 'plans'
  const menu = catalogue || (type === 'approval' && !dialog && !baileys)
    ? await menuFor(job.userId, client, language) : {}
  if (catalogue) body = planReply(menu, language, job.payload.details)
  // Number-only selections and asynchronous notifications inherit recent, consented chat language.
  if (baileys && !language && job.userId && (notice || !['welcome', 'test', 'reply'].includes(type))) {
    const recent = await client.agentJob.findFirst({
      where: { userId: job.userId, sandbox, kind: 'context', key: { startsWith: scope },
        created: { gte: new Date(Math.max(+member.optedAt || 0, Date.now() - cfg.AI_RETENTION_DAYS * day)) } },
      select: { payload: true }, orderBy: { created: 'desc' },
    })
    language = recent?.payload.language || 'en'
  }
  if (notice) body = wordsFor(language)[notice]
  // Read current, sender-scoped facts only at delivery. Never send these fields to Groq.
  if (type === 'reply' && (personalIntents.includes(intent) || intent === 'admission')) {
    if (!job.userId || !member.optedAt || member.stoppedAt) return null
    body = await memberAnswer(client, member, intent, language)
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
      language, type === 'renewal' ? { ...job.payload, selected: member.selected } : job.payload,
    ),
    choices || (menu.choices?.length ? menu.choices : null),
    job.payload.template,
  )
  return payload ? send(payload, job.key) : null
}
