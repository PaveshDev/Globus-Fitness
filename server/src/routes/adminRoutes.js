import crypto from 'node:crypto'
import { Router } from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { requireAdmin } from '../middleware/roleMiddleware.js'
import { listPayments } from '../services/paymentService.js'
import { userSelect, hashPassword, httpError } from '../utils/index.js'
import { normalizePhone } from '../validators/index.js'
import { listAdmissions, confirmAdmissionNotification } from '../services/admissionService.js'

const router = Router()

router.use(requireAuth, requireAdmin)
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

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

// Walk-in Member Registration (In-Person Cash Handover at Gym)
router.post('/members/walk-in', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
  const phone = normalizePhone(req.body?.phone)
  const nic = typeof req.body?.nic === 'string' ? req.body.nic.trim().toUpperCase() : ''
  let password = typeof req.body?.password === 'string' && req.body.password.trim() ? req.body.password.trim() : ''
  
  if (name.length < 2 || name.length > 120) throw httpError(400, 'Enter a member name between 2 and 120 characters.')
  if (!phone) throw httpError(400, 'Enter a valid Sri Lankan phone number (e.g. 0771234567).')
  if (!/^(?:\d{9}[VX]|\d{12})$/.test(nic)) throw httpError(400, 'Enter a valid NIC number.')
  
  // If no password provided, auto-generate standard initial password
  if (!password) {
    const lastDigits = phone.slice(-4)
    password = `Globus@${lastDigits}`
  } else if (password.length < 8) {
    throw httpError(400, 'Password must be at least 8 characters long.')
  }

  // Check unique phone / nic
  const existingUser = await db.user.findFirst({
    where: { OR: [{ phone }, { nic }] }
  })
  if (existingUser) {
    if (existingUser.phone === phone) throw httpError(409, 'A member with this phone number is already registered.')
    if (existingUser.nic === nic) throw httpError(409, 'A member with this NIC is already registered.')
  }

  const passwordHash = await hashPassword(password)
  const user = await db.user.create({
    data: { name, phone, nic, passwordHash, role: 'MEMBER' },
    select: userSelect
  })

  // Create immediate Cash Admission Payment (Paid in person to admin)
  const payment = await db.payment.create({
    data: {
      userId: user.id,
      planId: 'admission',
      description: 'Admission fee (In-Person Cash Handover)',
      amountMinor: 250000,
      currency: 'LKR',
      status: 'PAID',
      provider: 'IN_PERSON_CASH',
      sandbox: env.payhere.sandbox,
      idempotencyKey: crypto.randomUUID(),
      billingName: user.name,
      billingEmail: `${user.phone}@globusfitness.local`,
      billingAddress: 'Cash handover received at Globus Fitness front desk',
      billingCity: 'Gym Front Desk',
      paidAt: new Date(),
    },
  })

  // Approve admission immediately since cash is verified on the spot by admin
  await db.admissionApproval.create({
    data: { paymentId: payment.id, notifiedById: req.user.id },
  })

  res.status(201).json({
    success: true,
    user,
    credentials: {
      phone: user.phone,
      displayPhone: `0${user.phone.slice(2)}`,
      password,
    }
  })
})

router.post('/members/:userId/admit', async (req, res) => {
  const user = await db.user.findUnique({ where: { id: req.params.userId } })
  if (!user) throw httpError(404, 'Member not found.')

  const existing = await db.payment.findFirst({
    where: { userId: user.id, planId: 'admission', sandbox: env.payhere.sandbox },
    orderBy: { createdAt: 'desc' }
  })

  let paymentId = existing?.id
  if (!paymentId) {
    const payment = await db.payment.create({
      data: {
        userId: user.id,
        planId: 'admission',
        description: 'Admission fee (Manual Admin Unlock)',
        amountMinor: 250000,
        currency: 'LKR',
        status: 'PAID',
        provider: 'ADMIN_MANUAL',
        sandbox: env.payhere.sandbox,
        idempotencyKey: crypto.randomUUID(),
        billingName: user.name,
        billingEmail: `${user.phone}@globusfitness.local`,
        billingAddress: 'Admin Manual Confirmation',
        billingCity: 'Colombo',
        paidAt: new Date(),
      },
    })
    paymentId = payment.id
  } else if (existing.status !== 'PAID') {
    await db.payment.update({
      where: { id: paymentId },
      data: { status: 'PAID', paidAt: new Date() }
    })
  }

  const approval = await db.admissionApproval.upsert({
    where: { paymentId },
    create: { paymentId, notifiedById: req.user.id },
    update: {},
    select: { paymentId: true, notifiedAt: true },
  })

  res.json({ approval })
})

router.get('/members', async (req, res) => {
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1))
  const [members, total] = await db.$transaction([
    db.user.findMany({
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
    db.user.count(),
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
      nic: m.nic,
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
