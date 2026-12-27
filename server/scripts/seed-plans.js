import { db } from '../src/config/database.js'

const plans = [
  { id: 'admission', title: 'Admission fee', amountMinor: 250000, months: 0 },
  { id: 'monthly', title: 'Monthly membership', amountMinor: 250000, months: 1 },
  { id: 'quarterly', title: '3-month membership', amountMinor: 700000, months: 3 },
  { id: 'half-year', title: '6-month membership', amountMinor: 1200000, months: 6 },
  { id: 'annual', title: 'Annual membership', amountMinor: 2500000, months: 12 },
]

try {
  for (const plan of plans) await db.plan.upsert({ where: { id: plan.id }, create: plan, update: {} })
  console.info('Missing gym plans created. Existing prices retained.')
} finally {
  await db.$disconnect()
}
