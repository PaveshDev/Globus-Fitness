import { memberFilter, hasMembership, admissionOverdue } from '../services/memberAccess.js'
import { eligible } from '../agents/providers/baileysProvider.js'
import { bank, baileys, cfg } from '../agents/config.js'
import { connection } from '../agents/providers/baileysConnection.js'
import { account, enqueue, profile, scope, audit, manualAdmission, normalizeRef, registered, review } from '../agents/supervisor.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { adminAgents } from '../agents/admin.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { changeFees } from '../services/feeService.js'
import { rateLimit } from '../middleware/security.js'
import { queueSecurityMessage } from '../agents/accountRecovery.js'
import { requireAdmin } from '../middleware/roleMiddleware.js'
import { listPayments } from '../services/paymentService.js'
import { userSelect, hashPassword, verifyPassword, httpError } from '../utils/index.js'
import { registration, isUuid, normalizePhone } from '../validators/index.js'
import { listAdmissions, confirmAdmissionNotification } from '../services/admissionService.js'

const router = Router()

router.use(requireAuth)
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

function requireDesk(req, res, next) {
  if (req.user.role === 'WALK_IN') return next()
  return requireAdmin(req, res, next)
}

// Only record cash when the administrator explicitly confirms collection.
router.post('/members/walk-in', requireDesk, async (req, res) => {
  const { cashCollected, whatsappConsent } = req.body || {}
  if (typeof cashCollected !== 'boolean') throw httpError(400, 'Confirm the admission payment status.')
  const supplied = req.body.password
  const initial = supplied === undefined || supplied === '' ? randomBytes(16).toString('base64url') + 'Aa1' : supplied
  const { name, phone, password } = registration({ ...req.body, password: initial })

  if (await db.user.findUnique({ where: { phone }, select: { id: true } })) {
    throw httpError(409, 'A member with this phone number is already registered.')
  }

  const passwordHash = await hashPassword(password)
  const user = await serializable(async tx => {
    const created=await tx.user.create({data:{name,phone,passwordHash,role:'MEMBER'},select:userSelect})
    await registered(tx, created, whatsappConsent === true, cashCollected ? req.user.id : null, req.body.groupConsent === true)
    if (whatsappConsent === true && cashCollected) {
      await tx.accountChallenge.create({ data: {
        id: randomUUID(), purpose: 'walk-in', userId: created.id, phone,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      } })
    }
    return created
  })
  res.status(201).json({
    success: true,
    cashCollected,
    user,
    credentials: req.user.role === 'WALK_IN' ? undefined : {
      phone: user.phone,
      displayPhone: `0${user.phone.slice(2)}`,
      password,
    }
  })
})

router.post('/members/cash', requireDesk, async (req, res) => {
  const { planId, confirmed, amountMinor, idempotencyKey } = req.body || {}
  const phone = normalizePhone(req.body?.phone)
  if (!['admission', 'monthly', 'day-pass'].includes(planId) || confirmed !== true ||
      !isUuid(idempotencyKey) || (planId !== 'day-pass' && (!phone || !isUuid(req.body.memberId))))
    throw httpError(400, 'Check the payment details and confirm cash collection.')
  const sandbox = env.payhere.sandbox
  await serializable(async tx => {
    const plan = await tx.plan.findUnique({ where: { id: planId } })
    if (!plan?.active || plan.currency !== 'LKR' || plan.amountMinor !== amountMinor)
      throw httpError(409, 'The fee changed. Check the new amount before collecting cash.', { feeChanged: true })
    if (planId === 'day-pass') {
      await tx.dayPassSale.create({ data: { id: idempotencyKey, cashierId: req.user.id, amountMinor, sandbox } })
      return
    }
    const user = await tx.user.findUnique({ where: { phone }, select: userSelect })
    if (user?.id === req.user.id) throw httpError(403, 'Another cashier must record your payment.')
    if (!hasMembership(user)) throw httpError(404, 'No member found. Check the number or select First admission for a new member.')
    if (user.id !== req.body.memberId) throw httpError(409, 'The member number changed. Select the member again.')
    const where = { userId: user.id, sandbox }
    if (await tx.payment.count({ where: { ...where, status: 'PENDING' } }))
      throw httpError(409, 'Payment in progress. Ask the main administrator before collecting cash.')
    const admission = await admissionStatus(user.id, tx)
    if (planId === 'admission') {
      if (admission.status !== 'PAYMENT_REQUIRED') throw httpError(409, 'Admission is already recorded.')
      return manualAdmission(tx, user, req.user.id)
    }
    if (admission.status !== 'APPROVED') throw httpError(409, 'Admission must be active before renewal.')
    if (await tx.payment.count({ where: { ...where, planId, status: 'PAID', paidAt: { gte: new Date(Date.now() - 86400000) } } }))
      throw httpError(409, 'A renewal was already recorded in the last 24 hours.')
    const payment = await tx.payment.create({ data: {
      ...where, planId, amountMinor, description: 'Cash monthly renewal', status: 'PAID',
      provider: 'ADMIN_MANUAL', idempotencyKey, billingName: user.name, billingAddress: 'Cash',
      billingCity: 'Front desk', billingEmail: '', paidAt: new Date(),
    } })
    await review(tx, payment.id, req.user.id, true)
  })
  res.status(201).json({ planId, amountMinor })
})

// Keep numbers out of request URLs. Desk searches only return member identities.
async function lookupPhone(req, res, membersOnly) {
  const raw = req.body?.phone
  if (typeof raw !== 'string' || !/^\+?[\d ()-]{4,25}$/.test(raw))
    throw httpError(400, 'Enter a Sri Lankan phone number.')
  const local = raw.replace(/\D/g, '').replace(/^(?:94|0)/, '')
  if (!/^[1-9]\d{3,8}$/.test(local) || (membersOnly && local.length < 6))
    throw httpError(400, 'Check the phone number.')
  const phone = '94' + local
  const matches = await db.user.findMany({
    where: { phone: { startsWith: phone }, ...(membersOnly && memberFilter) },
    select: { id: true, phone: true, name: true, role: !membersOnly, staffMemberSince: !membersOnly },
    orderBy: { phone: 'asc' }, take: 6,
  })
  if (!membersOnly && local.length === 9 && matches[0]?.role === 'WALK_IN') {
    const membership = await db.agentMembership.findUnique({ where: account(matches[0].id) })
    matches[0].coverage = membership?.complimentarySince ? 'complimentary' : matches[0].staffMemberSince ? 'regular' : 'staff'
    matches[0].pendingSetup = !!await db.accountChallenge.count({
      where: { userId: matches[0].id, purpose: { in: ['staff-invite', 'staff-setup'] } },
    })
  }
  res.json({ matches, complete: local.length === 9, phone })
}

const searchLimit = rateLimit(90, 60000, req => req.user.id)
router.post('/members/lookup', requireDesk, searchLimit, (req, res) => lookupPhone(req, res, true))

// All other admin operations, including future routes, require full admin access.
router.use(requireAdmin)
router.post('/fees', rateLimit(12, 15 * 60000, req => req.user.id), async (req, res) => {
  res.json(await changeFees(req))
})
router.post('/staff/lookup', searchLimit, (req, res) => lookupPhone(req, res, false))

async function setStaffCoverage(tx, user, complimentary, actor) {
  const membership = await profile(tx, user.id)
  if (!!membership.complimentarySince === complimentary) throw httpError(409, 'Membership changed. Look up the number again.')
  if (membership.proofAt || membership.phase === 'SUSPICIOUS_REVIEW' || await tx.payment.count({
    where: { userId: user.id, sandbox: env.payhere.sandbox, OR: [
      { status: 'PENDING' }, { status: 'PAID', planId: 'admission', admissionApproval: null },
    ] },
  })) throw httpError(409, 'Resolve the pending payment before changing staff coverage.')
  const since = complimentary ? new Date() : null
  await tx.agentMembership.update({
    where: account(user.id),
    data: { complimentarySince: since },
  })
  await audit(tx, 0, complimentary ? 'staff.complimentary.granted' : 'staff.complimentary.revoked', user.id, actor)
  if (since && membership.optedAt && !membership.stoppedAt && baileys) {
    await enqueue(tx, 1, 'send', 'complimentary:' + randomUUID(), user.id, { type: 'complimentary' })
    if (await tx.agentEvent.count({ where: { agent: 7, subject: user.id, action: scope + 'group.opted-in' } }))
      await enqueue(tx, 7, 'group', user.id + ':' + since.getTime(), user.id, { complimentary: since.toISOString() })
  }
}

router.post('/staff', rateLimit(10, 15 * 60000, req => req.user.id), async (req, res) => {
  const { phone: input, memberId, name, adminPassword, resend = false } = req.body || {}
  const phone = normalizePhone(input)
  if (typeof resend !== 'boolean' || !phone || (memberId !== null && !isUuid(memberId)))
    throw httpError(400, 'Check the number and confirm walk-in access.')
  if (typeof adminPassword !== 'string' || !adminPassword || adminPassword.length > 128)
    throw httpError(400, 'Enter your administrator password.')
  const actor = await db.user.findUnique({ where: { id: req.user.id }, select: { passwordHash: true } })
  if (!actor || !await verifyPassword(adminPassword, actor.passwordHash))
    throw httpError(403, 'Administrator password is incorrect.')
  if (req.body.enroll !== undefined && typeof req.body.enroll !== 'boolean') throw httpError(400, 'Check the membership option.')
  const { coverage, previousCoverage } = req.body
  if (coverage !== undefined && !['staff', 'regular', 'complimentary'].includes(coverage))
    throw httpError(400, 'Choose a valid membership option.')
  const complimentary = coverage === 'complimentary'
  const enroll = coverage ? coverage !== 'staff' : req.body.enroll === true
  const enrollOnly = enroll && memberId !== null && (previousCoverage !== undefined || !coverage)
  if (resend && coverage) throw httpError(400, 'Resend the invitation separately.')
  if (resend && (!memberId || enroll)) throw httpError(400, 'Select a pending staff account.')
  // No administrator-supplied password can be used to access the new account.
  const initial = randomBytes(32).toString('base64url') + 'Aa1'
  const valid = !memberId && registration({ name, phone, password: initial })
  const passwordHash = !enrollOnly && !resend && await hashPassword(initial)
  const result = await serializable(async tx => {
    if (!await tx.user.count({ where: {
      id: req.user.id, role: 'ADMIN', passwordHash: actor.passwordHash,
      sessions: { some: { id: req.sessionId, expiresAt: { gt: new Date() } } },
    } })) throw httpError(403, 'Sign in again to assign staff.')
    const existing = await tx.user.findUnique({ where: { phone }, select: userSelect })
    if ((existing?.id ?? null) !== memberId)
      throw httpError(409, 'The registration changed. Look up this number again.')
    if (enrollOnly) {
      const current = await tx.agentMembership.findUnique({ where: account(memberId) })
      const before = current?.complimentarySince ? 'complimentary' : existing.staffMemberSince ? 'regular' : 'staff'
      if (existing.role !== 'WALK_IN' || (previousCoverage ?? 'staff') !== before || (coverage ?? 'regular') === before)
        throw httpError(409, 'Choose a staff account without a membership.')
      const user = existing.staffMemberSince ? existing : await tx.user.update({
        where: { id: memberId, phone, role: 'WALK_IN', staffMemberSince: null },
        data: { staffMemberSince: new Date() }, select: userSelect,
      })
      if (!existing.staffMemberSince) {
        await registered(tx, user, true, null, true)
        await audit(tx, 0, 'staff.member.enrolled', user.id, req.user.id)
      }
      if (complimentary || current?.complimentarySince) await setStaffCoverage(tx, user, complimentary, req.user.id)
      return { user, enrolled: true, complimentary }
    }
    if (resend) {
      const pending = await tx.accountChallenge.findFirst({ where: {
        userId: memberId, phone, purpose: { in: ['staff-invite', 'staff-setup'] },
      } })
      if (existing.role !== 'WALK_IN' || !pending) throw httpError(409, 'No pending staff invitation.')
      if (pending.purpose === 'staff-setup' && pending.expiresAt > new Date())
        throw httpError(409, 'Password setup is already in progress.')
      if (Date.now() - pending.createdAt.getTime() < 60000)
        throw httpError(429, 'Wait one minute before resending the code.')
    } else if (existing && existing.role !== 'MEMBER') {
      throw httpError(409, 'This number already has staff access.')
    }
    if (!cfg.ENABLE_BACKGROUND_WORKERS || !eligible(phone) || !connection.connected() ||
        await tx.agentControl.count({ where: { paused: true, agent: { in: [0, 1, 8] } } }))
      throw httpError(422, 'Connect WhatsApp and resume messaging and account recovery before inviting staff.')
    const data = { role: 'WALK_IN', passwordHash, staffMemberSince: existing?.createdAt ?? (enroll ? new Date() : null) }
    const user = resend ? existing : existing
      ? await tx.user.update({ where: { id: memberId, role: 'MEMBER', phone }, data, select: userSelect })
      : await tx.user.create({ data: { ...data, name: valid.name, phone }, select: userSelect })
    if (existing) {
      await tx.session.deleteMany({ where: { userId: user.id } })
      await tx.accountChallenge.deleteMany({ where: { userId: user.id } })
    }
    if (enroll && !existing) await registered(tx, user, true, null, true)
    if (complimentary) await setStaffCoverage(tx, user, true, req.user.id)
    await audit(tx, 0, resend ? 'staff.invite.resent' : 'staff.walk-in.assigned', user.id, req.user.id)
    const invite = await tx.accountChallenge.create({ data: {
      id: randomUUID(), userId: user.id, phone, purpose: 'staff-invite',
      expiresAt: new Date(Date.now() + 15 * 60000),
    } })
    const job = await queueSecurityMessage(tx, user.id, 'staff-welcome', invite.id)
    if (job.state !== 'pending') throw httpError(409, 'Unable to queue staff invitation.')
    return { user, queued: true }
  })
  res.status(memberId ? 200 : 201).json(result)
})
router.use('/agents', adminAgents)
router.get('/payments', async (req, res) => res.json(await listPayments(null, req.query.page)))
router.get('/admissions', async (req, res) => res.json(await listAdmissions(req.query.page)))

router.post('/admissions/:paymentId/confirm-notification', async (req, res) => {
  const approval = await confirmAdmissionNotification(req.params.paymentId, req.user.id, req.body?.notified)
  res.json({ approval })
})

// Direct verify/approve admission slip
router.post('/admissions/:paymentId/verify', async (req, res) => {
  const approval = await confirmAdmissionNotification(req.params.paymentId, req.user.id, true)
  res.json({ approval })
})

router.post('/members/:userId/admit', async (req, res) => {
  if (!isUuid(req.params.userId)) throw httpError(400, 'Invalid member ID.')
  const user = await db.user.findUnique({ where: { id: req.params.userId } })
  if (!user) throw httpError(404, 'Member not found.')

  const { method, confirmed, reference } = req.body || {}
  if (confirmed !== true || !['cash','transfer','gateway'].includes(method) || !hasMembership(user))
    throw httpError(400, 'Verify the member and receipt of funds first.')
  const ref = method === 'transfer' ? normalizeRef(reference) : null
  if (method === 'transfer' && ref.length < 3) throw httpError(400, 'Enter the verified bank reference.')
  const approval=await serializable(tx=>manualAdmission(tx,user,req.user.id,ref,method))
  res.json({ approval })
})

router.get('/cash', async (req, res) => {
  const date = req.query.date ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Colombo' })
  if (typeof date !== 'string') throw httpError(400, 'Choose a valid report date.')
  const start = new Date(date + 'T00:00:00+05:30')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+start) ||
      start.toLocaleDateString('sv-SE', { timeZone: 'Asia/Colombo' }) !== date)
    throw httpError(400, 'Choose a valid report date.')
  const end = new Date(+start + 86400000)
  const sandbox = env.payhere.sandbox
  const entries = await db.$queryRaw`SELECT sales.*, staff.name AS cashier FROM (
    SELECT p.id, p."paidAt" AS time, p."planId" AS kind, p."amountMinor", p."billingName" AS member,
           u.phone, COALESCE(a."notifiedById", r.reviewer) AS operator
    FROM "Payment" p JOIN "User" u ON u.id = p."userId"
    LEFT JOIN "AdmissionApproval" a ON a."paymentId" = p.id
    LEFT JOIN "Receipt" r ON r."paymentId" = p.id
    WHERE p.provider = 'ADMIN_MANUAL' AND p.status = 'PAID' AND p.sandbox = ${sandbox}
      AND p."paidAt" >= ${start} AND p."paidAt" < ${end}
    UNION ALL
    SELECT id, "createdAt", 'day-pass', "amountMinor", NULL, NULL, "cashierId"
    FROM "DayPassSale" WHERE sandbox = ${sandbox} AND "createdAt" >= ${start} AND "createdAt" < ${end}
  ) sales LEFT JOIN "User" staff ON staff.id = sales.operator ORDER BY time DESC, sales.id`
  res.json({ date, sandbox, entries })
})

router.get('/overview', async (_req, res) => {
  const sandbox = env.payhere.sandbox
  const colomboDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Colombo' })
  const today = new Date(colomboDate + 'T00:00:00+05:30')
  const [members, active, reviews, passes] = await db.$transaction([
    db.user.count({ where: memberFilter }),
    db.agentMembership.count({ where: { sandbox, user: memberFilter, OR: [{ complimentarySince: { not: null } }, { start: { lte: new Date() }, expiry: { gt: new Date() } }] } }),
    db.payment.count({ where: { sandbox, provider: 'BANK_TRANSFER', status: 'PENDING', user: memberFilter } }),
    db.dayPassSale.aggregate({ where: { sandbox, createdAt: { gte: today } }, _count: true, _sum: { amountMinor: true } }),
  ])
  const dayPasses = { count: passes._count, amountMinor: passes._sum.amountMinor || 0 }
  res.json({ members, active, reviews, dayPasses, bank, connection: baileys ? connection.status() : null })
})

router.get('/members', async (req, res) => {
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1))
  const [members, total] = await db.$transaction([
    db.user.findMany({
      where: memberFilter,
      select: {
        ...userSelect,
        memberships: { where: { sandbox: env.payhere.sandbox }, select: { complimentarySince: true } },
        payments: {
          where: { planId: 'admission', sandbox: env.payhere.sandbox },
          select: { id: true, status: true, billingAddress: true, admissionApproval: { select: { notifiedAt: true } } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * 20,
      take: 20,
    }),
    db.user.count({ where: memberFilter }),
  ])

  const formattedMembers = members.map((m) => {
    const payment = m.payments?.[0]
    let admissionStatus = 'PAYMENT_REQUIRED'
    if (m.memberships[0]?.complimentarySince) {
      admissionStatus = 'COMPLIMENTARY'
    } else if (payment?.admissionApproval) {
      admissionStatus = 'APPROVED'
    } else if (payment?.status === 'PAID') {
      admissionStatus = 'AWAITING_ADMIN'
    } else if (payment?.status === 'PENDING') {
      admissionStatus = 'AWAITING_VERIFICATION'
    }

    return {
      id: m.id,
      name: m.name,
      phone: m.phone,
      role: m.role,
      createdAt: m.staffMemberSince ?? m.createdAt,
      admissionStatus,
      overdue: admissionStatus === 'PAYMENT_REQUIRED' && admissionOverdue(m.staffMemberSince),
      slipUrl: payment?.billingAddress?.startsWith('/api/uploads') ? payment.billingAddress : null,
      admissionPaymentId: payment?.id || null,
    }
  })
  res.json({ members: formattedMembers, total, page, totalPages: Math.ceil(total / 20) })
})

export default router
