import { cfg, bsuid, recipient, dialog, dialogReady } from '../config.js'
import { serializable } from '../../services/admissionService.js'
import { normalizePhone } from '../../validators/index.js'

export const base = 'https://waba-sandbox.360dialog.io'
export const limit = 25
export const attempt = '360dialog.attempt'
export const exhausted = '360dialog.exhausted'
export const matches = (phone, id) =>
  !!recipient && (bsuid ? id === bsuid : normalizePhone(phone) === recipient)
export class Blocked extends Error {}

export function sandboxTemplate(name, value) {
  let components = []
  if (name === 'first_welcome_messsage' && value)
    components = [{ type: 'body', parameters: [{ type: 'text', text: value }] }]
  else if (name === 'interactive_template_sandbox')
    components = [0, 1].map((index) => ({
      type: 'button',
      sub_type: 'quick_reply',
      index,
      parameters: [{ type: 'payload', payload: Buffer.from('option' + index).toString('base64') }],
    }))
  else if (name !== 'disclaimer') throw new Blocked('unsupported-template')
  return { name, language: { code: 'en' }, components }
}

export function sandboxPayload(phone, member, body, template) {
  if (!dialog || !cfg.WHATSAPP_ENABLED || !dialogReady) throw new Blocked('disabled')
  if (!member.optedAt || member.stoppedAt) throw new Blocked('no-consent')
  if (phone !== recipient) throw new Blocked('recipient-mismatch')
  const target = bsuid ? { recipient: bsuid } : { to: phone }
  const common = { messaging_product: 'whatsapp', ...target }
  if (template) {
    if (!cfg.WHATSAPP_TEMPLATES_ENABLED) throw new Blocked('templates-disabled')
    return { ...common, type: 'template', template: sandboxTemplate(template, body) }
  }
  if (!member.inboundAt || Date.now() - member.inboundAt >= 86340000) throw new Blocked('window-closed')
  if (!body?.trim() || body.length > 4096) throw new Blocked('invalid-text')
  return { ...common, type: 'text', text: { body } }
}

// Commit a reservation before the network call. Even rejected and ambiguous requests consume budget.
export async function reserve(tx, key) {
  const where = { action: attempt }
  if (await tx.agentEvent.count({ where: { ...where, subject: key } })) throw new Blocked('duplicate-attempt')
  if (
    (await tx.agentEvent.count({ where: { action: exhausted } })) ||
    (await tx.agentEvent.count({ where })) + cfg.DIALOG360_PRIOR_USAGE >= limit
  )
    throw new Blocked('quota')
  if (
    (await tx.agentEvent.count({ where: { ...where, created: { gt: new Date(Date.now() - 60000) } } })) >= 5
  )
    throw new Blocked('rate-limited')
  await tx.agentEvent.create({ data: { agent: 1, action: attempt, subject: key } })
}

export async function request(path, method = 'GET', body) {
  if (!dialog || !process.env.DIALOG360_API_KEY || !['messages', 'configs/webhook'].includes(path))
    throw new Blocked('configuration')
  const response = await fetch(base + '/v1/' + path, {
    method,
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
    headers: { 'D360-API-KEY': process.env.DIALOG360_API_KEY, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (response.status >= 400 && response.status < 500 && response.status !== 408)
    throw new Blocked(
      { 401: 'invalid-key', 403: 'recipient-denied', 429: 'quota' }[response.status] || 'rejected',
    )
  if (!response.ok) throw Error('Uncertain 360dialog result')
  return response.json()
}

export async function sendSandbox(payload, jobKey) {
  if (
    !jobKey ||
    !dialogReady ||
    !cfg.WHATSAPP_ENABLED ||
    (bsuid ? payload.recipient !== bsuid || payload.to : payload.to !== recipient || payload.recipient)
  )
    throw new Blocked('recipient-mismatch')
  await serializable((tx) => reserve(tx, jobKey))
  try {
    const result = await request('messages', 'POST', payload)
    const id = result.messages?.[0]?.id
    if (typeof id !== 'string' || !id) throw Error('Missing message ID')
    return id
  } catch (error) {
    if (error instanceof Blocked && error.message === 'quota')
      await serializable((tx) => tx.agentEvent.create({ data: { agent: 1, action: exhausted } }))
    throw error
  }
}
