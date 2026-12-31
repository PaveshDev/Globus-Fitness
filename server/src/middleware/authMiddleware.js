import jwt from 'jsonwebtoken'
import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { httpError, userSelect } from '../utils/index.js'
import { cookieName } from '../services/authService.js'

export async function requireAuth(req, _res, next) {
  const value = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))
  let payload
  try {
    payload = jwt.verify(value?.slice(cookieName.length + 1) || '', env.jwtSecret, {
      algorithms: ['HS256'], issuer: 'globus-fitness', audience: 'globus-members',
    })
  } catch {
    throw httpError(401, 'Please log in to continue.')
  }
  const session = await db.session.findUnique({ where: { id: payload.jti }, include: { user: { select: userSelect } } })
  if (!session || session.userId !== payload.sub || session.expiresAt <= new Date()) throw httpError(401, 'Your session has expired. Please log in again.')
  req.user = session.user
  req.sessionId = session.id
  req.firstLogin = payload.firstLogin === true
  if (req.firstLogin && req.user.role === 'WALK_IN') {
    const path = req.originalUrl.split('?')[0]
    if (path !== '/api/auth/logout') {
      if (!['/api/auth/me', '/api/auth/profile/password'].includes(path))
        throw httpError(403, 'Set your staff password before using this account.')
      if (!await db.accountChallenge.count({ where: {
        userId: req.user.id, purpose: 'staff-setup', sessionId: req.sessionId,
        phone: req.user.phone, expiresAt: { gt: new Date() },
      } })) throw httpError(401, 'Setup expired. Ask the administrator for a new code.')
    }
  }
  next()
}

