import { groupConfigured } from './groupOnboarding.js'
import { connection } from './providers/baileysConnection.js'
import { normalizePhone } from '../validators/index.js'
import { Router } from 'express'
import { attempt, exhausted, limit } from './providers/dialog360Provider.js'
import { hash } from './receipts.js'
import { messages, fill, getGreeting, greetingKey } from './messages.js'
import { db } from '../config/database.js'
import { retentionCutoff } from './receiptRetention.js'
import { serializable } from '../services/admissionService.js'
import {
  cfg,
  sandbox,
  recipients,
  baileys,
  sessionKeyReady,
  dialog,
  dialogReady,
  hookReady,
  channel,
} from './config.js'
import { agents, audit, enqueue, review, day, scope } from './supervisor.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { httpError } from '../utils/index.js'
import { isUuid } from '../validators/index.js'

export const downloads = Router()
downloads.get('/:id', requireAuth, rateLimit(80), async (req, res) => {
  if (req.user.role === 'WALK_IN' && !req.user.staffMemberSince) return res.sendStatus(403)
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
adminAgents.get('/connection', rateLimit(60, 60000), (req, res) => {
  if (!baileys) throw httpError(409, 'Baileys is inactive.')
  res.set('Cache-Control', 'private, no-store').json(connection.status(req.user.id))
})
adminAgents.post('/connection/:command', rateLimit(12, 60000), async (req, res) => {
  const command = req.params.command
  const phone = command === 'pair' ? normalizePhone(req.body?.phone) : null
  if (command === 'pair' && !phone) throw httpError(400, 'Enter a valid Sri Lankan gym phone.')
  if (command === 'logout' && req.body?.confirmed !== true) throw httpError(400, 'Confirm device logout.')
  try {
    const result = await connection.action(command, req.user.id, phone)
    res.set('Cache-Control', 'private, no-store').json(result)
  } catch (err) {
    if (err.status === 400 || err.status === 409) throw err
    throw httpError(503, 'Check the session migration, key and connection.')
  }
})
adminAgents.use(rateLimit(100, 60000))
const pendingReview = {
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
}

function olderReceipts(cutoff) {
  return {
    sandbox, provider: 'BANK_TRANSFER', status: 'PENDING', createdAt: { lt: cutoff },
    receipt: { is: { reviewedAt: null, bytes: { not: null } } },
  }
}

adminAgents.get('/slips', async (req, res) => {
  const { id } = req.query
  if (id !== undefined && !isUuid(id)) throw httpError(400, 'Invalid payment ID.')
  const page = Number(req.query.page || 1)
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw httpError(400, 'Invalid page.')
  const take = 25
  const cutoff = retentionCutoff(new Date())
  const older = olderReceipts(cutoff)
  const where = id ? { ...pendingReview, id } : req.query.older === '1' ? older : pendingReview
  const [olderCount, total, queue] = await Promise.all([
    db.payment.count({ where: older }),
    db.payment.count({ where }),
    db.payment.findMany({
      where,
      select: {
        id: true,
        createdAt: true,
        description: true,
        amountMinor: true,
        billingAddress: true,
        user: { select: { name: true } },
        receipt: { select: { mime: true, warnings: true, reference: true, extraction: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take, skip: (page - 1) * take,
    }),
  ])
  res.json({ sandbox, total, olderCount, totalPages: Math.ceil(total / take),
    queue: queue.map(p => ({ ...p, olderFile: p.createdAt < cutoff && !!p.receipt?.mime &&
      p.billingAddress === '/api/uploads/' + p.id })) })
})

adminAgents.get('/', async (req, res) => {
  const now = Date.now()
  const since = new Date(now - day)
  const [controls, latest, counts, usage, errors, reviewCount, jobs, expiring, renewals, overdue] =
    await Promise.all([
      db.agentControl.findMany(),
      db.agentEvent.groupBy({ by: ['agent'], _max: { created: true } }),
      db.agentJob.groupBy({
        by: ['agent', 'state'],
        where: { sandbox, kind: { notIn: ['human', 'context', 'setting'] } },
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
      db.payment.count({ where: pendingReview }),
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
    ])
  const people = await db.user.findMany({
    where: { id: { in: jobs.map((j) => j.userId).filter(Boolean) } },
    select: { id: true, phone: true },
  })
  const sentWhere = { sandbox, kind: 'send', key: { startsWith: scope } }
  const [delivery, recent, used, full, last, inbound, tester] = await Promise.all([
    db.agentJob.groupBy({ where: sentWhere, by: ['delivery', 'state'], _count: true }),
    db.agentJob.findMany({
      where: sentWhere,
      orderBy: { created: 'desc' },
      take: 8,
      select: { created: true, state: true, delivery: true },
    }),
    dialog && db.agentEvent.count({ where: { action: attempt } }),
    dialog && db.agentEvent.count({ where: { action: exhausted } }),
    db.agentEvent.findFirst({ where: { action: scope + 'accepted' }, orderBy: { created: 'desc' } }),
    dialog &&
      db.agentEvent.findFirst({
        where: { action: channel + '.inbound', subject: hash(recipients[0] || '') },
        orderBy: { created: 'desc' },
      }),
    cfg.WHATSAPP_MODE !== 'live' &&
      recipients.length &&
      db.user.findUnique({
        where: { phone: recipients[0] },
        select: {
          name: true,
          memberships: { where: { sandbox }, select: { optedAt: true, stoppedAt: true, inboundAt: true } },
        },
      }),
  ])
  const testMember = tester?.memberships?.[0]
  const open = baileys || now - Number(dialog ? inbound?.created : testMember?.inboundAt) < day - 60000
  const usageCount = cfg.DIALOG360_PRIOR_USAGE + Number(used)
  const heartbeat = controls.find((c) => c.agent === 0)?.heartbeat
  res.json({
    workers: cfg.ENABLE_BACKGROUND_WORKERS,
    heartbeat,
    healthy: !!heartbeat && now - heartbeat < 180000,
    ai: cfg.AI_ENABLED,
    receiptAI: cfg.AI_ENABLED && cfg.AI_ALLOW_REAL_RECEIPTS && cfg.AI_PRIVACY_REVIEWED,
    productionAI: await db.agentEvent.findFirst({
      where: { agent: 1, action: { startsWith: 'groq.production.' } },
      select: { action: true, created: true },
      orderBy: { created: 'desc' },
    }),
    mode: cfg.WHATSAPP_ENABLED ? cfg.WHATSAPP_MODE : 'off',
    sandbox,
    whatsapp: {
      connection: baileys ? connection.status() : null,
      receipts: baileys
        ? await db.agentEvent.findMany({
            where: { agent: 3, action: { in: ['receipt.received', 'receipt.flagged'] } },
            orderBy: { created: 'desc' },
            take: 3,
            select: { action: true, created: true },
          })
        : [],
      greeting: dialog || baileys ? await getGreeting(db) : null,
      provider: cfg.WHATSAPP_PROVIDER,
      mode: cfg.WHATSAPP_MODE,
      configured: baileys
        ? sessionKeyReady && (cfg.WHATSAPP_MODE === 'live' || !!recipients.length)
        : dialog
          ? dialogReady
          : cfg.WHATSAPP_ENABLED,
      hook: inbound?.created
        ? 'Inbound seen'
        : (dialog ? hookReady : cfg.WHATSAPP_ENABLED)
          ? 'Unverified'
          : 'Missing configuration',
      used: dialog ? usageCount : null,
      limit,
      exhausted: !!full || usageCount >= limit,
      last: last?.created,
      recent,
      open,
      templates: dialog && cfg.WHATSAPP_TEMPLATES_ENABLED,
      preview: fill(messages.test, {
        memberName: tester?.name?.split(' ')[0] || 'member',
        gymName: 'Globus Fitness Club',
      }),
    },
    canTest: !!(
      cfg.WHATSAPP_ENABLED &&
      cfg.ENABLE_BACKGROUND_WORKERS &&
      testMember?.optedAt &&
      !testMember.stoppedAt &&
      (!dialog || (!full && usageCount < limit)) &&
      (open || (dialog && cfg.WHATSAPP_TEMPLATES_ENABLED))
    ),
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
    reviewCount,
    groupConfigured: groupConfigured(),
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
    if (action === 'greeting' && (dialog || baileys)) {
      const text = typeof req.body?.body === 'string' ? req.body.body.trim() : ''
      if (
        !text ||
        text.length > 200 ||
        /[{}]/.test(text.replaceAll('{memberName}', '').replaceAll('{gymName}', ''))
      )
        throw httpError(400, 'Use 1–200 characters and only the listed placeholders.')
      await tx.agentJob.upsert({
        where: { key: greetingKey },
        create: { key: greetingKey, agent: 1, kind: 'setting', sandbox, state: 'done', payload: { text } },
        update: { payload: { text } },
      })
      await audit(tx, 1, 'greeting.changed', greetingKey, actor)
      return
    }
    if (['approve', 'reject'].includes(action) && isUuid(id)) {
      if (action === 'approve' && confirmed !== true) throw httpError(400, 'Verify funds first.')
      const remove = req.body.removeFile === true
      if (remove) {
        if (confirmed !== true) throw httpError(400, 'Confirm the payment decision and file removal.')
        const eligible = await tx.payment.count({ where: { id, ...olderReceipts(retentionCutoff(new Date())) } })
        if (!eligible) throw httpError(409, 'Only a pending receipt from a previous month can be removed during review.')
      }
      await review(tx, id, actor, action === 'approve', reference)
      if (remove) {
        await tx.receipt.update({ where: { paymentId: id }, data: { bytes: null } })
        await tx.payment.update({ where: { id }, data: { billingAddress: 'Receipt file expired' } })
        await audit(tx, 3, 'receipt.file.removed', id, actor)
      }
      return
    }
    if (['pause', 'resume'].includes(action) && Number.isInteger(id) && agents[id]) {
      const paused = action === 'pause'
      await tx.agentControl.upsert({
        where: { agent: id },
        create: { agent: id, paused },
        update: { paused },
      })
    } else if (
      action === 'test' &&
      cfg.WHATSAPP_MODE !== 'live' &&
      cfg.ENABLE_BACKGROUND_WORKERS &&
      cfg.WHATSAPP_ENABLED &&
      recipients.length &&
      confirmed === true
    ) {
      const tester = await tx.user.findUnique({ where: { phone: recipients[0] } })
      const member =
        tester &&
        (await tx.agentMembership.findUnique({ where: { userId_sandbox: { userId: tester.id, sandbox } } }))
      if (!member?.optedAt || member.stoppedAt) throw httpError(409, 'Register and record consent first.')
      const text = req.body.body
      const template = req.body.template || null
      if (
        template &&
        (!dialog ||
          !cfg.WHATSAPP_TEMPLATES_ENABLED ||
          !['disclaimer', 'first_welcome_messsage', 'interactive_template_sandbox'].includes(template))
      )
        throw httpError(400, 'Unsupported template.')
      if (typeof text !== 'string' || !text.trim() || text.length > 600)
        throw httpError(400, 'Enter up to 600 characters.')
      const inbound = dialog
        ? (
            await tx.agentEvent.findFirst({
              where: { action: channel + '.inbound', subject: hash(tester.phone) },
              orderBy: { created: 'desc' },
            })
          )?.created
        : member.inboundAt
      if (!baileys && !template && (!inbound || Date.now() - inbound >= day - 60000))
        throw httpError(409, 'Send a message to the test chat first.')
      const slot = Math.floor(Date.now() / 60000)
      const testKey = 'test:' + tester.id + ':' + slot
      if (await tx.agentJob.count({ where: { key: scope + 'send:' + testKey } }))
        throw httpError(429, 'Only one test per minute.')
      await enqueue(tx, 1, 'send', testKey, tester.id, { type: 'test', body: text.trim(), template })
    } else if (['retry', 'resolve', 'escalate'].includes(action) && typeof key === 'string' && key.length <= 512) {
      const job = await tx.agentJob.findFirst({ where: { key, sandbox } })
      if (!job) throw httpError(404, 'Missing job.')
      if (['incoming', 'send', 'status', 'group'].includes(job.kind) && !job.key.startsWith(scope))
        throw httpError(409, 'Inactive provider.')
      if (action === 'escalate')
        await enqueue(tx, 1, 'human', key, job.userId, { reason: 'Admin requested follow-up' })
      else if (action === 'resolve' && job.kind === 'human')
        await tx.agentJob.update({ where: { key }, data: { state: 'done' } })
      else if (
        action === 'retry' &&
        job.kind !== 'send' &&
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
