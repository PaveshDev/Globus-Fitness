import { db } from '../config/database.js'
import { httpError, verifyPassword } from '../utils/index.js'
import { serializable } from './admissionService.js'

const editable = ['monthly', 'day-pass']
const valid = value => Number.isSafeInteger(value) && value > 0 && value * 100 <= 2147483647

export async function currentFees(client = db) {
  const rows = await client.plan.findMany({
    where: { id: { in: editable }, active: true, currency: 'LKR' },
    select: { id: true, amountMinor: true },
  })
  if (rows.length !== editable.length || rows.some(row => !valid(row.amountMinor / 100)))
    throw httpError(503, 'The current fees are unavailable.')
  return Object.fromEntries(rows.map(row => [row.id, row.amountMinor / 100]))
}

export function checkQuote(plan, amountMinor) {
  if (plan.id === 'monthly' && plan.amountMinor !== amountMinor)
    throw httpError(409, 'The monthly fee changed. Check the updated price before continuing. If you already paid, keep your receipt and contact the gym.', { feeChanged: true })
}

export async function changeFees(req) {
  const { fees, previous, adminPassword } = req.body || {}
  for (const pair of [fees, previous]) {
    if (!pair || Object.keys(pair).length !== editable.length || !editable.every(id => valid(pair[id])))
      throw httpError(400, 'Enter both fees in positive whole rupees.')
  }
  const admin = await db.user.findUnique({ where: { id: req.user.id }, select: { passwordHash: true } })
  if (!admin || typeof adminPassword !== 'string' || !adminPassword || adminPassword.length > 128 ||
      !await verifyPassword(adminPassword, admin.passwordHash))
    throw httpError(403, 'Administrator password is incorrect.')
  return serializable(async tx => {
    if (!await tx.user.count({ where: {
      id: req.user.id, role: 'ADMIN', passwordHash: admin.passwordHash,
      sessions: { some: { id: req.sessionId, expiresAt: { gt: new Date() } } },
    } })) throw httpError(403, 'Sign in again to change fees.')
    const current = await currentFees(tx)
    if (editable.some(id => current[id] !== previous[id]))
      throw httpError(409, 'Fees changed in another session. Reload the latest amounts and review your changes.')
    for (const id of editable) {
      if (current[id] === fees[id]) continue
      await tx.plan.update({ where: { id }, data: { amountMinor: fees[id] * 100 } })
      await tx.agentEvent.create({ data: {
        agent: 4, actor: req.user.id, action: 'fee.changed.' + id, subject: current[id] + ' -> ' + fees[id],
      } })
    }
    return fees
  })
}
