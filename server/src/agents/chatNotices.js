import { cleanupEnabled } from './admissionReminders.js'
import { wordsFor, bankBlock, planName } from './chatCopy.js'

const deadlines = {
  en: {
    first: 'Admission payment reminder', final: 'Final admission reminder',
    due: 'Hi {memberName}! Your one-time admission fee of {amount} is still pending.\n\n*Payment deadline*\n{due}',
    send: 'If you’ve paid, send a photo or PDF of your receipt in this WhatsApp chat or upload it to your member dashboard. Please don’t pay twice.',
    warning: 'Unpaid registrations without a receipt are removed after the deadline.',
    select: 'Reply “plans” and select a renewal plan before sending your receipt, or renew through your dashboard.',
  },
  ta: {
    first: 'சேர்க்கைக் கட்டண நினைவூட்டல்', final: 'சேர்க்கைக் கட்டணத்திற்கான இறுதி நினைவூட்டல்',
    due: 'வணக்கம் {memberName}! ஒருமுறை செலுத்த வேண்டிய சேர்க்கைக் கட்டணம் {amount}. கடைசி நேரம் · {due}',
    send: 'ரசீதைப் புகைப்படமாக அல்லது PDF கோப்பாக இந்த WhatsApp உரையாடலில் அனுப்புங்கள் அல்லது உறுப்பினர் பக்கத்தில் பதிவேற்றுங்கள்.',
    warning: 'காலக்கெடு முடிந்ததும் கட்டணமும் ரசீதும் இல்லாத பதிவுகள் நீக்கப்படும்.',
    select: 'ரசீதை அனுப்பும் முன் “திட்டங்கள்” எனப் பதிலளித்து ஒரு திட்டத்தைத் தேர்ந்தெடுக்கவும் அல்லது உறுப்பினர் பக்கத்தில் புதுப்பிக்கவும்.',
  },
  si: {
    first: 'ඇතුළත් වීමේ ගාස්තුව ගැන මතක් කිරීමක්', final: 'ඇතුළත් වීමේ ගාස්තුව ගැන අවසන් මතක් කිරීම',
    due: 'ආයුබෝවන් {memberName}! එක් වරක් ගෙවන ඇතුළත් වීමේ ගාස්තුව {amount}. අවසන් වේලාව · {due}',
    send: 'රිසිට්පත ඡායාරූපයක් හෝ PDF ගොනුවක් ලෙස මෙම WhatsApp සංවාදයට එවන්න හෝ සාමාජික පිටුවට උඩුගත කරන්න.',
    warning: 'කාලය අවසන් වූ පසු ගෙවීමක් හෝ රිසිට්පතක් නැති ලියාපදිංචි කිරීම් ඉවත් කෙරේ.',
    select: 'රිසිට්පත එවීමට පෙර “සැලසුම්” යනුවෙන් එවා සැලසුමක් තෝරන්න හෝ සාමාජික පිටුවෙන් අලුත් කරන්න.',
  },
  singlish: {
    first: 'Admission payment eka mathak karanna', final: 'Admission payment eke anthima mathak kirima',
    due: 'Ayubowan {memberName}! Admission fee eka {amount}. Gewanna ona anthima welaawa · {due}',
    send: 'Receipt eka photo ekak hari PDF ekak hari widihata me WhatsApp chat ekata ewanna, nathnam dashboard ekata upload karanna.',
    warning: 'Deadline eka pahu unama payment ekak hari receipt ekak hari nathi registrations ain karanawa.',
    select: 'Receipt eka ewanna kalin “plans” kiyala reply karala plan ekak thoranna. Dashboard ekenuth renew karanna puluwan.',
  },
}

const notices = {
  en: {
    ack: '🧾 *Receipt received*\n\nOur team will check your payment and message you here. Please wait for confirmation before paying again.',
    rejected: '⚠️ *Payment needs attention*\n\nWe couldn’t verify your payment. Please contact the gym before sending another receipt or payment.',
    selection: '📋 *Your selected plan*',
    activation: '✅ *Membership renewed*\n\nYour new membership period',
    renewal: '🔔 *Renewal reminder*\n\nYour membership expires on {expiryDate}. You’ve already paid admission.',
    coverage: 'Next membership period',
    expired: '📅 *Membership expired*\n\nYour membership ended on {expiryDate}. Reply “plans” to see renewal options.',
    overdue: '⏳ *Payment overdue*\n\nPlease contact the gym about your selected plan before making another payment.',
    stop: 'Reply STOP to unsubscribe.',
  },
  si: {
    ack: '🧾 *රිසිට්පත ලැබුණා*\n\nඅපේ කණ්ඩායම ගෙවීම පරීක්ෂා කර මෙහි දන්වන්නම්. තහවුරු කරන තුරු නැවත ගෙවන්න එපා.',
    rejected: '⚠️ *ගෙවීම තහවුරු කළ නොහැකි වුණා*\n\nනැවත රිසිට්පතක් හෝ මුදල් එවීමට පෙර අපේ කණ්ඩායම අමතන්න.',
    selection: '📋 *ඔබ තෝරාගත් සැලසුම*',
    activation: '✅ *සාමාජිකත්වය අලුත් කළා*\n\nනව සාමාජික කාලය',
    renewal: '🔔 *සාමාජිකත්වය අලුත් කිරීමට මතක් කිරීමක්*\n\nඔබේ සාමාජිකත්වය {expiryDate} දින අවසන් වෙනවා. ඇතුළත් වීමේ ගාස්තුව දැනටමත් ගෙවා තිබෙනවා.',
    coverage: 'ඊළඟ සාමාජික කාලය',
    expired: '📅 *සාමාජිකත්වය අවසන්*\n\nඔබේ සාමාජිකත්වය {expiryDate} දින අවසන් වුණා. අලුත් කිරීමට “සැලසුම්” යනුවෙන් එවන්න.',
    overdue: '⏳ *ගෙවීමේ දිනය පසු වී ඇත*\n\nනැවත ගෙවීමට පෙර ඔබේ සැලසුම ගැන අපේ කණ්ඩායම අමතන්න.',
    approval: '✅ *ගෙවීම තහවුරු කළා*\n\n{fullName}, දැන් ඔබ නිල වශයෙන් Globus Fitness Club හි සෙබළෙක්! 💪\n\nගෙවූ මුදල · {amount}\nආරම්භය · {startDate}\nඅවසන් දිනය · {expiryDate}\n\nලියාපදිංචි වූ දින සිට දින 30ක් සඳහා සාමාජිකත්වය සක්‍රියයි. ඇතුළත් වීමේ ගාස්තුව අය කරන්නේ එක් වරක් පමණයි. අවසන් වීමට දින 3කට පෙර අපි මතක් කරන්නම්.',
    stop: 'පණිවිඩ නතර කිරීමට STOP එවන්න.',
  },
  ta: {
    ack: '🧾 *ரசீது கிடைத்தது*\n\nஎங்கள் குழு கட்டணத்தைச் சரிபார்த்து இங்கே தெரிவிக்கும். உறுதிப்படுத்தும் வரை மீண்டும் பணம் செலுத்த வேண்டாம்.',
    rejected: '⚠️ *கட்டணத்தை உறுதிப்படுத்த முடியவில்லை*\n\nமீண்டும் ரசீது அனுப்புவதற்கு அல்லது பணம் செலுத்துவதற்கு முன் எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்.',
    selection: '📋 *நீங்கள் தேர்ந்தெடுத்த திட்டம்*',
    activation: '✅ *உறுப்பினர் காலம் புதுப்பிக்கப்பட்டது*\n\nபுதிய உறுப்பினர் காலம்',
    renewal: '🔔 *புதுப்பிப்பு நினைவூட்டல்*\n\nஉங்கள் உறுப்பினர் காலம் {expiryDate} அன்று முடிகிறது. சேர்க்கைக் கட்டணத்தை ஏற்கெனவே செலுத்திவிட்டீர்கள்.',
    coverage: 'அடுத்த உறுப்பினர் காலம்',
    expired: '📅 *உறுப்பினர் காலம் முடிந்தது*\n\nஉங்கள் உறுப்பினர் காலம் {expiryDate} அன்று முடிந்தது. புதுப்பிக்க “திட்டங்கள்” எனப் பதிலளியுங்கள்.',
    overdue: '⏳ *கட்டணத் தேதி கடந்துவிட்டது*\n\nமீண்டும் பணம் செலுத்தும் முன் உங்கள் திட்டம் குறித்து எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்.',
    approval: '✅ *கட்டணம் உறுதி செய்யப்பட்டது*\n\n{fullName}, இனி நீங்கள் அதிகாரப்பூர்வமாக Globus Fitness Club அணியின் வீரர்! 💪\n\nசெலுத்திய தொகை · {amount}\nதொடக்கம் · {startDate}\nமுடிவு · {expiryDate}\n\nபதிவு செய்த நாளிலிருந்து 30 நாட்களுக்கு உங்கள் உறுப்பினர் திட்டம் செயல்படும். சேர்க்கைக் கட்டணம் ஒருமுறை மட்டுமே. காலம் முடிவதற்கு 3 நாட்களுக்கு முன் நினைவூட்டுவோம்.',
    stop: 'செய்திகளை நிறுத்த STOP எனப் பதிலளியுங்கள்.',
  },
  singlish: {
    ack: '🧾 *Receipt eka labuna*\n\nApe team eka payment eka check karala methanama dannannam. Confirm karana kan aye gewanna epa.',
    rejected: '⚠️ *Payment eka confirm karanna bari una*\n\nAye receipt ekak ewanna hari gewanna hari kalin gym team ekata katha karanna.',
    selection: '📋 *Oya thorapu plan eka*',
    activation: '✅ *Membership eka renew kala*\n\nAluth membership kaalaya',
    renewal: '🔔 *Renew karanna mathak kirimak*\n\nOyage membership eka {expiryDate} iwara wenawa. Admission fee eka aye gewanna ona naha.',
    coverage: 'Ilanga membership kaalaya',
    expired: '📅 *Membership eka iwara wela*\n\nOyage membership eka {expiryDate} iwara una. Renew karanna “plans” kiyala reply karanna.',
    overdue: '⏳ *Gewanna thibuna dawasa pahu wela*\n\nAye gewanna kalin oyage plan eka gana gym team ekata katha karanna.',
    approval: '✅ *Payment eka confirm kala*\n\n{fullName}, dan oya officially Globus Fitness Club eke soldier kenek! 💪\n\nGewapu mudala · {amount}\nPatang ganna dawasa · {startDate}\nIwara wena dawasa · {expiryDate}\n\nRegister una dawase idan dawas 30k membership eka active. Admission fee eka gewanna ona eka parayi. Iwara wenna dawas 3kata kalin api mathak karannam.',
    stop: 'Messages nawathwanna STOP kiyala reply karanna.',
  },
}

export function chatNotice(type, language, payload, body) {
  const n = notices[language] || notices.en
  const copy = deadlines[language] || deadlines.en
  if (type === 'admission24' || type === 'admission46') {
    const final = type === 'admission46'
    return [(final ? '⏳ *' + copy.final : '🔔 *' + copy.first) + '*', copy.due,
      bankBlock(language), copy.send, '{dashboard}', final && cleanupEnabled() && copy.warning, n.stop]
      .filter(Boolean).join('\n\n')
  }
  if (!n[type]) return null
  const sections = [n[type]]
  if (type === 'selection' || type === 'renewal') {
    if (!payload.plan) return null // Compatibility with previously queued messages.
    const plan = payload.plan
    sections.push(planName(plan, language) + ' · LKR ' + (plan.amountMinor / 100).toLocaleString('en-US'))
    if (type === 'renewal') sections.push(n.coverage + '\n' + payload.coverage)
    if (type === 'renewal' && !payload.selected) sections.push(copy.select)
    else sections.push(bankBlock(language), wordsFor(language).receipt)
  }
  if (type === 'activation') sections.push(body)
  if (type === 'approval' || type === 'renewal') sections.push('{dashboard}', n.stop)
  return sections.join('\n\n')
}
