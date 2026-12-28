import { admissionStatus } from '../services/admissionService.js'
import { dateText, day } from './supervisor.js'
import { sandbox, bankText } from './config.js'

export const personalIntents = ['membership', 'payment', 'registration', 'renewal', 'history', 'lastPaid']

const labels = {
  en: {
    joined: 'Registered', start: 'Plan starts', plan: 'Plan', renewal: 'Renewal price',
    deadline: 'Pay admission by', history: 'Recent confirmed payments', none: 'No confirmed payments found.',
    approved: 'Admission already paid. You only need to renew.', review: 'Please check with the gym before paying again.',
  },
  si: {
    joined: 'ලියාපදිංචි වූ දිනය', start: 'ආරම්භය', plan: 'සැලසුම', renewal: 'අලුත් කිරීමේ මිල',
    deadline: 'ඇතුළත් වීමේ ගාස්තුව ගෙවිය යුතු අවසන් වේලාව', history: 'තහවුරු කළ මෑත ගෙවීම්', none: 'තහවුරු කළ ගෙවීම් නැත.',
    approved: 'ඇතුළත් වීමේ ගාස්තුව ගෙවා ඇත. සාමාජිකත්වය අලුත් කිරීම පමණක් අවශ්‍යයි.', review: 'නැවත ගෙවීමට පෙර කාර්ය මණ්ඩලය අමතන්න.',
  },
  ta: {
    joined: 'பதிவு செய்த தேதி', start: 'தொடக்கம்', plan: 'திட்டம்', renewal: 'புதுப்பிப்புக் கட்டணம்',
    deadline: 'சேர்க்கைக் கட்டணத்திற்கான கடைசி நேரம்', history: 'சமீபத்தில் உறுதி செய்யப்பட்ட கட்டணங்கள்', none: 'உறுதி செய்யப்பட்ட கட்டணங்கள் இல்லை.',
    approved: 'சேர்க்கைக் கட்டணம் ஏற்கெனவே செலுத்தப்பட்டது. புதுப்பித்தால் போதும்.', review: 'மீண்டும் செலுத்தும் முன் கிளப்பைத் தொடர்பு கொள்ளவும்.',
  },
  singlish: {
    joined: 'Register una dawasa', start: 'Patang ganna dawasa', plan: 'Plan eka', renewal: 'Renew karanna gana',
    deadline: 'Admission gewanna ona welaawa', history: 'Confirm una aluthma payments', none: 'Confirm una payments naha.',
    approved: 'Admission gewala iwara. Renew karanna witharai ona.', review: 'Aye gewanna kalin gym eken ahanna.',
  },
}
const money = row => row.currency + ' ' + (row.amountMinor / 100).toLocaleString('en-US')
const colombo = date => dateText(date) + ' ' + date.toLocaleTimeString('en-GB', {
  timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit',
}) + ' (Sri Lanka)'

// Only the authenticated channel's membership supplies the owner. No model-generated query parameters.
export async function memberAnswer(client, member, intent, language, now = Date.now()) {
  const { userId, user } = member
  if (!userId || member.sandbox !== sandbox) throw Error('Missing membership scope')
  const words = labels[language] || labels.en
  const first = user.name.trim().split(/\s+/)[0] + ',\n'
  if (intent === 'registration') return first + words.joined + ' · ' + dateText(user.createdAt)

  const { status } = await admissionStatus(userId, client)
  const approved = status === 'APPROVED'
  const where = { userId, sandbox }
  const select = { amountMinor: true, currency: true, paidAt: true, plan: { select: { title: true } } }
  if (intent === 'history' || intent === 'lastPaid') {
    const rows = await client.payment.findMany({
      where: { ...where, status: 'PAID', paidAt: { not: null },
        OR: [{ planId: { not: 'admission' } }, { admissionApproval: { isNot: null } }] },
      orderBy: { paidAt: 'desc' }, take: intent === 'history' ? 3 : 1, select,
    })
    if (!rows.length) return first + words.none
    return first + [words.history, ...rows.map(row =>
      [dateText(row.paidAt), row.plan.title, money(row)].join(' · '))].join('\n')
  }
  const latest = await client.payment.findFirst({
    where, orderBy: { createdAt: 'desc' }, select: { ...select, status: true },
  })
  const payment = latest?.status
  const held = member.proofAt || member.phase === 'SUSPICIOUS_REVIEW' || payment === 'PENDING'
  const lines = [memberReply(language, member, status, intent === 'payment' || held ? payment : undefined, now)]
  if (intent === 'payment' && latest) {
    lines.push(latest.plan.title + ' · ' + money(latest))
    if (approved && payment === 'PAID' && latest.paidAt) lines.push(dateText(latest.paidAt))
  }
  if (held || ['AWAITING_ADMIN', 'AWAITING_VERIFICATION'].includes(status) || payment === 'CHARGEDBACK')
    return lines.concat(words.review).join('\n')

  if (!approved) {
    const deadline = new Date(+user.createdAt + 2 * day)
    if (!member.registeredHere || deadline <= now) return lines.concat(words.review).join('\n')
    const fee = await client.plan.findFirst({ where: { id: 'admission', active: true, currency: 'LKR' } })
    if (!fee) return lines.concat(words.review).join('\n')
    lines.push(fee.title + ' · ' + money(fee), words.deadline + ' · ' + colombo(deadline), bankText)
  } else if (intent !== 'payment') {
    const renewal = intent === 'renewal' || intent === 'admission'
    const id = (renewal && member.selected) || member.currentPlan
    const plan = id && await client.plan.findUnique({ where: { id } })
    if (renewal) lines.push(words.approved)
    if (plan) lines.push(words.plan + ' · ' + plan.title)
    if (!renewal && member.start) lines.push(words.start + ' · ' + dateText(member.start))
    if (renewal) lines.push(plan?.active ? words.renewal + ' · ' + money(plan) : words.review)
  }
  return lines.join('\n')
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
  else if (['FAILED', 'CANCELLED', 'CHARGEDBACK'].includes(payment)) lines.push(words[2])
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
