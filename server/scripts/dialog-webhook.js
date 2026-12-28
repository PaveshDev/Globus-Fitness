import { dialog, hookReady } from '../src/agents/config.js'
import { request } from '../src/agents/providers/dialog360Provider.js'

try {
  const url = new URL(process.env.DIALOG360_WEBHOOK_URL)
  if (
    !dialog ||
    !hookReady ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/api/whatsapp/360dialog/webhook'
  )
    throw Error()
  url.pathname += '/' + process.env.DIALOG360_WEBHOOK_SECRET
  if (process.argv.includes('--register')) await request('configs/webhook', 'POST', { url: url.href })
  const result = await request('configs/webhook')
  if ((result.url ?? result.webhook?.url) !== url.href) throw Error()
  console.log('Sandbox callback matches local configuration.')
} catch {
  console.error('Unable to verify callback. Check the sandbox key, public HTTPS URL and private path secret.')
  process.exitCode = 1
}
