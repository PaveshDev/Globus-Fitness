import { hasMembership } from '../services/memberAccess.js'
import { env } from '../config/env.js'
import { deskPassword } from './accountRecovery.js'
import { reminderTypes, reminderWindow, eligibleAdmission, inactiveStaff, incomingPending } from './admissionReminders.js'
import { wordsFor, planName, bankBlock, languageOf } from './chatCopy.js'
import { staffNotice, memberAnswer, personalIntents } from './memberAnswers.js'
export { memberReply } from './memberAnswers.js'
import { renderMessage, getGreeting } from './messages.js'
import { Blocked } from './providers/dialog360Provider.js'
import { hash } from './receipts.js'
import { db } from '../config/database.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { account, dateText, plans, selectPlan, enqueue, day, jobKey, scope, voiceAgent } from './supervisor.js'
import { cfg, sandbox, recipients, channel, baileys, dialog, recipient } from './config.js'
import { download, outgoing, send } from './whatsapp.js'
import { submit } from './receipts.js'
import { ai } from './provider.js'
import { hoursReply, visitDate } from './clubHours.js'
import { listen, voiceCurrent } from './voice.js'
import { eligible } from './providers/baileysProvider.js'
import { coachingAllowed, coachingReply, fitnessQuestion } from './fitness.js'
import { gymAddress, directions } from '../../../client/src/data/clubInfo.js'

const asksHours = /\b(?:time|timings?|open(?:s|ing|ed)?|clos(?:e|es|ed|ing)|hours?|schedule|weekends?|sundays?|saturdays?|wela+wa|arala|wahala|arinne|wahanne|irida|keeyata|kiyata|neram|thirakkum)\b|වෙලාව|වේලා|විවෘත|ඉරිදා|වහන|අරින|நேர|(?:[ஒஓ]|ஜிம[ொோ])(?:ப்)?பன்|கி?ள[ொோ]ஸ்|க்ளோஸ்|திற|மூட|ஞாயிறு|விடுமுறை/i
const asksLocation = /\b(?:address|location|directions|maps?|where (?:is|are|can i find) (?:you|the gym|globus)|koheda|enga irukku)\b|ලිපිනය|කොහෙද|முகவரி|எங்கே/i
const asksNow = /\b(?:now|currently|right this minute|dan|ippa|ippo)\b|දැන්|இப்ப[ோொ]?|இப்போது/i
const asksBank = /\b(?:bank (?:details|account|info)|where (?:can|do|should) i (?:pay|transfer)|how (?:can|do) i pay)\b|බැංකු|வங்கி/i
const adminRole = /\b(?:admin(?:istrator)?|owner|manager|reception|staff|gym team)\b|நிர்வாக|அட்மின்|மேலாளர்|පරිපාලක|ඇඩ්මින්|කළමනාකරු/i
const contactRequest = /\b(?:contact|call|phone|number|mobile|whatsapp|reach|speak|talk|details|no|num|nombara\w*)\b|தொடர்பு|எண்|நம்பர்|பேச|අංක|දුරකථන|නම්බ|කතා/i
const adminLabels = { en: 'Gym administrator', ta: 'ஜிம் நிர்வாகி', si: 'ජිම් පරිපාලක', singlish: 'Gym admin' }

export function fallback(text, previous) {
  const language = languageOf(text)
  const personal = intent => ({ language, intent, escalate: false })
  if ((adminRole.test(text) && contactRequest.test(text)) || /^(?:admin|contact (?:details|number)|gym contact number)[?!. ]*$/i.test(text))
    return personal('adminContact')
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
  if (asksBank.test(text)) return personal('bank')
  if (asksLocation.test(text)) return personal('location')
  if (fitnessQuestion(text, previous)) return personal('fitness')
  if (visitDate(text) && (previous?.intent === 'hours' || /\bgym\b|ஜிம்|ජිම්/i.test(text)) &&
      !/fee|price|payment|cost|plan|join|membership|கட்டண|ගාස්තු/i.test(text))
    return { ...personal('hours'), language: language === 'en' && previous?.intent === 'hours' && !/\b(?:gym|when|what|open)\b/i.test(text) ? previous.language : language }
  if (previous?.intent === 'hours' && /^(?:(?:and|what about|how about) )?(?:now|tomorrow|today|weekdays?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|morning|evening|heta|ada|dan|හෙට|අද|දැන්|நாளை|இன்று|இப்போது|\d{1,2}(?::\d\d)? ?[ap]m)[?!. ]*$/i.test(text))
    return { ...personal('hours'), language: language === 'en' ? previous.language : language }
  if (previous && /^(?:how much|what amount|how much was it|kiyada|keeyada|எவ்வளவு|කීයද)[?!. ]*$/i.test(text)) {
    const follow = { history: 'lastPaid', lastPaid: 'lastPaid', payment: 'payment', membership: 'renewal', renewal: 'renewal', plans: 'plans', admission: 'admission' }[previous.intent]
    if (follow) return { ...personal(follow), language: language === 'en' ? previous.language : language }
  }
  const intent = asksHours.test(text)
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
  if (intent === 'clarify') return w.clarify
  if (intent === 'hours') return hoursReply(language)
  if (intent === 'adminContact') return '📞 *' + (adminLabels[language] || adminLabels.en) +
    '*\n\n+94 75 472 0246\nWhatsApp · https://wa.me/94754720246'
  if (intent === 'location') return '📍 *' + w.location + '*\n\nGlobus Fitness Club\n' + gymAddress + '\n' + directions
  if (intent === 'bank') return bankBlock(language) + '\n\n' + w.receipt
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
    where: { active: true, id: { in: [...plans, 'day-pass'] }, currency: 'LKR' },
    orderBy: { months: 'asc' },
  })
  const choices = rows.filter(row => plans.includes(row.id)).map((p) => ({
    id: String(plans.indexOf(p.id) + 1),
    title: baileys ? planName(p, language) : planName(p, language).slice(0, 24),
    description: 'LKR ' + (p.amountMinor / 100).toLocaleString('en-US'),
  }))
  return { status, rows, choices: status === 'APPROVED' ? choices : [] }
}

const planCopy = {
  en: ['Training options', 'Day pass', 'Walk in and pay the staff at the gym. No registration or admission fee.', 'The one-time admission fee covers your first 30 days. Renew every 30 days after that.', 'We’re reviewing your admission payment. Please wait for confirmation.', 'Reply 1 to renew your monthly membership for 30 days.'],
  ta: ['பயிற்சி முறைகள்', 'ஒரு நாள் கட்டணம்', 'நேரில் வந்து பொறுப்பாளரிடம் செலுத்துங்கள். பதிவோ சேர்க்கைக் கட்டணமோ தேவையில்லை.', 'சேர்க்கைக் கட்டணத்தில் முதல் 30 நாட்கள் அடங்கும். பின்னர் 30 நாட்களுக்கு ஒருமுறை புதுப்பிக்கலாம்.', 'உங்கள் சேர்க்கைக் கட்டணத்தைச் சரிபார்க்கிறோம். உறுதிப்படுத்தும் வரை காத்திருக்கவும்.', '30 நாட்களுக்குப் புதுப்பிக்க 1 எனப் பதிலளிக்கவும்.'],
  si: ['පුහුණු විකල්ප', 'දිනක ගාස්තුව', 'ජිම් එකේ භාරකරුට ගෙවන්න. ලියාපදිංචියක් හෝ ඇතුළත් වීමේ ගාස්තුවක් අවශ්‍ය නැහැ.', 'ඇතුළත් වීමේ ගාස්තුවට මුල් දින 30 ඇතුළත්. ඉන්පසු දින 30කට වරක් අලුත් කරන්න.', 'ගෙවීම පරීක්ෂා කරනවා. තහවුරු කරන තුරු රැඳී සිටින්න.', 'දින 30කට අලුත් කිරීමට 1 එවන්න.'],
  singlish: ['Training options', 'Dawasaka gaasthuwa', 'Gym ekata awith staff ekata gewanna. Register wenna hari admission gewanna hari ona naha.', 'Admission ekata mul dawas 30 athulath. Ita passe dawas 30kata sarayak renew karanna.', 'Admission payment eka check karanawa. Confirm wenakan inna.', 'Dawas 30kata renew karanna 1 kiyala reply karanna.'],
}

export function planReply({ rows, status }, language, dayOnly) {
  if (status === 'COMPLIMENTARY' && !dayOnly) return staffNotice(true, language)
  const w = wordsFor(language)
  const [title, daily, walkIn, admission, pending, renew] = planCopy[language] || planCopy.en
  const month = rows.find(row => row.id === 'monthly')
  const pass = rows.find(row => row.id === 'day-pass')
  const price = row => 'LKR ' + (row.amountMinor / 100).toLocaleString('en-US')
  const sections = []
  if (month && !dayOnly) {
    const note = status === 'APPROVED' ? renew : status === 'PAYMENT_REQUIRED' ? w.admission + ' · LKR 2,500\n' + admission : pending
    sections.push('*' + planName(month, language) + ' · ' + price(month) + '*\n' + note)
  }
  if (pass) sections.push('*' + daily + ' · ' + price(pass) + '*\n' + walkIn)
  return sections.length ? ['🏋️ *' + title + '*', ...sections].join('\n\n') : w.help
}
export async function incoming(job) {
  const { userId, key, payload } = job
  const p = await db.agentMembership.findUnique({
    where: account(userId),
    include: { user: { select: { id: true, name: true, phone: true, role: true, staffMemberSince: true } } },
  })
  if (
    !p || !hasMembership(p.user) ||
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
  if (p.complimentarySince && (payload.media || payload.text === '1'))
    return enqueue(db, 1, 'send', key, userId, { type: 'complimentary' })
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
  const voice = job.agent === voiceAgent
  if (voice && (!baileys || !eligible(p.user.phone))) return
  const text = voice ? await listen(job, p.user.phone) : payload.text || ''
  if (voice && !text) return
  if (!text) return enqueue(db, 1, 'human', key, userId, { reason: 'Unsupported message' })
  if (!voice && text === '1' && (await admissionStatus(userId)).status === 'APPROVED') {
    return serializable((tx) => selectPlan(tx, userId, 'monthly'))
  }
  const history = await db.agentJob.findMany({
    where: {
      userId,
      sandbox,
      kind: 'context',
      key: { startsWith: scope },
      created: { gt: new Date(Math.max(+p.optedAt, Date.now() - (voice ? 30 * 60000 : cfg.AI_RETENTION_DAYS * day))) },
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
  const previous = history[0]?.payload.intent === 'fitness' && +history[0].created < Date.now() - 30 * 60000
    ? undefined : history[0]?.payload
  const local = fallback(text, previous)
  if (/^(?:ok|👍|🙏)$/iu.test(text) && history[0]?.payload.language)
    local.language = history[0].payload.language
  const followUp = history[0]?.payload.intent === 'plans' &&
    /^(?:more |show |more plan )?(?:details?|info|tell me more|compare|விவரங்கள்|விபரம்|විස්තර|wisthara)[.!? ]*$/iu.test(text)
  const dayOnly = /\b(?:day[ -]?pass(?:es)?|(?:daily|day) (?:plans?|rates?|prices?|fees?|payments?|membership|charges?)|per day|one day|single day|walk[ -]?in|dawasakata|dawasak)\b|ஒரு நாள்|தினசரி|දවසකට|දිනක/i.test(text)
  const catalogue = dayOnly || /^[1-4]$/.test(text) || followUp || /\b(?:available (?:\w+ )*plans?|plans|monthly plans?|membership options|packages|monthly (?:fees?|prices?|rates?|costs?))\b|திட்டங்கள்|සැලසුම්/i.test(text) && local.intent !== 'membership'
  if (catalogue && !['adminContact', 'fitness'].includes(local.intent)) {
    local.intent = 'plans'
    local.escalate = false
    if (followUp && /^wisthara/i.test(text)) local.language = 'singlish'
  }
  const restricted = /\[redacted\]|\b(?:nic|password|pin|secret|token|friend|someone else|another member|other members?|all customers|all members)\b|\w[’']s (?:membership|plan|payment)|මිතුර|நண்ப/i.test(text)
  const prediction =
    safe && !catalogue && !restricted && !personalIntents.includes(local.intent) && !['greeting', 'thanks', 'hours', 'location', 'bank', 'adminContact', 'fitness'].includes(local.intent) &&
    (await ai.converse(
      text,
      history.slice().reverse().map(h => h.payload.intent),
      previous?.language,
    ))
  const answer = prediction || local
  if (local.language !== 'en' || /\b(?:my|when|what|how|please|does|is|are|have|can)\b/i.test(text))
    answer.language = local.language
  if (answer.intent === 'dayPass') {
    answer.intent = 'plans'
    answer.dayOnly = true
  }
  if (answer.intent === 'hoursNow') {
    answer.intent = 'hours'
    answer.showStatus = true
  }
  const needsStaff = restricted || /refund|dispute|fraud|complaint|scam|wrong payment/i.test(text) ||
    (answer.intent !== 'adminContact' && /manager|human/i.test(text))
  if (!needsStaff && ['unknown', 'help'].includes(answer.intent)) {
    answer.intent = 'clarify'
    answer.escalate = false
  } else if (needsStaff || answer.escalate) {
    await enqueue(db, 1, 'human', key, userId, { reason: 'Customer needs help' })
    answer.intent = 'help'
  }
  const { intent } = answer
  if (intent === 'fitness') {
    if (previous?.intent === 'fitness' && local.language === 'en' && !prediction &&
        !/\b(?:my|what|how|please|can|give|need|want)\b/i.test(text)) answer.language = previous.language
    const coaching = await coachingReply(db, ai, p, text, answer.language, previous)
    return serializable(async tx => {
      if (voice && !await voiceCurrent(tx, job, p.user.phone)) return
      await enqueue(tx, 1, 'context', key, userId, {
        intent, language: answer.language, ...(coaching.preferences && { preferences: coaching.preferences }),
      })
      await enqueue(tx, 1, 'send', key, userId, {
        type: 'reply', intent: coaching.generated ? 'fitness' : 'fitnessNotice',
        language: answer.language, body: coaching.body,
      })
    })
  }
  await serializable(async (tx) => {
    if (voice && !await voiceCurrent(tx, job, p.user.phone)) return
    await enqueue(tx, 1, 'context', key, userId, answer)
    await enqueue(tx, 1, 'send', key, userId, {
      type: 'reply',
      intent,
      language: answer.language,
      dayOnly: dayOnly || Boolean(answer.dayOnly),
      visit: visitDate(text, job.created),
      showStatus: asksNow.test(text) || Boolean(answer.showStatus),
      extraHours: intent !== 'help' && intent !== 'hours' && asksHours.test(text.replace(/\btime\b/gi, '')),
      extraLocation: intent !== 'help' && intent !== 'location' && asksLocation.test(text),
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
        include: { user: { select: { phone: true, name: true, createdAt: true, staffMemberSince: true } } },
      })
    : job.payload
  if (member?.user?.staffMemberSince) member.user.createdAt = member.user.staffMemberSince
  if (!member || (member.optedAt && new Date(member.optedAt) > job.created && type !== 'expiry')) return null
  if (member.complimentarySince && !['test', 'reply', 'complimentary'].includes(type)) return null
  if (type === 'complimentary' && !member.complimentarySince) return null
  if (type === 'staff-inactive' && !await client.agentMembership.findFirst({
    where: { ...inactiveStaff(new Date()), userId: job.userId }, select: { userId: true },
  })) return null
  if (intent === 'fitness' && !await coachingAllowed(client, member)) return null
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
  if (type === 'workout') {
    if (!baileys || !member.optedAt || member.stoppedAt || !member.expiry || member.expiry <= new Date()) return null
    const paid = await admissionStatus(job.userId, client)
    if (paid.status !== 'APPROVED' || paid.paymentId !== job.payload.paymentId) return null
  }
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
  if (catalogue) body = planReply(menu, language, job.payload.dayOnly)
  // Number-only selections and asynchronous notifications inherit recent, consented chat language.
  if (baileys && !language && job.userId && (notice || !['welcome', 'test', 'reply'].includes(type))) {
    const recent = await client.agentJob.findFirst({
      where: { userId: job.userId, sandbox, kind: 'context', key: { startsWith: scope },
        created: { gte: new Date(Math.max(+member.optedAt || 0, Date.now() - cfg.AI_RETENTION_DAYS * day)) } },
      select: { payload: true }, orderBy: { created: 'desc' },
    })
    language = recent?.payload.language || 'en'
  }
  if (type === 'staff-inactive' || type === 'complimentary') body = staffNotice(type === 'complimentary', language)
  if (notice) body = wordsFor(language)[notice]
  // Read current, sender-scoped facts only at delivery. Never send these fields to Groq.
  if (type === 'reply' && (personalIntents.includes(intent) || intent === 'admission')) {
    if (!job.userId || !member.optedAt || member.stoppedAt) return null
    body = await memberAnswer(client, member, intent, language)
  }
  if (type === 'reply' && intent !== 'help') {
    if (intent === 'hours') body = hoursReply(language, job.payload.showStatus, new Date(), job.payload.visit)
    if (job.payload.extraHours) body += '\n\n' + hoursReply(language, job.payload.showStatus, new Date(), job.payload.visit)
    if (job.payload.extraLocation) body += '\n\n' + reply({ intent: 'location', language })
  }
  let messageData = job.payload
  if (type === 'selection' || type === 'renewal') {
    const id = type === 'renewal' ? member.selected || member.currentPlan : job.payload.planId || job.payload.plan?.id
    if (!plans.includes(id)) return null
    const current = await client.plan.findFirst({ where: { id, active: true, currency: 'LKR' } })
    if (!current) return null
    messageData = { ...job.payload, plan: current, selected: member.selected }
    if (type === 'selection') body = current.title + ' · LKR ' + (current.amountMinor / 100).toLocaleString('en-US')
  }
  let message = renderMessage(
    type,
    member,
    body,
    plan,
    (baileys || dialog) && type === 'welcome' ? await getGreeting(client) : undefined,
    language, messageData,
  )
  if (type === 'approval' && member.user?.staffMemberSince && +member.start > +member.user.staffMemberSince)
    message = 'Payment confirmed! Your first 30 days start on approval.\nCoverage: ' + dateText(member.start) + ' - ' + dateText(member.expiry)
  if (type === 'approval' && baileys && member.optedAt && !member.stoppedAt) {
    const row = await client.accountChallenge.findFirst({ where: {
      userId: job.userId, purpose: 'walk-in', phone, expiresAt: { gt: new Date() },
    } })
    if (row) {
      const until = row.expiresAt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit' })
      message = '*Welcome to Globus Fitness Club!*\n\n' + message +
        '\n\n*Your first login*\n' + env.clientOrigin.replace(/\/$/, '') + '/login' +
        '\nPhone: +' + phone + '\nOne-time password: ' + deskPassword(row) +
        '\nUse once before ' + until + ' Sri Lanka time. Keep it private. After signing in, set your own password within 15 minutes. If you miss this step, use Forgot password.'
    }
  }
  const payload = outgoing(
    phone,
    member,
    type,
    message,
    job.payload.dayOnly ? null : choices || (menu.choices?.length ? menu.choices : null),
    job.payload.template,
  )
  return payload ? send(payload, job.key) : null
}
