import { available, ai } from '../src/agents/provider.js'
import { cfg, models } from '../src/agents/config.js'
import { db } from '../src/config/database.js'
import { setTimeout as wait } from 'node:timers/promises'

try {
  if (!process.env.GROQ_API_KEY) throw Error('Missing key')
  const access = await available()
  for (const [role, ok] of Object.entries(access)) console.log(models[role], ok ? 'available' : 'unavailable')
  if (!Object.values(access).every(Boolean)) process.exitCode = 1
  else if (process.argv.includes('--languages')) {
    if (!cfg.AI_ENABLED || !cfg.GROQ_FREE_PLAN_CONFIRMED) throw Error('Disabled')
    const cases = [
      ['en', 'When do you open?', 'hours'],
      ['si', 'විවෘත වේලාව කීයද?', 'hours'],
      ['ta', 'சேர்க்கைக் கட்டணம் எவ்வளவு?', 'admission'],
      ['singlish', 'Gym fee eka kiyada?', 'admission'],
    ]
    for (const [language, text, intent] of cases) {
      const answer = await ai.converse(text, [])
      const passed = answer?.language === language && answer.intent === intent && !answer.escalate
      console.log(language, passed ? 'pass' : 'needs review')
      if (!passed) process.exitCode = 1
      if (language !== 'singlish') await wait(61000)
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
