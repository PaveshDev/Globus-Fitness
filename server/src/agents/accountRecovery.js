import { createHmac, randomUUID } from 'node:crypto'
import { env } from '../config/env.js'
import { enqueue } from './supervisor.js'
import { hoursReply } from './clubHours.js'

export const recoveryAgent = 8
export const lifetime = 5 * 60_000
export const attemptLimit = 5

// Derive the code only for delivery and verification. Neither the queue nor the
// challenge table contains the code, password, or a reusable reset credential.
export function deskPassword(row) {
  return 'GF-' + createHmac('sha256', env.jwtSecret)
    .update(['globus-first-login-v1', row.id, row.userId, row.phone].join(':'))
    .digest('base64url').slice(0, 16)
}

export function codeFor(challenge) {
  const { id, purpose, userId, phone } = challenge
  const value = createHmac('sha256', env.jwtSecret)
    .update(['globus-account-code-v1', id, purpose, userId, phone].join(':')).digest()
  return String(value.readUInt32BE(0) % 1_000_000).padStart(6, '0')
}

export function queueSecurityMessage(tx, userId, type, challengeId = randomUUID()) {
  return enqueue(tx, recoveryAgent, 'send', 'security:' + challengeId, userId, { type, challengeId })
}

export async function securityMessage(tx, job, member) {
  if (job.agent !== recoveryAgent) return null
  if (job.payload.type === 'staff-welcome') {
    if (member.user.role !== 'WALK_IN') return null
    const invite = await tx.accountChallenge.findFirst({ where: {
      id: job.payload.challengeId, userId: job.userId, phone: member.user.phone,
      purpose: 'staff-invite', expiresAt: { gt: new Date() },
    } })
    if (!invite) return null
    return {
      phone: member.user.phone,
      body: '*Welcome to the Globus Fitness team!* 🎉\n\nCongratulations! You now have walk-in staff access.\n\n' +
        'You can register walk-in members and record cash payments for admissions, monthly renewals and day passes.\n\n' +
        (member.user.staffMemberSince ? 'Use My membership at the front desk to access your personal gym account.\n\n' : '') +
        'Your one-time login code\n*' + deskPassword(invite) + '*\n\n' +
        'Use your phone number and this code as the password within 15 minutes of issue. Choose your own password, then sign in again. Never share this code.\n' +
        env.clientOrigin.replace(/\/$/, '') + '/login\n\nKeep your password private.',
    }
  }
  if (member.user.role !== 'MEMBER' && !(member.user.role === 'WALK_IN' && member.user.staffMemberSince && job.payload.type === 'password-changed')) return null
  const { type, challengeId } = job.payload
  const phone = member.user.phone
  if (type === 'verification') {
    const row = await tx.accountChallenge.findUnique({ where: { id: challengeId } })
    if (!row || row.userId !== job.userId || row.expiresAt <= new Date() || row.grantHash ||
        row.attempts >= attemptLimit || (row.purpose === 'reset' && row.phone !== phone)) return null
    if (row.purpose === 'phone' && (!await tx.session.findFirst({
      where: { id: row.sessionId, userId: job.userId, expiresAt: { gt: new Date() } },
    }) || await tx.user.count({ where: { phone: row.phone } }))) return null
    const purpose = row.purpose === 'reset' ? 'reset your password' : 'verify your new WhatsApp number'
    return {
      phone: row.phone,
      body: '*Globus Fitness Club*\n\nYour code to ' + purpose + ' is\n\n*' + codeFor(row) +
        '*\n\nValid for 5 minutes from your request. Never share this code, even with gym staff. If you didn’t request it, ignore this message.',
    }
  }
  if (!member.optedAt || member.stoppedAt || member.optedAt > job.created) return null
  if (type === 'password-changed') return {
    phone, body: '*Globus Fitness Club*\n\nYour password was changed. If this wasn’t you, reset your password and contact the gym immediately.',
  }
  if (type === 'phone-welcome') return {
    phone, body: '*Welcome back to Globus Fitness Club!*\n\nYour new WhatsApp number is verified. Sign in with this number and your existing password. Your membership and payments are unchanged.\n\n' +
      hoursReply() + '\n\n' + env.clientOrigin + '/login\nReply STOP to unsubscribe.',
  }
  return null
}
