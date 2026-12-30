import { sessions, sessionTimes, openingDays, closedDay } from '../../../client/src/data/clubInfo.js'
import { wordsFor } from './chatCopy.js'

const labels = {
  en: [openingDays, closedDay, 'Open now', 'Closed now'],
  si: ['සඳුදා සිට සෙනසුරාදා දක්වා', 'ඉරිදා වසා ඇත', 'දැන් විවෘතයි', 'දැන් වසා ඇත'],
  ta: ['திங்கள் முதல் சனி வரை', 'ஞாயிற்றுக்கிழமை விடுமுறை', 'இப்போது திறந்திருக்கிறது', 'இப்போது மூடியிருக்கிறது'],
  singlish: ['Sanduda idan Senasurada wenakan', 'Irida wahala', 'Dan arala', 'Dan wahala'],
}

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit',
})
const weekdays = [
  /\bsundays?\b|\birida\b|ஞாயிற|சண்டே|ඉරිදා/i,
  /\bmondays?\b|\bsanduda\b|திங்கள்|மண்டே|සඳුදා/i,
  /\btuesdays?\b|செவ்வாய்|අඟහරුවාදා/i,
  /\bwednesdays?\b|புதன்|බදාදා/i,
  /\bthursdays?\b|வியாழன்|බ්‍රහස්පතින්දා/i,
  /\bfridays?\b|வெள்ளி|සිකුරාදා/i,
  /\bsaturdays?\b|\bsenasurada\b|சனி|සෙනසුරාදා/i,
]

// Arithmetic uses the Colombo calendar day. Keep the original date even
// when the job is delivered after midnight or across a year boundary.
export function visitDate(text, now = new Date()) {
  const date = new Date(calendar.format(now) + 'T00:00:00Z')
  const days = weekdays.flatMap((pattern, i) => pattern.test(text) ? [i] : [])
  let offset
  if (/\bday after tomorrow\b|நாளை மறுநாள்|අනිද්දා/i.test(text)) offset = 2
  else if (/\b(?:tomorr?ow|tmrw|naala?i?k+u|na+la[iy]?k+[iu]|na+le|heta)\b|நாளை|நாளக|நாளக்க|நாலைக்க|හෙට/i.test(text)) offset = 1
  else if (/\b(?:today|tonight|in+ik+[ui]|indru|ada)\b|இன்று|இன்னைக்கு|இண்டைக்கு|අද/i.test(text)) offset = 0
  else if (days.length === 1) {
    offset = (days[0] - date.getUTCDay() + 7) % 7
    if (!offset && /\bnext\b|அடுத்த|ලබන/i.test(text)) offset = 7
  } else return null
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

const daily = {
  en: ['en-GB', 'Open', 'Closed', 'Next opening'],
  ta: ['ta-LK', 'திறந்திருக்கும்', 'விடுமுறை', 'அடுத்து திறக்கும் நாள்'],
  si: ['si-LK', 'විවෘතයි', 'වසා ඇත', 'නැවත විවෘත වන්නේ'],
  singlish: ['en-GB', 'Arala', 'Wahala', 'Aaye arinne'],
}

export function hoursReply(language = 'en', showStatus = false, now = new Date(), requested = null) {
  const [days, sunday, open, closed] = labels[language] || labels.en
  const lines = ['🕒 *' + wordsFor(language).hours + '*']
  const status = () => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Colombo', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now)
    const weekday = parts.find(p => p.type === 'weekday').value
    const hour = Number(parts.find(p => p.type === 'hour').value)
    return weekday !== 'Sun' && sessions.some(([start, end]) => hour >= start && hour < end) ? open : closed
  }
  if (requested) {
    const date = new Date(requested + 'T00:00:00Z')
    const [locale, yes, no, next] = daily[language] || daily.en
    const format = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' })
    const closedDay = date.getUTCDay() === 0
    lines.push('*' + format.format(date) + ' · ' + (closedDay ? no : yes) + '*')
    if (closedDay) {
      date.setUTCDate(date.getUTCDate() + 1)
      lines.push('', next + ' · ' + format.format(date))
    }
    lines.push(...sessionTimes.map(time => '• ' + time))
    if (showStatus && requested === calendar.format(now) && !closedDay)
      lines.push(status())
    return lines.join('\n')
  }
  if (showStatus) lines.push(status())
  return [...lines, '', '*' + days + '*', ...sessionTimes.map(time => '• ' + time), '', '*' + sunday + '*'].join('\n')
}
