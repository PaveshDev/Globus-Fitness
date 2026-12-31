import { cfg, sandbox, baileys } from './config.js'
import { day, enqueue, scope, jobKey } from './supervisor.js'

export const cleanupEnabled = () => cfg.ENABLE_DESTRUCTIVE_CLEANUP && !cfg.CLEANUP_DRY_RUN
export const reminderTypes = ['admission24', 'admission46']

export function reminderWindow(createdAt, now) {
  const age = +now - +createdAt
  if (age < day || age >= 2 * day) return null
  return age >= 46 * day / 24 ? 'admission46' : 'admission24'
}

export function eligibleAdmission(now) {
  const window = { gt: new Date(+now - 2 * day), lte: new Date(+now - day) }
  return {
    sandbox, complimentarySince: null, registeredHere: true, phase: 'REGISTERED_UNPAID',
    proofAt: null, start: null, expiry: null, optedAt: { not: null }, stoppedAt: null,
    user: {
      OR: [{ role: 'MEMBER', createdAt: window }, { role: 'WALK_IN', staffMemberSince: window }],
      payments: { every: {
        sandbox, planId: 'admission', status: { in: ['FAILED', 'CANCELLED'] },
        receipt: null,
      } },
    },
  }
}

export function inactiveStaff(now) {
  const where = eligibleAdmission(now)
  return {
    ...where,
    user: {
      role: 'WALK_IN', staffMemberSince: { lte: new Date(+now - 2 * day) },
      payments: where.user.payments,
    },
  }
}

export async function incomingPending(client, userId) {
  return client.agentJob.findFirst({
    where: { userId, sandbox, kind: 'incoming', key: { startsWith: scope },
      state: { in: ['pending', 'running'] } },
    select: { key: true },
  })
}

export async function scheduleAdmissionReminders(client, now) {
  if (!baileys || !cfg.WHATSAPP_ENABLED) return
  const inactive = await client.agentMembership.findMany({
    where: inactiveStaff(now), select: { userId: true },
  })
  for (const { userId } of inactive) {
    const id = 'staff-inactive:' + userId
    if (!await client.agentJob.findUnique({ where: { key: jobKey('send', id) } }) && !await incomingPending(client, userId))
      await enqueue(client, 2, 'send', id, userId, { type: 'staff-inactive' })
  }
  const members = await client.agentMembership.findMany({
    where: eligibleAdmission(now),
    select: { userId: true, user: { select: { createdAt: true, staffMemberSince: true } } },
  })
  if (!members.length) return
  const existing = await client.agentJob.findMany({
    where: { key: { in: members.map(({userId, user}) =>
      jobKey('send', reminderWindow(user.staffMemberSince ?? user.createdAt, now) + ':' + userId)) } },
    select: { userId: true },
  })
  const scheduled = new Set(existing.map(row => row.userId))
  for (const { userId, user } of members) {
    if (scheduled.has(userId)) continue
    const type = reminderWindow(user.staffMemberSince ?? user.createdAt, now)
    if (!type || await incomingPending(client, userId)) continue
    await enqueue(client, 2, 'send', type + ':' + userId, userId, { type })
  }
}
