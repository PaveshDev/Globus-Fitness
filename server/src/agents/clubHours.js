import { sessions, sessionTimes, openingDays, closedDay } from '../../../client/src/data/clubInfo.js'
import { wordsFor } from './chatCopy.js'

const labels = {
  en: [openingDays, closedDay, 'Open now', 'Closed now'],
  si: ['සඳුදා සිට සෙනසුරාදා දක්වා', 'ඉරිදා වසා ඇත', 'දැන් විවෘතයි', 'දැන් වසා ඇත'],
  ta: ['திங்கள் முதல் சனி வரை', 'ஞாயிற்றுக்கிழமை விடுமுறை', 'இப்போது திறந்திருக்கிறது', 'இப்போது மூடியிருக்கிறது'],
  singlish: ['Sanduda idan Senasurada wenakan', 'Irida wahala', 'Dan arala', 'Dan wahala'],
}

export function hoursReply(language = 'en', showStatus = false, now = new Date()) {
  const [days, sunday, open, closed] = labels[language] || labels.en
  const lines = ['🕒 *' + wordsFor(language).hours + '*']
  if (showStatus) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Colombo', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now)
    const weekday = parts.find(p => p.type === 'weekday').value
    const hour = Number(parts.find(p => p.type === 'hour').value)
    const active = weekday !== 'Sun' && sessions.some(([start, end]) => hour >= start && hour < end)
    lines.push(active ? open : closed)
  }
  return [...lines, '', '*' + days + '*', ...sessionTimes.map(time => '• ' + time), '', '*' + sunday + '*'].join('\n')
}
