import { db } from '../config/database.js'
import { admissionStatus } from '../services/admissionService.js'
import { baileys } from './config.js'
import { account, enqueue, guard, scope } from './supervisor.js'
import { connection } from './providers/baileysConnection.js'
import { eligible, pn, sendText } from './providers/baileysProvider.js'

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
  const self = group.participants.find(p =>
    (phone && [pn(p.phoneNumber), pn(p.id)].includes(phone)) ||
    (sock.user?.lid && p.id === sock.user.lid.replace(/:\d+@/, '@')))
  if (!self) return 'account-unconfirmed'
  return self.admin || group.memberAddMode ? 'can-add' : 'admin-required'
}

async function recipient(job) {
  if (!baileys || !job.userId || job.agent !== 7 || !job.key.startsWith(scope)) return
  await guard(db, 7)
  const member = await db.agentMembership.findUnique({
    where: account(job.userId), include: { user: { select: { phone: true, role: true } } },
  })
  if (!member?.optedAt || member.stoppedAt || member.optedAt > job.created ||
      !member.expiry || member.expiry <= new Date() || member.user.role !== 'MEMBER' ||
      !eligible(member.user.phone)) return
  const paid = await admissionStatus(job.userId)
  if (paid.status !== 'APPROVED' || paid.paymentId !== job.payload.paymentId) return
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
  const group = await linkedGroup(sock, id)
  if (!group) throw Error('Linked account cannot access group')
  if (group.participants.some(p => pn(p.phoneNumber) === phone || pn(p.id) === phone)) return 'already-joined'
  if (!connection.connected()) throw Error('Disconnected')
  if (await recipient(job) !== phone) return 'suppressed'
  const [result] = await sock.groupParticipantsUpdate(id, [phone + '@s.whatsapp.net'], 'add')
  const status = String(result?.status)
  if (status === '200') return 'added'
  if (status === '409') return 'already-joined'
  if (status !== '403') throw Error('Group add failed')
  // Use the normal outbound queue for rate limiting and duplicate protection.
  await enqueue(db, 7, 'send', 'group-invite:' + job.userId, job.userId, {
    type: 'group-invite', paymentId: job.payload.paymentId, groupId: id,
  })
  return 'invite-queued'
}

export async function inviteMember(job) {
  const phone = await recipient(job)
  if (!phone) return null
  const code = inviteCode()
  if (!code) throw Error('Group invite unavailable')
  const sock = await connection.ready()
  const group = await sock.groupGetInviteInfo(code)
  if (group.id !== job.payload.groupId) throw Error('Group changed')
  const body = '🏋️ *Globus Fitness Club*\n\nYour admission is confirmed! Join our members’ WhatsApp group for club updates.\n\nhttps://chat.whatsapp.com/' + code
  return sendText(connection, { phone, body }, job.key)
}
