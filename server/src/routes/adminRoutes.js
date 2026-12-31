import { bank, baileys } from '../agents/config.js'
import { connection } from '../agents/providers/baileysConnection.js'
import { manualAdmission, normalizeRef, registered, review } from '../agents/supervisor.js'
import { serializable, admissionStatus } from '../services/admissionService.js'
import { adminAgents } from '../agents/admin.js'
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { requireAdmin } from '../middleware/roleMiddleware.js'
import { listPayments } from '../services/paymentService.js'
import { userSelect, hashPassword, httpError } from '../utils/index.js'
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
    return created
  })
  res.status(201).json({
    success: true,
    cashCollected,
    user,
    credentials: {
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
      !isUuid(idempotencyKey) || (planId !== 'day-pass' && !phone))
    throw httpError(400, 'Check the payment details and confirm cash collection.')
  const sandbox = env.payhere.sandbox
  await serializable(async tx => {
    const plan = await tx.plan.findUnique({ where: { id: planId } })
    if (!plan?.active || plan.currency !== 'LKR' || plan.amountMinor !== amountMinor)
      throw httpError(409, 'Check the current fee before collecting cash.')
    if (planId === 'day-pass') {
      await tx.dayPassSale.create({ data: { id: idempotencyKey, cashierId: req.user.id, amountMinor, sandbox } })
      return
    }
    const user = await tx.user.findUnique({ where: { phone }, select: userSelect })
    if (user?.role !== 'MEMBER') throw httpError(404, 'Check the registered member number.')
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

// All other admin operations, including future routes, require full admin access.
router.use(requireAdmin)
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
  if (confirmed !== true || !['cash','transfer','gateway'].includes(method) || user.role !== 'MEMBER')
    throw httpError(400, 'Verify the member and receipt of funds first.')
  const ref = method === 'transfer' ? normalizeRef(reference) : null
  if (method === 'transfer' && ref.length < 3) throw httpError(400, 'Enter the verified bank reference.')
  const approval=await serializable(tx=>manualAdmission(tx,user,req.user.id,ref,method))
  res.json({ approval })
})

router.get('/overview', async (_req, res) => {
  const sandbox = env.payhere.sandbox
  const colomboDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Colombo' })
  const today = new Date(colomboDate + 'T00:00:00+05:30')
  const [members, active, reviews, passes] = await db.$transaction([
    db.user.count({ where: { role: 'MEMBER' } }),
    db.agentMembership.count({ where: { sandbox, user: { role: 'MEMBER' }, start: { lte: new Date() }, expiry: { gt: new Date() } } }),
    db.payment.count({ where: { sandbox, provider: 'BANK_TRANSFER', status: 'PENDING', user: { role: 'MEMBER' } } }),
    db.dayPassSale.findMany({ where: { sandbox, createdAt: { gte: today } }, select: { amountMinor: true } }),
  ])
  const dayPasses = { count: passes.length, amountMinor: passes.reduce((sum, sale) => sum + sale.amountMinor, 0) }
  res.json({ members, active, reviews, dayPasses, bank, connection: baileys ? connection.status() : null })
})

router.get('/members', async (req, res) => {
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1))
  const [members, total] = await db.$transaction([
    db.user.findMany({
      where: { role: 'MEMBER' },
      select: {
        ...userSelect,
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
    db.user.count({ where: { role: 'MEMBER' } }),
  ])

  const formattedMembers = members.map((m) => {
    const payment = m.payments?.[0]
    let admissionStatus = 'PAYMENT_REQUIRED'
    if (payment?.admissionApproval) {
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
      createdAt: m.createdAt,
      admissionStatus,
      slipUrl: payment?.billingAddress?.startsWith('/api/uploads') ? payment.billingAddress : null,
      admissionPaymentId: payment?.id || null,
    }
  })
  res.json({ members: formattedMembers, total, page, totalPages: Math.ceil(total / 20) })
})

export default router
