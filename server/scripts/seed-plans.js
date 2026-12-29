import { db } from '../src/config/database.js'

const plans = [
  { id: 'admission', title: 'Admission fee', amountMinor: 250000, months: 0 },
  { id: 'monthly', title: 'Monthly membership', amountMinor: 250000, months: 1 },
  { id: 'day-pass', title: 'Day pass', amountMinor: 15000, months: 0 },
]

try {
  for (const plan of plans) await db.plan.upsert({ where: { id: plan.id }, create: plan, update: {} })
  console.info('Missing gym plans created. Existing prices retained.')
} finally {
  await db.$disconnect()
}
