import { wordsFor, bankBlock, planName } from './chatCopy.js'
import { admissionStatus } from '../services/admissionService.js'
import { dateText, day } from './supervisor.js'
import { sandbox } from './config.js'

export const personalIntents = ['membership', 'payment', 'registration', 'renewal', 'history', 'lastPaid']

const labels = {
  en: {
    joined: 'Registered', start: 'Start date', plan: 'Plan', renewal: 'Renewal price',
    deadline: 'Pay admission by', history: 'Recent confirmed payments', none: 'No confirmed payments found.',
    approved: 'You’ve already paid the admission fee. Only the renewal fee applies.', review: 'Please check with the gym before paying again.',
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
}) + ' (UTC+05:30)'

// Only the authenticated channel's membership supplies the owner. No model-generated query parameters.
export function staffNotice(free, language) {
  const copy = free ? {
    en: 'Your complimentary staff membership is active. No admission or monthly payment is due.',
    ta: 'உங்கள் இலவச ஊழியர் உறுப்பினர் சலுகை செயலில் உள்ளது. சேர்க்கை அல்லது மாதக் கட்டணம் தேவையில்லை.',
    si: 'ඔබගේ නොමිලේ කාර්ය මණ්ඩල සාමාජිකත්වය සක්‍රියයි. ඇතුළත් වීමේ හෝ මාසික ගාස්තු අවශ්‍ය නැත.',
  } : {
    en: 'Your gym membership is inactive. Your front desk access is unchanged. Pay the Rs. 2,500 admission fee anytime. Your first 30 days start when payment is approved.',
    ta: 'உங்கள் ஜிம் உறுப்பினர் நிலை செயலற்றது. ஊழியர் அணுகல் மாறாது. ரூ. 2,500 சேர்க்கைக் கட்டணத்தை எப்போது வேண்டுமானாலும் செலுத்தலாம். ஒப்புதல் கிடைத்த நாளிலிருந்து 30 நாட்கள் தொடங்கும்.',
    si: 'ඔබගේ ජිම් සාමාජිකත්වය අක්‍රියයි. කාර්ය මණ්ඩල ප්‍රවේශය වෙනස් නොවේ. රු. 2,500 ඇතුළත් වීමේ ගාස්තුව ඕනෑම විටක ගෙවිය හැක. අනුමත වූ දින සිට දින 30 ආරම්භ වේ.',
  }
  return copy[language] || copy.en
}

export async function memberAnswer(client, member, intent, language, now = Date.now()) {
  const { userId, user } = member
  if (!userId || member.sandbox !== sandbox) throw Error('Missing membership scope')
  const words = labels[language] || labels.en
  const w = wordsFor(language)
  const first = w.hello + ' ' + user.name.trim().split(/\s+/)[0] + '! 👋\n\n'
  if (intent === 'registration') return first + '*' + w.registration + '*\n' + words.joined + ' · ' + dateText(user.createdAt)

  const { status } = await admissionStatus(userId, client)
  const approved = status === 'APPROVED'
  const where = { userId, sandbox }
  const select = { amountMinor: true, currency: true, paidAt: true, plan: { select: { id: true, title: true } } }
  if (intent === 'history' || intent === 'lastPaid') {
    const rows = await client.payment.findMany({
      where: { ...where, status: 'PAID', paidAt: { not: null },
        OR: [{ planId: { not: 'admission' } }, { admissionApproval: { isNot: null } }] },
      orderBy: { paidAt: 'desc' }, take: intent === 'history' ? 3 : 1, select,
    })
    if (!rows.length) return first + words.none
    return first + ['🧾 *' + (intent === 'lastPaid' ? w.lastPaid : words.history) + '*', ...rows.map(row =>
      [dateText(row.paidAt), planName(row.plan, language), money(row)].join(' · '))].join('\n\n')
  }
  if (status === 'COMPLIMENTARY') return first + staffNotice(true, language)
  if (status === 'PAYMENT_REQUIRED' && user.staffMemberSince && +user.staffMemberSince + 2 * day <= now)
    return first + staffNotice(false, language) + '\n\n' + bankBlock(language)
  const latest = await client.payment.findFirst({
    where, orderBy: { createdAt: 'desc' }, select: { ...select, status: true },
  })
  const payment = latest?.status
  const held = member.proofAt || member.phase === 'SUSPICIOUS_REVIEW' || payment === 'PENDING'
  const renewal = intent === 'renewal' || intent === 'admission'
  const id = (renewal && member.selected) || member.currentPlan
  const plan = approved && id && intent !== 'payment' && await client.plan.findUnique({ where: { id } })
  const lines = [memberReply(language, member, status, intent === 'payment' || held ? payment : undefined, now, intent, plan)]
  if (intent === 'payment' && latest) {
    lines.push(planName(latest.plan, language) + ' · ' + money(latest))
    if (approved && payment === 'PAID' && latest.paidAt) lines.push(dateText(latest.paidAt))
  }
  if (held || ['AWAITING_ADMIN', 'AWAITING_VERIFICATION'].includes(status) || payment === 'CHARGEDBACK')
    return lines.concat('\n' + words.review).join('\n')

  if (!approved) {
    const deadline = new Date(+user.createdAt + 2 * day)
    if (!member.registeredHere || deadline <= now) return lines.concat(words.review).join('\n')
    const fee = await client.plan.findFirst({ where: { id: 'admission', active: true, currency: 'LKR' } })
    if (!fee) return lines.concat(words.review).join('\n')
    lines.push(planName(fee, language) + ' · ' + money(fee), words.deadline + ' · ' + colombo(deadline), '\n' + bankBlock(language), '\n' + w.receipt)
  } else if (renewal) {
    lines.push('\n' + words.approved)
    if (plan) lines.push(words.plan + ' · ' + planName(plan, language))
    lines.push(plan?.active ? words.renewal + ' · ' + money(plan) : words.review)
  }
  return lines.join('\n')
}
const statusText = {
  en: ['Admission payment due', 'Waiting for admin verification', 'Latest payment unsuccessful', 'Payment confirmed', 'Expiry date', 'Days left', 'Membership expired', 'Please contact the club to check your dates'],
  si: ['ඇතුළත් වීමේ ගාස්තුව ගෙවිය යුතුයි', 'පරිපාලකගේ තහවුරු කිරීම බලාපොරොත්තුවෙන්', 'අවසන් ගෙවීම අසාර්ථකයි', 'ගෙවීම තහවුරුයි', 'සාමාජිකත්වය අවසන් වන දිනය', 'ඉතිරි දින', 'සාමාජිකත්වය අවසන් වූ දිනය', 'දිනය පරීක්ෂා කිරීමට සමාජය අමතන්න'],
  ta: ['சேர்க்கைக் கட்டணம் செலுத்த வேண்டும்', 'நிர்வாகியின் சரிபார்ப்புக்காகக் காத்திருக்கிறது', 'கடைசிக் கட்டணம் தோல்வியடைந்தது', 'கட்டணம் உறுதி செய்யப்பட்டது', 'உறுப்பினர் காலம் முடியும் தேதி', 'மீதமுள்ள நாட்கள்', 'உறுப்பினர் காலம் முடிந்த தேதி', 'தேதியைச் சரிபார்க்க கிளப்பைத் தொடர்பு கொள்ளவும்'],
  singlish: ['Admission fee eka gewanna ona', 'Admin verify karana thuru inna', 'Anthima payment eka asarthakai', 'Payment eka confirm kala', 'Membership eka iwara wena dawasaya', 'Ithuru dawas', 'Membership eka iwara una', 'Dina balanna club ekata katha karanna'],
}

export function memberReply(language, member, admission, payment, now = Date.now(), intent = 'membership', plan) {
  const words = statusText[language] || statusText.en
  const w = wordsFor(language)
  const name = member.user.name.trim().split(/\s+/)[0]
  const heading = admission === 'PAYMENT_REQUIRED' && intent !== 'payment' ? w.admission : w[intent]
  const lines = [w.hello + ' ' + name + '! 👋\n\n*' + heading + '*']
  if (admission === 'AWAITING_ADMIN' || admission === 'AWAITING_VERIFICATION' || payment === 'PENDING')
    lines.push('⏳ ' + words[1])
  else if (['FAILED', 'CANCELLED', 'CHARGEDBACK'].includes(payment)) lines.push('⚠️ ' + words[2])
  else if (admission !== 'APPROVED') lines.push(words[0])
  else if (payment === 'PAID') lines.push('✅ ' + words[3])
  if (admission === 'APPROVED' && intent === 'membership') {
    if (plan) lines.push(labels[language].plan + ' · ' + planName(plan, language))
    if (member.start) lines.push(labels[language].start + ' · ' + dateText(member.start))
  }
  if (admission === 'APPROVED' && member.expiry) {
    const days = Math.ceil((member.expiry - now) / day)
    lines.push(words[days > 0 ? 4 : 6] + ' · ' + dateText(member.expiry))
    if (days > 0) lines.push(words[5] + ' · ' + days)
  }
  if (lines.length === 1) lines.push(words[7])
  return lines.join('\n')
}
