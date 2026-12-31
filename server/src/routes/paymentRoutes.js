import { hasMembership, admissionOverdue } from '../services/memberAccess.js'
import { bank } from '../agents/config.js'
import { selectPlan, account, normalizeRef } from '../agents/supervisor.js'
import { httpError } from '../utils/index.js'
import { submit,upload } from '../agents/receipts.js'
import { Router } from 'express'
import express from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { createCheckout, acceptNotification, listPayments, gatewayReady } from '../services/paymentService.js'
import { admissionStatus, serializable } from '../services/admissionService.js'

import { currentFees, checkQuote } from '../services/feeService.js'

const router = Router()

router.get('/fees', async (_req, res) => {
  res.set('Cache-Control', 'no-store').json(await currentFees())
})

function memberOnly(req, res, next) {
  if (!hasMembership(req.user)) return res.status(403).json({ message: 'Only members can make membership payments.' })
  next()
}

router.get('/options', requireAuth, memberOnly, async (req, res) => {
  const admission = await admissionStatus(req.user.id)
  admission.overdue = admission.status === 'PAYMENT_REQUIRED' && admissionOverdue(req.user.staffMemberSince)
  const isAwaiting = admission.status === 'COMPLIMENTARY' || admission.status === 'AWAITING_ADMIN' || admission.status === 'AWAITING_VERIFICATION'
  const plans = await db.plan.findMany({
    where: { active: true, id: admission.status === 'APPROVED' ? 'monthly' : 'admission' },
    orderBy: [{ months: 'asc' }, { id: 'asc' }]
  })
  res.set('Cache-Control', 'no-store').json({
    plans: isAwaiting ? [] : plans,
    admission, bank,
    membership: await db.agentMembership.findUnique({where:account(req.user.id),select:{phase:true,selected:true,start:true,expiry:true}}),
    gateway: { provider: 'PayHere', ready: gatewayReady(), sandbox: env.payhere.sandbox }
  })
})

router.post('/payhere/notify', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
  await acceptNotification(req.body)
  res.status(200).send('OK')
})

router.use(requireAuth, memberOnly)
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
router.get('/', async (req, res) => res.json(await listPayments(req.user.id, req.query.page)))
router.post('/checkout', rateLimit(30), async (req, res) => res.status(201).json(await createCheckout(req.user, req.body)))


router.post('/select-plan',rateLimit(15),async(req,res)=>{
  const plan = await serializable(async tx => {
    const selected = await selectPlan(tx, req.user.id, req.body?.planId)
    checkQuote(selected, req.body?.amountMinor)
    return selected
  })
  res.json({plan})
})
router.post('/bank-transfer', rateLimit(12), express.json({ limit: '15mb', inflate: false }), async (req, res) => {
  const { planId = 'admission', fileData, reference } = req.body || {}
  if (typeof planId !== 'string' || !planId || planId.length > 50) throw httpError(400, 'Choose a valid plan.')
  if (reference !== undefined && reference !== '' && !normalizeRef(reference)) {
    throw httpError(400, 'Enter a valid transfer reference or leave it blank.')
  }
  const file = upload(fileData)
  const payment = await serializable(async tx => {
    if (planId === 'monthly') {
      const plan = await tx.plan.findUnique({ where: { id: planId } })
      if (!plan) throw httpError(400, 'Plan unavailable.')
      checkQuote(plan, req.body.amountMinor)
    }
    return submit(tx, req.user, planId, file, reference)
  })
  res.status(201).json({payment})
})
export default router
