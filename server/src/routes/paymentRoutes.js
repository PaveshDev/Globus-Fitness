import crypto from 'node:crypto'
import { Router } from 'express'
import express from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { createCheckout, acceptNotification, listPayments, gatewayReady } from '../services/paymentService.js'
import { admissionStatus, enforceAdmission } from '../services/admissionService.js'
import { uploadSlip } from '../services/cloudinaryService.js'
import { httpError } from '../utils/index.js'

const router = Router()

async function saveSlipToCloudinary(fileData, fileName = 'slip') {
  if (!fileData || typeof fileData !== 'string') return null
  const matches = fileData.match(/^data:([a-zA-Z0-9/+-]+);base64,(.+)$/)
  if (!matches) throw httpError(400, 'Invalid file format. Please upload an image (PNG, JPG, WEBP) or a PDF file.')
  
  const mimeType = matches[1].toLowerCase()
  const base64Data = matches[2]
  
  const allowed = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
  }
  
  const ext = allowed[mimeType]
  if (!ext) throw httpError(400, 'Only PNG, JPG, WEBP images and PDF files are allowed as payment slips.')
  
  const buffer = Buffer.from(base64Data, 'base64')
  if (buffer.length > 10 * 1024 * 1024) throw httpError(400, 'Payment slip file size must be under 10MB.')
  
  const safeName = (fileName || 'slip').replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.[^.]+$/, '') + ext
  const { cloudUrl } = await uploadSlip({
    filename: safeName,
    data: buffer,
    mimeType,
    config: env.cloudinary,
  })
  return cloudUrl
}

router.get('/options', requireAuth, async (req, res) => {
  const admission = await admissionStatus(req.user.id)
  const isAwaiting = admission.status === 'AWAITING_ADMIN' || admission.status === 'AWAITING_VERIFICATION'
  const plans = await db.plan.findMany({
    where: { active: true, ...(admission.status === 'APPROVED' ? { id: { not: 'admission' } } : { id: 'admission' }) },
    orderBy: [{ months: 'asc' }, { id: 'asc' }]
  })
  res.set('Cache-Control', 'no-store').json({
    plans: isAwaiting ? [] : plans,
    admission,
    gateway: { provider: 'PayHere', ready: gatewayReady(), sandbox: env.payhere.sandbox }
  })
})

router.post('/payhere/notify', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
  await acceptNotification(req.body)
  res.status(200).send('OK')
})

router.use(requireAuth)
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
router.get('/', async (req, res) => res.json(await listPayments(req.user.id, req.query.page)))
router.post('/checkout', rateLimit(30), async (req, res) => res.status(201).json(await createCheckout(req.user, req.body)))

router.post('/bank-transfer', rateLimit(30), async (req, res) => {
  const planId = req.body?.planId || 'admission'
  const plan = await db.plan.findUnique({ where: { id: planId } })
  if (!plan?.active) throw httpError(400, 'This payment option is unavailable.')
  await enforceAdmission(req.user.id, planId)

  let slipUrl = null
  if (req.body?.fileData) {
    slipUrl = await saveSlipToCloudinary(req.body.fileData, req.body.fileName)
  }

  const payment = await db.payment.create({
    data: {
      userId: req.user.id,
      planId: plan.id,
      description: `${plan.title} (Bank Transfer)`,
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      status: 'PENDING', // Pending admin verification
      provider: 'BANK_TRANSFER',
      sandbox: env.payhere.sandbox,
      idempotencyKey: crypto.randomUUID(),
      billingName: req.user.name,
      billingEmail: `${req.user.phone}@globusfitness.local`,
      billingAddress: slipUrl || req.body?.reference || 'Direct Bank Transfer / Deposit',
      billingCity: req.body?.reference || 'Online Bank Transfer / Slip Upload',
      paidAt: null, // Only marked paid when admin verifies!
    },
  })
  res.status(201).json({ payment })
})

export default router
