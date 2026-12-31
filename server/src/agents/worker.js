import { scheduleAdmissionReminders, cleanupEnabled } from './admissionReminders.js'
import { connection } from './providers/baileysConnection.js'
import { recoveryAgent } from './accountRecovery.js'
import { voiceLifetime } from './voice.js'
import { sendText } from './providers/baileysProvider.js'
import { Blocked } from './providers/dialog360Provider.js'
import { db } from '../config/database.js'
import { serializable } from '../services/admissionService.js'
import { account, audit, dateText, day, enqueue, notify, period, guard, scope, voiceAgent } from './supervisor.js'
import { cfg, sandbox, baileys } from './config.js'
import { dispatch, incoming } from './concierge.js'
import { onboard, inviteMember, checkGroupAccess } from './groupOnboarding.js'
import { extract } from './receipts.js'
import { expireReceiptFiles, receiptDay } from './receiptRetention.js'

export const localDay = (date) => Math.floor((+date + 19800000) / day)
export function dueForRenewal(expiry, now) {
  return expiry > now && +now >= (localDay(expiry) - 3) * day + 9000000
}
export async function sweep(agent, now = new Date()) {
  const before = (n) => new Date(+now - n * day)
  // Accounts with submitted receipts are excluded from unpaid registration cleanup.
  const unpaidAttempt = {
    sandbox, planId: 'admission', status: { in: ['FAILED', 'CANCELLED'] }, receipt: null,
  }
  const where =
    agent === 2
      ? {
          registeredHere: true,
          phase: 'REGISTERED_UNPAID',
          proofAt: null,
          start: null,
          expiry: null,
          user: { role: 'MEMBER', createdAt: { lte: before(2) }, payments: { every: unpaidAttempt } },
        }
      : agent === 6
        ? { phase: 'PLAN_SELECTED_PENDING_PAYMENT', proofAt: null, selectedAt: { lt: before(7) } }
        : { expiry: { gt: baileys ? before(1) : now, lte: before(-4) } }
  const candidates = await db.agentMembership.findMany({
    where: { sandbox, complimentarySince: null, ...where },
    select: { userId: true },
  })
  for (const { userId } of candidates)
    await serializable(async (tx) => {
      await guard(tx, agent)
      const p = await tx.agentMembership.findFirst({
        where: { userId, sandbox, complimentarySince: null, ...where },
      })
      if (!p) return
      if (agent === 2) {
        if (await tx.agentMembership.count({ where: { userId, sandbox: !sandbox } })) return
        if (await tx.agentJob.count({ where: { userId, kind: 'incoming', state: { not: 'done' } } })) return
        if (!cfg.ENABLE_DESTRUCTIVE_CLEANUP || cfg.CLEANUP_DRY_RUN) return audit(tx, 2, 'cleanup.dry-run')
        const jobs = await tx.agentJob.findMany({ where: { userId }, select: { key: true } })
        const attempts = await tx.payment.findMany({ where: { userId, ...unpaidAttempt }, select: { id: true } })
        const ids = attempts.map(row => row.id)
        if (ids.length) {
          await tx.payment.deleteMany({ where: { userId, id: { in: ids }, ...unpaidAttempt } })
        }
        // Session and AgentMembership cascade on User deletion. Never queue the deleted phone.
        await tx.agentJob.deleteMany({ where: { userId } })
        await tx.agentEvent.deleteMany({ where: { subject: { in: [userId, ...ids, ...jobs.map(job => job.key)] } } })
        // Fail the entire cleanup transaction if the account is no longer a member.
        await tx.user.delete({ where: { id: userId, role: 'MEMBER' } })
        await audit(tx, 2, 'registration.expired')
      } else if (agent === 6) {
        if (
          await tx.payment.count({
            where: { userId, sandbox, planId: p.selected, status: 'PAID', createdAt: { gte: p.selectedAt } },
          })
        )
          return
        await tx.agentMembership.update({ where: account(userId), data: { phase: 'PLAN_PAYMENT_OVERDUE' } })
        await enqueue(tx, 6, 'human', userId + ':' + p.selectedAt.toISOString(), userId, {
          reason: 'Priority · manager follow-up required',
        })
        await notify(tx, userId, 'overdue', userId + ':' + p.selectedAt.toISOString())
        await audit(tx, 6, 'plan.overdue', userId)
      } else if (baileys && p.expiry <= now) {
        if (p.optedAt && !p.stoppedAt && !p.proofAt && p.phase !== 'SUSPICIOUS_REVIEW')
          await enqueue(tx, 1, 'send', 'expired:' + userId + ':' + p.expiry.toISOString(), userId, {
            type: 'expired',
            expiry: p.expiry.toISOString(),
          })
      } else if (
        dueForRenewal(p.expiry, now) &&
        p.phase !== 'SUSPICIOUS_REVIEW' &&
        !(p.selected && p.proofAt)
      ) {
        if (!p.optedAt || p.stoppedAt) return
        const plan = await tx.plan.findFirst({
          where: { id: p.selected || p.currentPlan, active: true, currency: 'LKR' },
        })
        if (!plan || (process.env.NODE_ENV === 'production' && !cfg.BILLING_CONFIRMED && plan.months > 1))
          return
        const { start, expiry } = period(now, p.expiry, plan.months)
        await enqueue(tx, 1, 'send', 'renewal:' + userId + ':' + p.expiry.toISOString(), userId, {
          type: 'renewal',
          plan: { id: plan.id, title: plan.title, amountMinor: plan.amountMinor },
          coverage: dateText(start) + ' – ' + dateText(expiry),
          expiry: p.expiry.toISOString(),
        })
      }
    })
}
export async function schedule(now = new Date()) {
  await db.agentControl.upsert({
    where: { agent: 0 },
    create: { agent: 0, heartbeat: now },
    update: { heartbeat: now },
  })
  await enqueue(db, 3, 'receipt-retention', 'current-month:' + receiptDay(now), null)
  // Check the deadline on each worker heartbeat without accumulating minute jobs.
  const cleanup = cleanupEnabled()
  const admissionPaused = await db.agentControl.count({ where: { paused: true, agent: { in: [0, 2] } } })
  if (!admissionPaused) await scheduleAdmissionReminders(db, now)
    .catch(() => console.warn('Admission reminders unavailable. Retrying next minute.'))
  for (const agent of cleanup ? [6, 5] : [2, 6, 5]) {
    // Align hourly renewal checks with the top of the hour in Sri Lanka.
    const slot = agent === 5
      ? Math.floor((+now + (baileys ? 19800000 : -9000000)) / (baileys ? 3600000 : day))
      : Math.floor(+now / 3600000)
    await enqueue(db, agent, 'sweep', (baileys ? scope : '') + agent + ':' + slot, null)
  }
  if (cleanup && !admissionPaused)
    await sweep(2, now).catch(() => console.error('Unpaid registration cleanup failed. Retrying next minute.'))
  const old = new Date(+now - cfg.AI_RETENTION_DAYS * day)
  await db.agentJob.updateMany({
    where: { sandbox, agent: voiceAgent, kind: 'incoming', state: { in: ['pending', 'running'] },
      created: { lt: new Date(+now - voiceLifetime) } },
    data: { state: 'expired', payload: {} },
  })
  // Keep a pending staff invitation until setup or replacement so an admin can reissue it.
  await db.accountChallenge.deleteMany({ where: { purpose: { notIn: ['staff-invite', 'staff-setup'] }, expiresAt: { lte: now } } })
  await db.agentJob.updateMany({
    where: {
      sandbox,
      kind: { in: ['incoming', 'group', 'send'] },
      state: { in: ['pending', 'failed', 'uncertain'] },
      created: { lt: old },
    },
    data: { state: 'expired', payload: {} },
  })
  await db.agentJob.deleteMany({ where: { sandbox, kind: 'context', created: { lt: old } } })
  await db.agentJob.updateMany({
    where: {
      sandbox,
      kind: { in: ['incoming', 'group', 'send', 'human'] },
      created: { lt: old },
      state: { notIn: ['running', 'pending'] },
      userId: { not: null },
    },
    data: { payload: {}, userId: null },
  })
  await db.agentJob.updateMany({
    where: { sandbox, kind: 'send', created: { lt: old }, userId: null },
    data: { payload: {}, state: 'expired' },
  })
}
async function run(job) {
  switch (job.kind) {
    case 'receipt-retention':
      await expireReceiptFiles()
      break
    case 'sweep':
      return sweep(job.agent)
    case 'incoming':
      await incoming(job)
      break
    case 'extract':
      return extract(job.payload.id)
    case 'group':
      return onboard(job)
    case 'send':
      if (job.agent === recoveryAgent) return baileys ? sendText(connection, null, job.key) : null
      return job.payload.type === 'group-invite' ? inviteMember(job) : dispatch(job)
    case 'status': {
      const { remote, status } = job.payload
      const previous = {
        read: ['accepted', 'sent', 'delivered'],
        delivered: ['accepted', 'sent'],
        sent: ['accepted'],
        failed: ['accepted', 'sent'],
      }
      const sent = await db.agentJob.findFirst({ where: { remote, key: { startsWith: scope } } })
      if (!sent && job.attempts < 2) throw Error('Waiting for outbound ID')
      await db.agentJob.updateMany({
        where: { sandbox, remote, key: { startsWith: scope }, delivery: { in: previous[status] } },
        data: { delivery: status },
      })
      break
    }
    case 'account':
      await audit(db, 0, 'meta.account-update')
      break
  }
}
export async function processOne() {
  const paused = (await db.agentControl.findMany({ where: { paused: true } })).map((a) => a.agent)
  if (paused.includes(0)) return false
  const now = new Date()
  const excluded = ['context', 'human', 'setting']
  if (baileys && (!connection.connected() || paused.includes(1))) excluded.push('send')
  if (paused.includes(1)) paused.push(voiceAgent)
  if (!baileys || !connection.connected()) excluded.push('group')
  if (paused.includes(3) || paused.includes(4)) excluded.push('incoming')
  const ready = {
    sandbox,
    agent: { notIn: paused },
    OR: [{ kind: { notIn: ['incoming', 'send', 'status', 'group'] } }, { key: { startsWith: scope } }],
    kind: { notIn: excluded },
    state: { in: ['pending', 'running'] },
    due: { lte: now },
  }
  // Deliver short-lived verification codes before routine reminders.
  const job = (!paused.includes(recoveryAgent) && !excluded.includes('send') &&
    await db.agentJob.findFirst({ where: { ...ready, agent: recoveryAgent, kind: 'send' }, orderBy: { created: 'asc' } })) ||
    await db.agentJob.findFirst({ where: ready, orderBy: { created: 'asc' } })
  if (!job) return false
  const where = { key: job.key, attempts: job.attempts, state: job.state }
  // A lost outbound acknowledgement may mean the provider already sent it. Never replay automatically.
  if (job.state === 'running' && job.kind === 'send') {
    await db.agentJob.updateMany({ where, data: { state: 'uncertain' } })
    return true
  }
  if (baileys && ['send', 'group'].includes(job.kind)) {
    if (+job.created < +now - cfg.AI_RETENTION_DAYS * day) {
      await db.agentJob.updateMany({ where, data: { state: 'suppressed', delivery: 'expired' } })
      return true
    }
  }
  const claimed = await db.agentJob.updateMany({
    where,
    data: { attempts: { increment: 1 }, state: 'running', due: new Date(+now + 180000),
      // Only the winning worker retains the download capability. Never replay audio.
      ...(job.agent === voiceAgent && { payload: {} }) },
  })
  if (!claimed.count) return true
  const lease = { key: job.key, attempts: job.attempts + 1, state: 'running' }
  try {
    const remote = await run(job)
    const sent = job.kind === 'send'
    const group = job.kind === 'group'
    const state = (sent && !remote) || (group && remote === 'suppressed') ? 'suppressed' : 'done'
    const scheduleWorkout = baileys && sent && remote && job.payload.type === 'approval'
    const complete = async tx => {
      const saved = await tx.agentJob.updateMany({
        where: lease,
        data: {
          state,
          ...(group ? { delivery: remote } : {}),
          ...(sent ? { remote, delivery: remote ? 'accepted' : 'stale-or-ineligible' } : {}),
          ...(job.kind === 'incoming' || job.payload.intent === 'fitness' ? { payload: {} } : {}),
        },
      })
      if (saved.count && scheduleWorkout) {
        const followUp = await enqueue(tx, 1, 'send', 'workout:' + job.userId, job.userId, {
          type: 'workout', paymentId: job.key.split(':').at(-1),
        })
        await tx.agentJob.updateMany({
          where: { key: followUp.key, state: 'pending', attempts: 0 },
          data: { due: new Date(Date.now() + 10000) },
        })
      }
    }
    if (scheduleWorkout) await db.$transaction(complete)
    else await complete(db)
    await audit(db, job.agent, sent && remote ? scope + 'accepted' : job.kind + '.' + state)
    if (job.kind === 'incoming') await audit(db, 0, 'incoming.dispatched')
  } catch (error) {
    if (job.kind === 'send' && error instanceof Blocked) {
      const defer =
        error.message === 'disconnected' || error.message === 'incoming-pending' ||
        (error.message === 'rate-limited' && (baileys || job.attempts < 3))
      const failed = ['invalid-key', 'recipient-denied', 'rejected'].includes(error.message)
      await db.agentJob.updateMany({
        where: lease,
        data: {
          state: defer ? 'pending' : failed ? 'failed' : 'suppressed',
          delivery: error.message,
          due: new Date(
            Date.now() +
              (error.message === 'disconnected'
                ? Math.min(60000, 1000 * 2 ** Math.min(job.attempts, 6))
                : 65000),
          ),
        },
      })
      await audit(db, job.agent, 'send.' + error.message)
      return true
    }
    const state = job.kind === 'send' ? 'uncertain' : job.attempts >= 3 ? 'failed' : 'pending'
    await db.agentJob.updateMany({
      where: lease,
      data: { state, due: new Date(Date.now() + 5000 * 2 ** Math.min(job.attempts, 4)) },
    })
    await audit(db, job.agent, job.kind + '.error')
    if (state === 'failed' && job.userId)
      await enqueue(db, job.agent, 'human', job.key, job.userId, {
        reason: 'Processing failed. Review manually.',
      })
  }
  return true
}
export function startWorker() {
  if (!cfg.ENABLE_BACKGROUND_WORKERS) return () => {}
  let stopped = false,
    last = 0,
    timer
  let checks = 0, nextCheck = 0
  async function tick() {
    try {
      if (Date.now() - last >= 60000) {
        await schedule()
        last = Date.now()
      }
      if (checks < 3 && Date.now() >= nextCheck && baileys && connection.connected() &&
          !await db.agentControl.count({ where: { paused: true, agent: { in: [0, 7] } } })) {
        checks++
        nextCheck = Date.now() + 60000
        connection.ready().then(checkGroupAccess).catch(() => 'session-unavailable')
          .then(result => {
            if (['can-add', 'admin-required', 'missing-link'].includes(result)) checks = 3
            return audit(db, 7, 'group.access.' + result)
          })
          .catch(() => console.warn('Could not record WhatsApp group access check'))
      }
      for (let i = 0; !stopped && i < 20; i++) if (!(await processOne())) break
    } catch {
      console.error('Agent worker unavailable. Retrying.')
    }
    if (!stopped) timer = setTimeout(tick, 3000)
  }
  tick()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
