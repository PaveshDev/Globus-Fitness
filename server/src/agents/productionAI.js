import { db } from '../config/database.js'
import { cfg, aiBlock } from './config.js'
import { ai } from './provider.js'

// Synthetic probe uses the same model checks, validation and free quotas as customer questions.
export async function verifyProductionAI(client = db, provider = ai, settings = cfg) {
  let result = settings === cfg ? aiBlock : 'disabled'
  if (settings.AI_ENABLED && settings.AI_PRIVACY_REVIEWED && settings.GROQ_FREE_PLAN_CONFIRMED) {
    const answer = await provider.converse('What time does the gym open?', [])
    result = answer?.intent === 'hours' && !answer.escalate ? 'verified' : 'unavailable'
  } else if (settings.AI_ENABLED) result = 'blocked'
  console.info('Groq production check', result)
  await client.agentEvent.create({ data: { agent: 1, action: 'groq.production.' + result } })
  return result
}
