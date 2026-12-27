import { randomUUID } from 'node:crypto'
import { Router, raw } from 'express'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { cfg, recipients, sandbox } from './config.js'
import { rateLimit } from '../middleware/security.js'
import { serializable } from '../services/admissionService.js'
import { account, audit, enqueue, profile, day } from './supervisor.js'
import { hash, maxBytes, validateFile } from './receipts.js'
import { normalizePhone } from '../validators/index.js'

const meta = (k) => process.env['WHATSAPP_' + k]
const equal = (a, b) =>
  typeof a === 'string' &&
  !!b &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))
export const signed = (body, signature, secret) =>
  !!secret && equal(signature, 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'))
export const allowed = (phone) =>
  cfg.WHATSAPP_ENABLED &&
  (cfg.WHATSAPP_MODE === 'test'
    ? recipients.includes(phone)
    : cfg.WHATSAPP_LIVE_SEND_ENABLED && !sandbox && process.env.NODE_ENV === 'production')
export const webhook = Router()
webhook.use(rateLimit(240, 60000))
webhook.get('/', (req, res) => {
  const q = req.query
  if (
    !cfg.WHATSAPP_ENABLED ||
    q['hub.mode'] !== 'subscribe' ||
    !equal(q['hub.verify_token'], meta('VERIFY_TOKEN')) ||
    typeof q['hub.challenge'] !== 'string'
  )
    return res.sendStatus(403)
  res.type('text/plain').send(q['hub.challenge'])
})
webhook.post('/', raw({ type: 'application/json', limit: '512kb', inflate: false }), async (req, res) => {
  if (
    !cfg.WHATSAPP_ENABLED ||
    !Buffer.isBuffer(req.body) ||
    !signed(req.body, req.get('x-hub-signature-256'), meta('APP_SECRET'))
  )
    return res.sendStatus(403)
  let event
  try {
    event = JSON.parse(req.body.toString())
  } catch {
    return res.sendStatus(400)
  }
  if (event?.object !== 'whatsapp_business_account' || !Array.isArray(event.entry)) return res.sendStatus(400)
  await serializable(async (tx) => {
    for (const entry of event.entry) {
      if (entry.id !== meta('BUSINESS_ACCOUNT_ID')) continue
      for (const change of entry.changes || []) {
        const v = change.value
        if (change.field === 'account_update') {
          await enqueue(tx, 0, 'account', hash(JSON.stringify(v)), null)
          continue
        }
        if (change.field !== 'messages' || v?.metadata?.phone_number_id !== meta('PHONE_NUMBER_ID')) continue
        for (const s of v.statuses || [])
          if (['sent', 'delivered', 'read', 'failed'].includes(s.status) && s.id)
            await enqueue(tx, 1, 'status', hash(s.id + s.status), null, { remote: s.id, status: s.status })
        for (const message of v.messages || []) {
          const phone = normalizePhone(message.from)
          if (!phone || !message.id || (cfg.WHATSAPP_MODE === 'test' && !recipients.includes(phone))) continue
          const id = hash(message.id)
          const user = await tx.user.findUnique({ where: { phone }, select: { id: true, createdAt: true } })
          if (!user) {
            await enqueue(tx, 1, 'human', id, null, { reason: 'Unregistered sender', phone })
            continue
          }
          const text = (
            message.text?.body ||
            message.interactive?.button_reply?.id ||
            message.interactive?.list_reply?.id ||
            ''
          )
            .slice(0, 600)
            .trim()
          const media = message.image?.id || message.document?.id
          const timestamp = Number(message.timestamp) * 1000
          if (
            !Number.isFinite(timestamp) ||
            timestamp > Date.now() + 60000 ||
            timestamp < Date.now() - cfg.AI_RETENTION_DAYS * day
          )
            continue
          if (timestamp + 1000 < +user.createdAt) continue
          const where = account(user.id)
          const stop = /^(stop|unsubscribe|නවත්වන්න|நிறுத்து)$/i.test(text)
          const member = await profile(tx, user.id)
          if (member.inboundAt && timestamp < +member.inboundAt && !media && !stop) continue
          const key = [sandbox, 'incoming', id].join(':')
          if (await tx.agentJob.findUnique({ where: { key } })) continue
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
          await enqueue(
            tx,
            1,
            'incoming',
            id,
            user.id,
            media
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
  })
  res.sendStatus(200)
})

const graph = (path) => 'https://graph.facebook.com/' + meta('GRAPH_API_VERSION') + '/' + path
async function call(url, body) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { Authorization: 'Bearer ' + meta('ACCESS_TOKEN'), 'Content-Type': 'application/json' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) throw Error('Meta request failed')
  return response
}
export async function download(id) {
  if (!/^\d+$/.test(id)) throw Error('Invalid media')
  const info = await await call(graph(id + '?phone_number_id=' + meta('PHONE_NUMBER_ID'))).then((r) => r.json())
  const url = new URL(info.url)
  if (url.protocol !== 'https:' || url.hostname !== 'lookaside.fbsbx.com' || info.file_size > maxBytes)
    throw Error('Invalid media')
  const chunks = []
  let size = 0
  for await (const chunk of (await call(url)).body) {
    size += chunk.length
    if (size > maxBytes) throw Error('Media too large')
    chunks.push(chunk)
  }
  return validateFile(Buffer.concat(chunks), info.mime_type)
}
export function outgoing(phone, member, type, body, choices) {
  if (!allowed(phone) || !member.optedAt || member.stoppedAt) return null
  const common = { messaging_product: 'whatsapp', to: phone }
  if (member.inboundAt && Date.now() - new Date(member.inboundAt) < day - 60000) {
    if (choices)
      return {
        ...common,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: body },
          action: { button: 'Choose plan', sections: [{ rows: choices }] },
        },
      }
    return { ...common, type: 'text', text: { body } }
  }
  if (
    !cfg.WHATSAPP_TEMPLATES_ENABLED ||
    ![
      'welcome',
      'ack',
      'approval',
      'selection',
      'activation',
      'expiry',
      'renewal',
      'overdue',
      'rejected',
    ].includes(type)
  )
    return null
  return {
    ...common,
    type: 'template',
    template: {
      name: 'globus_' + type,
      language: { code: 'en_US' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: body.replace(/\s+/g, ' ') }] }],
    },
  }
}
export async function send(payload) {
  const result = await (await call(graph(meta('PHONE_NUMBER_ID') + '/messages'), payload)).json()
  if (!result.messages?.[0]?.id) throw Error('Unconfirmed delivery')
  return result.messages[0].id
}
