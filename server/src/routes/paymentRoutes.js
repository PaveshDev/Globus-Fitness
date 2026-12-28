import { bank } from '../agents/config.js'
import { selectPlan,account } from '../agents/supervisor.js'
import { submit,upload } from '../agents/receipts.js'
import { Router } from 'express'
import express from 'express'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { createCheckout, acceptNotification, listPayments, gatewayReady } from '../services/paymentService.js'
import { admissionStatus, serializable } from '../services/admissionService.js'

const router = Router()

function memberOnly(req, res, next) {
  if (req.user.role !== 'MEMBER') return res.status(403).json({ message: 'Only members can make membership payments.' })
  next()
}

router.get('/options', requireAuth, memberOnly, async (req, res) => {
  const admission = await admissionStatus(req.user.id)
  const isAwaiting = admission.status === 'AWAITING_ADMIN' || admission.status === 'AWAITING_VERIFICATION'
  const plans = await db.plan.findMany({
    where: { active: true, ...(admission.status === 'APPROVED' ? { id: { not: 'admission' } } : { id: 'admission' }) },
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
  const plan=await serializable(tx=>selectPlan(tx,req.user.id,req.body?.planId))
  res.json({plan})
})
router.post('/bank-transfer',rateLimit(12),async(req,res)=>{
  const file=upload(req.body?.fileData)
  const payment=await serializable(tx=>submit(tx,req.user,req.body?.planId||'admission',file,req.body?.reference))
  res.status(201).json({payment})
})
export default router
