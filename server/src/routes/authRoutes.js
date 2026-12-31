import { Router } from 'express'
import { register, login, cookieName, cookieOptions } from '../services/authService.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { rateLimit } from '../middleware/security.js'
import { db } from '../config/database.js'
import { normalizePhone } from '../validators/index.js'
import { canSetFirstPassword, requestCode, verifyCode, changePassword, updateName, deliveryStatus } from '../services/accountService.js'

const router = Router()

const authLimit = rateLimit()
const phoneLimit = rateLimit(10, 5 * 60_000, req => normalizePhone(req.body?.phone))
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
router.post('/register', authLimit, async (req, res) => res.status(201).json({ user: await register(req.body, res) }))
router.post('/login', authLimit, phoneLimit, async (req, res) => res.json({ user: await login(req.body, res) }))
router.get('/me', requireAuth, async (req, res) => {
  const setup = await canSetFirstPassword(db, req)
  res.json({ user: setup ? { ...req.user, firstLogin: true } : req.user })
})
const requestLimit = rateLimit(10)
const numberLimit = rateLimit(4, 15 * 60_000, req => normalizePhone(req.body?.phone))
const codeLimit = rateLimit(25)
router.post('/recovery/request', requestLimit, numberLimit, async (req, res) => res.json(await requestCode(req, 'reset')))
router.post('/recovery/status', rateLimit(60, 60_000), async (req, res) => res.json(await deliveryStatus(req.body?.requestId)))
router.post('/recovery/verify', codeLimit, async (req, res) => res.json(await verifyCode(req, 'reset')))
router.post('/recovery/reset', rateLimit(10), async (req, res) => {
  await changePassword(req, true)
  res.sendStatus(204)
})
router.use('/profile', requireAuth, (req, res, next) => {
  if (req.user.role === 'WALK_IN' && (req.user.staffMemberSince || req.firstLogin) && req.path === '/password') return next()
  if (req.user.role !== 'MEMBER') return res.status(403).json({ message: 'Members only.' })
  next()
})
router.post('/profile/name', rateLimit(12), async (req, res) => res.json({ user: await updateName(req) }))
router.post('/profile/phone/request', requestLimit, numberLimit, async (req, res) => res.json(await requestCode(req, 'phone')))
router.post('/profile/phone/verify', codeLimit, async (req, res) => res.json(await verifyCode(req, 'phone')))
router.post('/profile/password', rateLimit(8), async (req, res) => {
  await changePassword(req, false)
  if (req.firstLogin && req.user.role === 'WALK_IN') res.clearCookie(cookieName, cookieOptions)
  res.sendStatus(204)
})
router.post('/logout', requireAuth, async (req, res) => {
  await db.session.deleteMany({ where: { id: req.sessionId } })
  res.clearCookie(cookieName, cookieOptions).sendStatus(204)
})

export default router

