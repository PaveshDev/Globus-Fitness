import { hasMembership } from '../../services/memberAccess.js'
import { downloadContentFromMessage, jidDecode, WAMessageStatus } from 'baileys'
import { timingSafeEqual } from 'node:crypto'
import { baileys, cfg, recipients, channel } from '../config.js'
import { normalizePhone } from '../../validators/index.js'
import { hash, maxBytes, validateFile } from '../receipts.js'
import { Blocked } from './dialog360Provider.js'
import { seal, unseal } from './baileysSessionStore.js'
import { admissionStatus, serializable } from '../../services/admissionService.js'
import { enqueue, scope, account } from '../supervisor.js'
import { recoveryAgent, securityMessage } from '../accountRecovery.js'
import { coachingAllowed } from '../fitness.js'
import { encodeVoice } from '../voice.js'

export const eligible = (phone) =>
  baileys &&
  cfg.WHATSAPP_ENABLED &&
  !!phone &&
  normalizePhone(phone) === phone &&
  (cfg.WHATSAPP_MODE === 'test'
    ? recipients.includes(phone)
    : cfg.WHATSAPP_LIVE_SEND_ENABLED && process.env.NODE_ENV === 'production')

export function baileysPayload(phone, member, body) {
  if (!eligible(phone)) throw new Blocked('recipient-ineligible')
  if (!member.optedAt || member.stoppedAt) throw new Blocked('no-consent')
  if (!body?.trim() || body.length > 4096) throw new Blocked('invalid-text')
  return { phone, body }
}

export function pn(jid) {
  const part = typeof jid === 'string' && jidDecode(jid)
  return part?.server === 's.whatsapp.net' && /^94[1-9]\d{8}$/.test(part.user) ? part.user : ''
}
export async function identify(sock, key) {
  const jid = key?.remoteJid
  if (typeof jid !== 'string' || key.participant) return ''
  const part = jidDecode(jid)
  if (part?.server === 's.whatsapp.net') return pn(jid)
  if (part?.server !== 'lid' || !/^\d+$/.test(part.user)) return ''
  const alt = pn(key.remoteJidAlt)
  const mapped = pn(await sock.signalRepository?.lidMapping?.getPNForLID(part.user + '@lid'))
  if (alt && mapped && mapped !== alt) return ''
  return mapped || alt
}
export function encodeMedia(m, phone) {
  const file = m.imageMessage || m.documentMessage
  const size = Number(file?.fileLength)
  if (
    !file ||
    !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype) ||
    !Number.isSafeInteger(size) ||
    size < 24 ||
    size > maxBytes ||
    file.mediaKey?.length !== 32 ||
    file.fileSha256?.length !== 32 ||
    !/^\/[a-zA-Z0-9]/.test(file.directPath) ||
    file.directPath.length > 4096
  )
    return null
  const { directPath, mediaKey, mimetype, fileSha256 } = file
  return seal(
    { directPath, mediaKey, mimetype, fileSha256, size, type: m.imageMessage ? 'image' : 'document' },
    channel + ':media:' + phone,
  ).toString('base64')
}
export async function retrieveMedia(envelope, phone, download = downloadContentFromMessage) {
  if (!eligible(phone)) throw new Blocked('recipient-ineligible')
  const f = unseal(Buffer.from(envelope, 'base64'), channel + ':media:' + phone)
  const stream = await download({ directPath: f.directPath, mediaKey: f.mediaKey }, f.type, {
    options: { signal: AbortSignal.timeout(cfg.BAILEYS_MESSAGE_TIMEOUT_MS), redirect: 'error' },
  })
  const chunks = []
  let length = 0
  for await (const chunk of stream) {
    length += chunk.length
    if (length > maxBytes || length > f.size) throw Error('Oversize media')
    chunks.push(chunk)
  }
  const file = validateFile(Buffer.concat(chunks), f.mimetype)
  if (length !== f.size || !timingSafeEqual(Buffer.from(file.digest, 'hex'), f.fileSha256))
    throw Error('Media mismatch')
  return file
}
export async function incomingEvent(sock, msg, since) {
  const key = msg?.key
  const timestamp = Number(msg?.messageTimestamp)
  if (
    !key?.id ||
    key.fromMe !== false ||
    !Number.isFinite(timestamp) ||
    timestamp * 1000 < since - 1000 ||
    timestamp * 1000 > Date.now() + 60000 ||
    msg.messageStubType != null
  )
    return
  const from = await identify(sock, key)
  if (!eligible(from) || from === pn(sock.user?.id)) return
  const m = msg.message
  if (!m) return
  const id = hash(from + ':' + key.id)
  const body = m.conversation || m.extendedTextMessage?.text
  if (typeof body === 'string' && body.trim()) return { id, from, timestamp, text: { body } }
  const audio = m.audioMessage || m.ephemeralMessage?.message?.audioMessage
  if (audio?.ptt === true && !audio.viewOnce)
    return { id, from, timestamp, voice: encodeVoice(audio, from) }
  if (m.imageMessage || m.documentMessage) {
    const media = encodeMedia(m, from)
    if (media) return { id, from, timestamp, document: { id: media } }
  }
}

export async function receiveBatch(sock, event, since) {
  if (event.type !== 'notify' || event.requestId) return
  const { ingest } = await import('../whatsapp.js')
  for (const msg of event.messages) {
    const message = await incomingEvent(sock, msg, since)
    if (!message) continue
    await serializable((tx) =>
      ingest(tx, { entry: [{ changes: [{ field: 'messages', value: { messages: [message] } }] }] }),
    )
  }
}
const statuses = new Map([
  [WAMessageStatus.SERVER_ACK, 'sent'],
  [WAMessageStatus.DELIVERY_ACK, 'delivered'],
  [WAMessageStatus.READ, 'read'],
  [WAMessageStatus.ERROR, 'failed'],
])
export const remoteId = (phone, id) => hash(scope + phone + ':' + id)
export async function receipts(sock, events) {
  for (const { key, update, receipt } of events) {
    if (!key?.fromMe || !key.id) continue
    const status = receipt?.readTimestamp
      ? 'read'
      : receipt?.receiptTimestamp
        ? 'delivered'
        : statuses.get(update?.status)
    if (!status) continue
    const phone = await identify(sock, key)
    if (!eligible(phone)) continue
    const remote = remoteId(phone, key.id)
    await serializable(async tx => {
      const user = await tx.user.findUnique({ where: { phone }, select: { role: true, staffMemberSince: true } })
      if (hasMembership(user))
        await enqueue(tx, 1, 'status', hash(remote + status), null, { remote, status })
    })
  }
}

export async function sendText(manager, payload, key) {
  const sock = await manager.ready()
  const reserved = await serializable(async (tx) => {
    const job = await tx.agentJob.findUnique({ where: { key } })
    if (!job?.userId || !key.startsWith(scope + 'send:') || job.state !== 'running')
      throw new Blocked('inactive-job')
    const security = job.agent === recoveryAgent
    let member = await tx.agentMembership.findUnique({
      where: account(job.userId),
      include: { user: { select: { phone: true, role: true, staffMemberSince: true } } },
    })
    // Legacy accounts can request verification even without a messaging profile.
    if (!member && security) member = {
      user: await tx.user.findUnique({ where: { id: job.userId }, select: { phone: true, role: true, staffMemberSince: true } }),
    }
    const staffWelcome = security && job.payload.type === 'staff-welcome'
    if (staffWelcome ? member?.user?.role !== 'WALK_IN' : !hasMembership(member?.user)) throw new Blocked('recipient-changed')
    if (job.payload.type === 'group-invite') {
      const paid = await admissionStatus(job.userId, tx)
      const active = job.payload.complimentary
        ? paid.status === 'COMPLIMENTARY' && paid.since.toISOString() === job.payload.complimentary
        : paid.status === 'APPROVED' && paid.paymentId === job.payload.paymentId && member.expiry > new Date()
      if (job.agent !== 7 || !active || member.phase === 'SUSPICIOUS_REVIEW' ||
          !await tx.agentEvent.count({ where: { agent: 7, subject: job.userId, action: scope + 'group.opted-in' } }))
        throw new Blocked('membership-changed')
    }
    if (job.payload.intent === 'fitness' && !await coachingAllowed(tx, member)) throw new Blocked('membership-changed')
    const message = security ? await securityMessage(tx, job, member) : payload
    if (!message || !eligible(message.phone)) throw new Blocked('recipient-ineligible')
    if (message.phone === pn(sock.user?.id)) throw new Blocked('self')
    if (!security && (!member.optedAt || member.stoppedAt || member.optedAt > job.created || member.user.phone !== message.phone))
      throw new Blocked('recipient-changed')
    const action = scope + 'attempt'
    if (await tx.agentEvent.count({ where: { action, subject: key } })) throw new Blocked('duplicate-attempt')
    if (
      (await tx.agentEvent.count({ where: { action, created: { gte: new Date(Date.now() - 60000) } } })) >=
      cfg.BAILEYS_MAX_MESSAGES_PER_MINUTE
    )
      throw new Blocked('rate-limited')
    const reservation = await tx.agentEvent.create({ data: { agent: job.agent, action, subject: key } })
    return { reservation, message }
  })
  const { reservation, message: { phone, body } } = reserved
  const jid = phone + '@s.whatsapp.net'
  if (!manager.connected()) {
    await serializable((tx) =>
      tx.agentEvent.update({ where: { id: reservation.id }, data: { action: scope + 'aborted' } }),
    )
    throw new Blocked('disconnected')
  }
  const signal = AbortSignal.timeout(cfg.BAILEYS_MESSAGE_TIMEOUT_MS)
  const sent = await Promise.race([
    sock.sendMessage(jid, { text: body, linkPreview: null }),
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(Error('Uncertain send')), { once: true }),
    ),
  ])
  if (!sent?.key?.id) throw Error('Uncertain send')
  return remoteId(phone, sent.key.id)
}
