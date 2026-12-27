import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { db } from '../config/database.js'
import { serializable } from '../services/admissionService.js'
import { cfg, sandbox, recipients } from './config.js'
import { agents, audit, enqueue, review, day } from './supervisor.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { httpError } from '../utils/index.js'
import { isUuid } from '../validators/index.js'

export const downloads = Router()
downloads.get('/:id', requireAuth, rateLimit(80), async (req, res) => {
  const id = req.params.id
  if (!isUuid(id)) return res.sendStatus(404)
  const file = await db.receipt.findFirst({
    where: {
      paymentId: id,
      payment: { sandbox, ...(req.user.role === 'ADMIN' ? {} : { userId: req.user.id }) },
    },
    select: { bytes: true, mime: true },
  })
  if (!file?.bytes) return res.sendStatus(404)
  const ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[
    file.mime
  ]
  res
    .set({
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'attachment; filename="receipt.' + ext + '"',
    })
    .type(file.mime)
    .send(Buffer.from(file.bytes))
})
export const adminAgents = Router()
adminAgents.use(rateLimit(100, 60000))
adminAgents.get('/', async (req, res) => {
  const now = Date.now()
  const since = new Date(now - day)
  const [controls, latest, counts, usage, errors, queue, jobs, expiring, renewals, overdue] = await Promise.all(
    [
      db.agentControl.findMany(),
      db.agentEvent.groupBy({ by: ['agent'], _max: { created: true } }),
      db.agentJob.groupBy({
        by: ['agent', 'state'],
        where: { sandbox, kind: { notIn: ['human', 'context'] } },
        _count: true,
      }),
      db.agentEvent.groupBy({
        by: ['model'],
        where: { created: { gte: since }, model: { not: null } },
        _sum: { tokens: true, reserved: true },
        _count: true,
      }),
      db.agentEvent.count({
        where: { created: { gte: since }, action: { in: ['ai.error', 'ai.quota', 'ai.blocked'] } },
      }),
      db.payment.findMany({
        where: {
          sandbox,
          OR: [
            { status: 'PENDING', provider: 'BANK_TRANSFER' },
            {
              status: 'PAID',
              planId: { not: 'admission' },
              receipt: null,
              user: {
                memberships: {
                  some: {
                    sandbox,
                    OR: [{ registeredHere: true }, { expiry: { not: null } }, { selected: { not: null } }],
                  },
                },
              },
            },
          ],
        },
        select: {
          id: true,
          description: true,
          amountMinor: true,
          billingAddress: true,
          user: { select: { name: true } },
          receipt: { select: { mime: true, warnings: true, reference: true, extraction: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
      }),
      db.agentJob.findMany({
        where: {
          sandbox,
          OR: [
            { state: { in: ['failed', 'uncertain'] } },
            { kind: 'human', state: 'pending' },
            { delivery: 'failed' },
          ],
        },
        orderBy: { created: 'asc' },
        take: 50,
      }),
      db.agentMembership.count({
        where: {
          sandbox,
          registeredHere: true,
          phase: 'REGISTERED_UNPAID',
          user: { createdAt: { lt: new Date(now - 2 * day) }, payments: { none: {} } },
        },
      }),
      db.agentMembership.count({
        where: { sandbox, expiry: { gt: new Date(), lte: new Date(now + 4 * day) } },
      }),
      db.agentMembership.count({ where: { sandbox, phase: 'PLAN_PAYMENT_OVERDUE' } }),
    ],
  )
  const people = await db.user.findMany({
    where: { id: { in: jobs.map((j) => j.userId).filter(Boolean) } },
    select: { id: true, phone: true },
  })
  const delivery = await db.agentJob.groupBy({
    where: { sandbox, kind: 'send' },
    by: ['delivery'],
    _count: true,
  })
  const heartbeat = controls.find((c) => c.agent === 0)?.heartbeat
  res.json({
    workers: cfg.ENABLE_BACKGROUND_WORKERS,
    heartbeat,
    healthy: !!heartbeat && now - heartbeat < 180000,
    ai: cfg.AI_ENABLED,
    mode: cfg.WHATSAPP_ENABLED ? cfg.WHATSAPP_MODE : 'off',
    sandbox,
    canTest:
      cfg.WHATSAPP_MODE === 'test' &&
      cfg.WHATSAPP_ENABLED &&
      !!recipients.length &&
      cfg.ENABLE_BACKGROUND_WORKERS,
    agents: agents.map((name, id) => ({
      id,
      name,
      paused: controls.some((c) => c.agent === id && c.paused),
      last: latest.find((l) => l.agent === id)?._max.created,
      counts: Object.fromEntries(counts.filter((c) => c.agent === id).map((c) => [c.state, c._count])),
    })),
    usage,
    errors,
    limit: cfg.AI_DAILY_REQUESTS,
    budget: cfg.AI_DAILY_TOKENS,
    queue,
    delivery,
    expiring,
    renewals,
    overdue,
    jobs: jobs.map((j) => ({
      key: j.key,
      kind: j.kind,
      state: j.delivery === 'failed' ? 'delivery failed' : j.state,
      reason: j.payload.reason,
      phone: people.find((p) => p.id === j.userId)?.phone || j.payload.phone,
    })),
  })
})
adminAgents.post('/:action', async (req, res) => {
  const action = req.params.action
  const { id, key, reference, confirmed } = req.body || {}
  const actor = req.user.id
  await serializable(async (tx) => {
    if (['approve', 'reject'].includes(action) && isUuid(id)) {
      if (action === 'approve' && confirmed !== true) throw httpError(400, 'Verify funds first.')
      return review(tx, id, actor, action === 'approve', reference)
    }
    if (['pause', 'resume'].includes(action) && Number.isInteger(id) && agents[id]) {
      const paused = action === 'pause'
      await tx.agentControl.upsert({ where: { agent: id }, create: { agent: id, paused }, update: { paused } })
    } else if (
      action === 'test' &&
      cfg.WHATSAPP_MODE === 'test' &&
      cfg.WHATSAPP_ENABLED &&
      recipients.length &&
      confirmed === true
    ) {
      const tester = await tx.user.findUnique({ where: { phone: recipients[0] } })
      const member =
        tester &&
        (await tx.agentMembership.findUnique({ where: { userId_sandbox: { userId: tester.id, sandbox } } }))
      if (
        !member?.optedAt ||
        member.stoppedAt ||
        !member.inboundAt ||
        Date.now() - member.inboundAt >= day - 60000
      )
        throw httpError(409, 'Register your test number and send START to open a service window.')
      await enqueue(tx, 1, 'send', randomUUID(), tester.id, { type: 'test', body: 'Globus Fitness test' })
    } else if (['retry', 'resolve', 'escalate'].includes(action) && typeof key === 'string') {
      const job = await tx.agentJob.findFirst({ where: { key, sandbox } })
      if (!job) throw httpError(404, 'Missing job.')
      if (action === 'escalate')
        await enqueue(tx, 1, 'human', key, job.userId, { reason: 'Admin requested follow-up' })
      else if (action === 'resolve' && job.kind === 'human')
        await tx.agentJob.update({ where: { key }, data: { state: 'done' } })
      else if (
        action === 'retry' &&
        (job.state === 'failed' || job.state === 'uncertain' || job.delivery === 'failed') &&
        confirmed === true
      )
        await tx.agentJob.update({
          where: { key },
          data: { state: 'pending', attempts: 0, due: new Date(), delivery: null, remote: null },
        })
      else throw httpError(409, 'Review job before retrying.')
    } else throw httpError(400, 'Invalid action.')
    await audit(tx, 0, action, String(id ?? key ?? ''), actor)
  })
  res.json({ ok: true })
})
