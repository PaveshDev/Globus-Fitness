import { bank, baileys } from '../agents/config.js'
import { connection } from '../agents/providers/baileysConnection.js'
import { manualAdmission, normalizeRef, registered } from '../agents/supervisor.js'
import { serializable } from '../services/admissionService.js'
import { adminAgents } from '../agents/admin.js'
import { randomBytes } from 'node:crypto'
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

// Only record cash when the administrator explicitly confirms collection.
router.post('/members/walk-in', async (req, res) => {
  const { cashCollected, whatsappConsent } = req.body || {}
  if (typeof cashCollected !== 'boolean') throw httpError(400, 'Confirm the admission payment status.')
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
  const phone = normalizePhone(req.body?.phone)
  const nic = typeof req.body?.nic === 'string' ? req.body.nic.trim().toUpperCase() : ''
  let password = typeof req.body?.password === 'string' && req.body.password.trim() ? req.body.password.trim() : ''
  
  if (name.length < 2 || name.length > 120) throw httpError(400, 'Enter a member name between 2 and 120 characters.')
  if (!phone) throw httpError(400, 'Enter a valid Sri Lankan phone number (e.g. 0771234567).')
  if (!/^(?:\d{9}[VX]|\d{12})$/.test(nic)) throw httpError(400, 'Enter a valid NIC number.')
  
  // If no password provided, auto-generate standard initial password
  if (!password) {
    password = randomBytes(16).toString('base64url')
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
  const user = await serializable(async tx => {
    const created=await tx.user.create({data:{name,phone,nic,passwordHash,role:'MEMBER'},select:userSelect})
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

router.post('/members/:userId/admit', async (req, res) => {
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
  const [members, active, reviews] = await db.$transaction([
    db.user.count({ where: { role: 'MEMBER' } }),
    db.agentMembership.count({ where: { sandbox, user: { role: 'MEMBER' }, start: { lte: new Date() }, expiry: { gt: new Date() } } }),
    db.payment.count({ where: { sandbox, provider: 'BANK_TRANSFER', status: 'PENDING', user: { role: 'MEMBER' } } }),
  ])
  res.json({ members, active, reviews, bank, connection: baileys ? connection.status() : null })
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
