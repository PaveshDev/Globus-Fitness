import { cfg, recipients, sandbox } from '../config.js'
import { day } from '../supervisor.js'
import { maxBytes, validateFile } from '../receipts.js'
const meta = (k) => process.env['WHATSAPP_' + k]
export const allowed = (phone) =>
  cfg.WHATSAPP_ENABLED &&
  (cfg.WHATSAPP_MODE === 'test'
    ? recipients.includes(phone)
    : cfg.WHATSAPP_LIVE_SEND_ENABLED && !sandbox && process.env.NODE_ENV === 'production')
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
  const info = await await call(graph(id + '?phone_number_id=' + meta('PHONE_NUMBER_ID'))).then((r) =>
    r.json(),
  )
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
