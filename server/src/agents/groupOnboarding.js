import { hasMembership } from '../services/memberAccess.js'
import { db } from '../config/database.js'
import { admissionStatus } from '../services/admissionService.js'
import { baileys } from './config.js'
import { account, enqueue, guard, scope } from './supervisor.js'
import { connection } from './providers/baileysConnection.js'
import { eligible, pn, sendText } from './providers/baileysProvider.js'
import { createHash } from 'node:crypto'
import { jidNormalizedUser } from 'baileys'

const linkFingerprint = code => createHash('sha256').update(code).digest('hex')

function inviteCode() {
  return /^https:\/\/chat\.whatsapp\.com\/([\w-]{16,64})\/?(?:\?[^#]*)?$/
    .exec(process.env.WHATSAPP_GROUP_INVITE_URL?.trim())?.[1]
}

export const groupConfigured = () => baileys && Boolean(inviteCode())

async function linkedGroup(sock, id) {
  try {
    return await sock.groupMetadata(id)
  } catch (error) {
    if (error?.output?.statusCode !== 500) throw error
    // Some linked devices fail the interactive query. Only use the exact invite target.
    const groups = await sock.groupFetchAllParticipating()
    if (!groups[id]) return null
    return groups[id]
  }
}

// WhatsApp can identify participants by phone or by a separate linked ID.
// Resolve only the intended recipient, never fetch phone numbers for the roster.
async function participant(sock, group, phone, knownLid) {
  const members = group?.participants
  if (!members?.length) return
  const direct = phone && members.find(p => pn(p.phoneNumber) === phone || pn(p.id) === phone)
  if (direct) return direct
  let lid = knownLid
  if (!lid && phone && members.some(p => p.id?.endsWith('@lid') || p.lid)) {
    try {
      lid = await sock.signalRepository?.lidMapping?.getLIDForPN(phone + '@s.whatsapp.net')
    } catch {
      // WhatsApp still enforces membership when a mapping cannot be resolved.
    }
  }
  if (!lid?.endsWith('@lid')) return
  const target = jidNormalizedUser(lid)
  if (!target) return
  return members.find(p => [p.id, p.lid].some(id => id && jidNormalizedUser(id) === target))
}

// Check the linked account's access without recording the group ID or its roster.
export async function checkGroupAccess(sock) {
  const code = inviteCode()
  if (!code) return 'missing-link'
  let group
  let stage = 'invite'
  try {
    const { id } = await sock.groupGetInviteInfo(code)
    if (!id?.endsWith('@g.us')) return 'invalid-link'
    stage = 'metadata'
    group = await linkedGroup(sock, id)
    if (!group) return 'group-not-listed'
  } catch (error) {
    const status = error?.output?.statusCode
    return stage + '-' + (Number.isInteger(status) ? status : 'unavailable')
  }
  const phone = pn(sock.user?.id)
  const self = await participant(sock, group, phone, sock.user?.lid)
  if (!self) return 'account-unconfirmed'
  return self.admin || group.memberAddMode ? 'can-add' : 'admin-required'
}

async function recipient(job) {
  if (!baileys || !job.userId || job.agent !== 7 || !job.key.startsWith(scope)) return
  await guard(db, 7)
  const member = await db.agentMembership.findUnique({
    where: account(job.userId), include: { user: { select: { phone: true, role: true, staffMemberSince: true } } },
  })
  if (!member?.optedAt || member.stoppedAt || member.optedAt > job.created ||
      (!member.complimentarySince && (!member.expiry || member.expiry <= new Date())) || member.phase === 'SUSPICIOUS_REVIEW' ||
      !hasMembership(member.user) ||
      !eligible(member.user.phone)) return
  const paid = await admissionStatus(job.userId)
  if (job.payload.complimentary) {
    if (paid.status !== 'COMPLIMENTARY' || paid.since.toISOString() !== job.payload.complimentary) return
  } else if (paid.status !== 'APPROVED' || paid.paymentId !== job.payload.paymentId) return
  const consent = await db.agentEvent.findFirst({
    where: { agent: 7, subject: job.userId, action: scope + 'group.opted-in' },
  })
  if (consent) return member.user.phone
}

export async function onboard(job) {
  const phone = await recipient(job)
  if (!phone) return 'suppressed'
  const code = inviteCode()
  if (!code) throw Error('Group invite unavailable')
  const sock = await connection.ready()
  if (phone === pn(sock.user?.id)) return 'suppressed'
  const { id } = await sock.groupGetInviteInfo(code)
  if (!id?.endsWith('@g.us')) throw Error('Invalid group')
  // Reconcile a previous attempt if WhatsApp dropped the acknowledgement.
  const group = await linkedGroup(sock, id).catch(() => null)
  if (await participant(sock, group, phone)) return 'already-joined'
  if (group && connection.connected()) {
    if (await recipient(job) !== phone) return 'suppressed'
    // A private add may be blocked by group permissions, privacy or a full group.
    // A lost response can also mean the add succeeded. Check before inviting.
    try {
      const [result] = await sock.groupParticipantsUpdate(id, [phone + '@s.whatsapp.net'], 'add')
      const status = String(result?.status)
      if (status === '200') return 'added'
      if (status === '409') return 'already-joined'
    } catch {
      if (connection.connected() && await participant(sock, await linkedGroup(sock, id).catch(() => null), phone))
        return 'already-joined'
    }
  }
  // A valid invite can still work when the linked account cannot read the roster.
  // Never persist the private link or retry an already queued invitation.
  if (await recipient(job) !== phone) return 'suppressed'
  await enqueue(db, 7, 'send', 'group-invite:' + job.userId + (job.payload.complimentary || ''), job.userId, {
    type: 'group-invite', ...job.payload, groupId: id, linkHash: linkFingerprint(code),
  })
  return 'invite-queued'
}

export async function inviteMember(job) {
  const phone = await recipient(job)
  if (!phone) return null
  const code = inviteCode()
  if (!code) throw Error('Group invite unavailable')
  const sock = await connection.ready()
  if (job.payload.linkHash) {
    if (linkFingerprint(code) !== job.payload.linkHash) throw Error('Group link changed')
  } else {
    const group = await sock.groupGetInviteInfo(code)
    if (group.id !== job.payload.groupId) throw Error('Group changed')
  }
  // The member may have joined manually while this invitation waited in the queue.
  const roster = await linkedGroup(sock, job.payload.groupId).catch(() => null)
  if (await participant(sock, roster, phone)) return null
  const body = '🏋️ *Globus Fitness Club*\n\nYour membership is active! Join our members’ WhatsApp group for club updates.\n\nhttps://chat.whatsapp.com/' + code
  return sendText(connection, { phone, body }, job.key)
}
