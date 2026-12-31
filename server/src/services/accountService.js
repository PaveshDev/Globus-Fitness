import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { db } from '../config/database.js'
import { serializable } from './admissionService.js'
import { hashPassword, verifyPassword, httpError, userSelect } from '../utils/index.js'
import { isUuid, normalizePhone, validName, validPassword } from '../validators/index.js'
import { attemptLimit, codeFor, lifetime, queueSecurityMessage, recoveryAgent } from '../agents/accountRecovery.js'
import { cfg } from '../agents/config.js'
import { connection } from '../agents/providers/baileysConnection.js'
import { jobKey } from '../agents/supervisor.js'
import { eligible } from '../agents/providers/baileysProvider.js'

const digest = token => createHash('sha256').update(token).digest('hex')
const invalidCode = () => httpError(400, 'Invalid or expired code. Try again or request a new code.')
const invalidGrant = () => httpError(400, 'Reset access has expired. Request a new code.')

async function currentMember(tx, req) {
  const user = await tx.user.findFirst({
    where: { id: req.user.id, role: req.user.role, sessions: { some: { id: req.sessionId, expiresAt: { gt: new Date() } } } },
    select: { id: true, phone: true, passwordHash: true, role: true },
  })
  if (!user) throw httpError(403, 'Please sign in as a member.')
  return user
}

async function checkPassword(user, password) {
  if (typeof password !== 'string' || !password || password.length > 128 || !await verifyPassword(password, user.passwordHash))
    throw httpError(400, 'Your current password is incorrect.')
}

export async function requestCode(req, purpose) {
  const phone = normalizePhone(req.body?.phone)
  if (!phone) throw httpError(400, 'Enter a valid Sri Lankan WhatsApp number.')
  const id = randomUUID()
  const change = purpose === 'phone'
  await serializable(async tx => {
    const owner = await tx.user.findUnique({ where: { phone }, select: { id: true, role: true } })
    const user = change ? await currentMember(tx, req) : owner
    if (change) {
      await checkPassword(user, req.body.currentPassword)
      if (owner) throw httpError(409, 'Use a different number that is not already registered.')
    }
    if (user?.role !== 'MEMBER') throw httpError(404, 'No member account is registered with this number. Check the number or register first.')
    if (!cfg.ENABLE_BACKGROUND_WORKERS || !eligible(phone) || !connection.connected() ||
      await tx.agentControl.count({ where: { agent: { in: [0, 1, recoveryAgent] }, paused: true } })) {
      throw httpError(422, 'WhatsApp delivery is unavailable. No code was sent. Please try again later or contact the gym.')
    }
    const where = { userId: user.id, purpose }
    const recent = await tx.accountChallenge.findFirst({ where: { ...where, createdAt: { gt: new Date(Date.now() - 60000) } } })
    if (recent) throw httpError(429, 'Please wait before requesting another code.', {
      retryAfter: Math.max(1, Math.ceil((+recent.createdAt + 60000 - Date.now()) / 1000)),
    })
    await tx.accountChallenge.deleteMany({ where })
    await tx.accountChallenge.create({ data: {
      id, ...where, phone, sessionId: change ? req.sessionId : null, expiresAt: new Date(Date.now() + lifetime),
    } })
    await queueSecurityMessage(tx, user.id, 'verification', id)
  })
  return { requestId: id }
}

export async function deliveryStatus(id) {
  if (!isUuid(id)) throw invalidCode()
  const job = await db.agentJob.findUnique({
    where: { key: jobKey('send', 'security:' + id) },
    select: { state: true, delivery: true, created: true },
  })
  if (!job || +job.created + lifetime <= Date.now()) return { status: 'expired' }
  if (job.delivery === 'failed' || !['running', 'pending', 'done'].includes(job.state)) return { status: 'failed' }
  if (['read', 'delivered'].includes(job.delivery)) return { status: 'delivered' }
  return { status: job.delivery === 'accepted' ? 'sent' : 'pending' }
}

export async function verifyCode(req, purpose) {
  const { requestId, code } = req.body || {}
  if (!isUuid(requestId) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalidCode()
  const result = await serializable(async tx => {
    const row = await tx.accountChallenge.findUnique({ where: { id: requestId } })
    if (!row || row.purpose !== purpose || row.grantHash || row.expiresAt <= new Date() || row.attempts >= attemptLimit) return null
    if (purpose === 'phone' && (row.sessionId !== req.sessionId || row.userId !== req.user.id)) return null
    if (!timingSafeEqual(Buffer.from(code), Buffer.from(codeFor(row)))) {
      await tx.accountChallenge.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } })
      return null // Commit the failed attempt before reporting the error.
    }
    if (purpose === 'reset') {
      const token = randomBytes(32).toString('hex')
      await tx.accountChallenge.update({ where: { id: row.id }, data: {
        grantHash: digest(token), expiresAt: new Date(Date.now() + lifetime),
      } })
      return { token }
    }
    await currentMember(tx, req)
    const user = await tx.user.update({ where: { id: row.userId, role: 'MEMBER' }, data: { phone: row.phone }, select: userSelect })
    await invalidate(tx, user.id, req.sessionId)
    await tx.agentMembership.updateMany({ where: { userId: user.id }, data: { inboundAt: null } })
    // Don't replay conversations or queued membership notices from the old number.
    await tx.agentMembership.updateMany({
      where: { userId: user.id, optedAt: { not: null }, stoppedAt: null }, data: { optedAt: new Date() },
    })
    await queueSecurityMessage(tx, user.id, 'phone-welcome')
    return { user }
  })
  if (!result) throw invalidCode()
  return result
}

async function invalidate(tx, userId, keepSession) {
  await tx.accountChallenge.deleteMany({ where: { userId } })
  await tx.session.deleteMany({ where: { userId, ...(keepSession && { id: { not: keepSession } }) } })
}

export async function canSetFirstPassword(tx, req) {
  if (!req.firstLogin || !['MEMBER', 'WALK_IN'].includes(req.user.role)) return false
  return !!await tx.accountChallenge.findFirst({
    where: {
      userId: req.user.id, phone: req.user.phone, sessionId: req.sessionId,
      purpose: req.user.role === 'WALK_IN' ? 'staff-setup' : 'walk-in-setup', expiresAt: { gt: new Date() },
    },
    select: { id: true },
  })
}

export async function changePassword(req, recovery) {
  const { password, currentPassword, requestId, token } = req.body || {}
  if (typeof password === 'string' && /^GF-[A-Za-z0-9_-]{16}$/.test(password))
    throw httpError(400, 'Choose a new password instead of your WhatsApp code.')
  if (!validPassword(password)) throw httpError(400, 'Use 8–128 characters with uppercase, lowercase and a number.')
  await serializable(async tx => {
    let user
    if (recovery) {
      if (!isUuid(requestId) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw invalidGrant()
      const row = await tx.accountChallenge.findFirst({
        where: { id: requestId, purpose: 'reset', grantHash: digest(token), expiresAt: { gt: new Date() } },
        include: { user: { select: { id: true, role: true, phone: true } } },
      })
      if (!row || row.user.role !== 'MEMBER' || row.user.phone !== row.phone) throw invalidGrant()
      user = row.user
    } else {
      user = await currentMember(tx, req)
      if (req.body.firstLogin === true || (req.firstLogin && user.role === 'WALK_IN')) {
        if (!await canSetFirstPassword(tx, req))
          throw httpError(400, 'Password setup has expired. Use Forgot password to get a fresh WhatsApp code.')
      } else {
        await checkPassword(user, currentPassword)
      }
    }
    const passwordHash = await hashPassword(password)
    await tx.user.update({ where: { id: user.id, role: user.role }, data: { passwordHash } })
    await invalidate(tx, user.id, recovery || (req.firstLogin && user.role === 'WALK_IN') ? null : req.sessionId)
    await queueSecurityMessage(tx, user.id, 'password-changed')
  })
}

export async function updateName(req) {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
  if (!validName(name)) throw httpError(400, 'Enter a valid name between 2 and 120 characters.')
  return db.user.update({ where: { id: req.user.id, role: 'MEMBER' }, data: { name }, select: userSelect })
}
