import { hasMembership } from '../services/memberAccess.js'
import { baileysPayload, sendText, retrieveMedia } from './providers/baileysProvider.js'
import { connection } from './providers/baileysConnection.js'
import { randomUUID } from 'node:crypto'
import { Router, raw } from 'express'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { cfg, recipients, baileys, dialog, hookReady, recipient, channel } from './config.js'
import { rateLimit } from '../middleware/security.js'
import { serializable } from '../services/admissionService.js'
import { account, audit, enqueue, profile, day, jobKey } from './supervisor.js'
import { hash } from './receipts.js'
import { normalizePhone } from '../validators/index.js'
import { queueVoice } from './voice.js'

const meta = (k) => process.env['WHATSAPP_' + k]
const equal = (a, b) =>
  typeof a === 'string' &&
  !!b &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))
export const signed = (body, signature, secret) =>
  !!secret && equal(signature, 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'))
import * as metaProvider from './providers/metaProvider.js'
import { matches, sandboxPayload, sendSandbox, Blocked } from './providers/dialog360Provider.js'

export const outgoing = (phone, member, type, body, choices, template) =>
  baileys
    ? baileysPayload(phone, member, body)
    : dialog
      ? sandboxPayload(phone, member, body, template)
      : metaProvider.outgoing(phone, member, type, body, choices)
export const send = (payload, key) =>
  baileys
    ? sendText(connection, payload, key)
    : dialog
      ? sendSandbox(payload, key)
      : metaProvider.send(payload)
export const download = (id, phone) => {
  if (baileys) return retrieveMedia(id, phone)
  if (dialog) throw new Blocked('media-unsupported')
  return metaProvider.download(id)
}

export const webhook = Router()
webhook.use(rateLimit(240, 60000))
webhook.get('/', (req, res) => {
  const q = req.query
  if (
    baileys ||
    dialog ||
    !cfg.WHATSAPP_ENABLED ||
    q['hub.mode'] !== 'subscribe' ||
    !equal(q['hub.verify_token'], meta('VERIFY_TOKEN')) ||
    typeof q['hub.challenge'] !== 'string'
  )
    return res.sendStatus(403)
  res.type('text/plain').send(q['hub.challenge'])
})
const parse = raw({ type: 'application/json', limit: '512kb', inflate: false })
export const sandboxHook = Router()
sandboxHook.post('/:secret', rateLimit(120, 60000), parse, async (req, res) => {
  // Sandbox documents an HTTPS URL only. This private URL is a capability, not a provider signature.
  if (
    !dialog ||
    !cfg.WHATSAPP_ENABLED ||
    !hookReady ||
    !equal(req.params.secret, process.env.DIALOG360_WEBHOOK_SECRET)
  )
    return res.sendStatus(403)
  return receive(req, res)
})
webhook.post('/', raw({ type: 'application/json', limit: '512kb', inflate: false }), async (req, res) => {
  if (
    !cfg.WHATSAPP_ENABLED ||
    baileys ||
    dialog ||
    !Buffer.isBuffer(req.body) ||
    !signed(req.body, req.get('x-hub-signature-256'), meta('APP_SECRET'))
  )
    return res.sendStatus(403)
  return receive(req, res)
})
async function receive(req, res) {
  let event
  try {
    event = JSON.parse(req.body.toString())
  } catch {
    return res.sendStatus(400)
  }
  if (
    (!dialog && event?.object !== 'whatsapp_business_account') ||
    !Array.isArray(event?.entry) ||
    event.entry.length > 20 ||
    event.entry.some(
      (e) =>
        !Array.isArray(e?.changes) ||
        e.changes.length > 50 ||
        e.changes.some(
          (c) =>
            !c ||
            ['messages', 'statuses'].some(
              (k) => c.value?.[k] != null && (!Array.isArray(c.value[k]) || c.value[k].length > 100),
            ),
        ),
    )
  )
    return res.sendStatus(400)
  await serializable((tx) => ingest(tx, event))
  res.sendStatus(200)
}
export async function ingest(tx, event) {
  for (const entry of event.entry) {
    if (!baileys && !dialog && entry.id !== meta('BUSINESS_ACCOUNT_ID')) continue
    for (const change of entry.changes || []) {
      const v = change.value
      if (!dialog && change.field === 'account_update') {
        await enqueue(tx, 0, 'account', hash(JSON.stringify(v)), null)
        continue
      }
      if (
        !v ||
        change.field !== 'messages' ||
        (!baileys && !dialog && v.metadata?.phone_number_id !== meta('PHONE_NUMBER_ID'))
      )
        continue
      for (const s of v.statuses || [])
        if (
          typeof s?.id === 'string' &&
          s.id.length <= 512 &&
          (!dialog || matches(s.recipient_id, s.recipient_user_id)) &&
          ['sent', 'delivered', 'read', 'failed'].includes(s.status) &&
          s.id
        )
          await enqueue(tx, 1, 'status', hash(s.id + s.status), null, { remote: s.id, status: s.status })
      for (const message of v.messages || []) {
        if (
          typeof message?.id !== 'string' ||
          message.id.length > 512 ||
          (dialog && !matches(message.from, message.from_user_id))
        )
          continue
        const phone = dialog ? recipient : normalizePhone(message.from)
        if (!phone || !message.id || (cfg.WHATSAPP_MODE === 'test' && !recipients.includes(phone))) continue
        // Leave non-member conversations entirely in the gym's WhatsApp inbox.
        const user = await tx.user.findUnique({ where: { phone }, select: { id: true, createdAt: true, role: true, staffMemberSince: true } })
        if (!hasMembership(user)) continue
        const id = hash(message.id)
        const timestamp = Number(message.timestamp) * 1000
        if (
          !Number.isFinite(timestamp) ||
          timestamp > Date.now() + 60000 ||
          timestamp < Date.now() - cfg.AI_RETENTION_DAYS * day
        )
          continue
        const key = jobKey('incoming', id)
        if (
          (await tx.agentJob.findUnique({ where: { key } })) ||
          (await tx.agentJob.findUnique({ where: { key: jobKey('human', key) } }))
        )
          continue
        if (dialog)
          await tx.agentEvent.create({
            data: {
              agent: 1,
              action: channel + '.inbound',
              subject: hash(phone),
              created: new Date(timestamp),
            },
          })
        const text = String(
          message.text?.body ||
            message.interactive?.button_reply?.id ||
            message.interactive?.list_reply?.id ||
            '',
        )
          .slice(0, 600)
          .trim()
        const media = message.image?.id || message.document?.id
        if (timestamp + 1000 < +(user.staffMemberSince ?? user.createdAt)) continue
        const where = account(user.id)
        const stop = /^(stop|unsubscribe|නවත්වන්න|நிறுத்து)$/i.test(text)
        const member = await profile(tx, user.id)
        if (member.inboundAt && timestamp < +member.inboundAt && !media && !stop) continue
        if (baileys && 'voice' in message) {
          await queueVoice(tx, member, id, timestamp, message.voice)
          continue
        }
        const start = /^start$/i.test(text)
        const inboundAt = new Date(Math.max(timestamp, Number(member.inboundAt)))
        await tx.agentMembership.update({
          where,
          data: {
            inboundAt,
            ...(stop
              ? { stoppedAt: new Date(), optedAt: null }
              : start && timestamp >= Number(member.stoppedAt)
                ? { optedAt: new Date(), stoppedAt: null }
                : {}),
          },
        })
        if (stop || start) await audit(tx, 1, stop ? 'opt-out' : 'opt-in', user.id)
        if (dialog && (media || ['image', 'document'].includes(message.type))) {
          await enqueue(tx, 1, 'human', key, user.id, {
            reason: 'Sandbox cannot download files. Request a website receipt.',
          })
        }
        await enqueue(
          tx,
          1,
          'incoming',
          id,
          user.id,
          dialog && (media || ['image', 'document'].includes(message.type))
            ? { unsupportedMedia: true }
            : media
              ? { media, source: randomUUID() }
              : {
                  text: stop
                    ? ''
                    : text
                        .replace(/\d{5,}[vVxX]?/g, '[redacted]')
                        .replace(/(?:password|secret|token|pin)\b.*/i, '[redacted]'),
                },
        )
      }
    }
  }
}
