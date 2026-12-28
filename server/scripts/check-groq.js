import { createCanvas } from '@napi-rs/canvas'
import { readReceipt, validateExtraction, validateFile } from '../src/agents/receipts.js'
import { available, ai } from '../src/agents/provider.js'
import { cfg, models } from '../src/agents/config.js'
import { db } from '../src/config/database.js'
import { setTimeout as wait } from 'node:timers/promises'

try {
  if (!process.env.GROQ_API_KEY) throw Error('Missing key')
  const access = await available()
  for (const [role, ok] of Object.entries(access)) console.log(models[role], ok ? 'available' : 'unavailable')
  if (!Object.values(access).every(Boolean)) process.exitCode = 1
  if (process.argv.includes('--receipt') || process.argv.includes('--languages')) {
    if (!cfg.AI_ENABLED || !cfg.GROQ_FREE_PLAN_CONFIRMED) throw Error('Disabled')
    if (!Object.values(access).every(Boolean)) throw Error('Missing model')
  }
  if (process.argv.includes('--receipt')) {
    // Fixed fictional input only. No path, database receipt or user upload is accepted.
    const canvas = createCanvas(900, 650)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    ctx.font = '30px Arial'
    const lines = [
      'SYNTHETIC TEST ONLY', 'Bank: Sample Bank', 'Sender: Sample Sender',
      'Amount: LKR 2,500.00', 'Reference: DEMO8402', 'Date: 2026-01-02',
      'Remarks: December training', 'Time: 10:15', 'Status: Successful',
    ]
    lines.forEach((line, i) => ctx.fillText(line, 40, 65 + 70 * i))
    const file = validateFile(canvas.toBuffer('image/png'), 'image/png')
    const parsed = await readReceipt(file)
    const passed = parsed && parsed.remarks === 'December training' && parsed.reference === 'DEMO8402' && parsed.amount === 2500 &&
      parsed.currency === 'LKR' && parsed.bank === 'Sample Bank' && parsed.date === '2026-01-02' &&
      parsed.sender === 'Sample Sender' && /^10:15/.test(parsed.time) && /^successful$/i.test(parsed.status)
    console.log('Synthetic receipt fields:', passed ? 'pass' : 'needs review',
      '| review flags:', validateExtraction(parsed, 250000).length)
    if (!passed) process.exitCode = 1
  }
  if (process.argv.includes('--languages')) {
    const cases = [
      ['en', 'When do you open?', 'hours'],
      ['si', 'විවෘත වේලාව කීයද?', 'hours'],
      ['ta', 'சேர்க்கைக் கட்டணம் எவ்வளவு?', 'admission'],
      ['singlish', 'Gym fee eka kiyada?', 'admission'],
    ]
    for (const [language, text, intent] of cases) {
      const answer = await ai.converse(text, [])
      const passed = answer?.language === language && answer.intent === intent && !answer.escalate
      console.log(language, passed ? 'pass' : 'needs review', answer?.language, answer?.intent, answer?.escalate)
      if (!passed) process.exitCode = 1
      if (language === 'si') await wait(61000)
    }
  }
} catch (e) {
  console.error(
    'Groq check blocked. Verify backend key, model access and free-only configuration.',
    e.status || '',
  )
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
