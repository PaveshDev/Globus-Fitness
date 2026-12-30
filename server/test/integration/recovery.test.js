import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'

const local = process.env.NODE_ENV === 'test' && process.env.DATABASE_URL &&
  new URL(process.env.DATABASE_URL).hostname === '127.0.0.1' &&
  new URL(process.env.DATABASE_URL).pathname === '/globus_agents_test'

test('member recovery, session revocation and verified phone changes', { skip: !local }, async t => {
  const phone = '94771000111', next = '94771000222', other = '94771000333'
  Object.assign(process.env, {
    WHATSAPP_PROVIDER: 'baileys', WHATSAPP_MODE: 'test', WHATSAPP_ENABLED: 'true',
    BAILEYS_TEST_RECIPIENTS: [phone, next, other].join(','), BAILEYS_SESSION_ID: randomUUID(),
    BAILEYS_SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    BAILEYS_MAX_MESSAGES_PER_MINUTE: '30', ENABLE_BACKGROUND_WORKERS: 'true', AI_ENABLED: 'false',
  })
  const { default: app } = await import('../../src/app.js')
  const { db } = await import('../../src/config/database.js')
  const { connection } = await import('../../src/agents/providers/baileysConnection.js')
  const { processOne } = await import('../../src/agents/worker.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const sent = []
  let online = true
  t.mock.method(connection, 'connected', () => online)
  t.mock.method(connection, 'ready', async () => ({
    sendMessage: async (jid, { text }) => {
      sent.push({ jid, text })
      return { key: { id: randomUUID() } }
    },
  }))
  const drain = async () => {
    for (let i = 0; i < 25 && await processOne(); i++) continue
  }
  const post = (path, body, cookie = '') => fetch('http://127.0.0.1:' + server.address().port + '/api/auth/' + path, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json', 'X-Requested-With': 'GlobusFitness' },
    body: JSON.stringify(body),
  })
  const secret = () => randomUUID() + 'aA1'
  const first = secret(), second = secret(), third = secret()
  const signup = number => post('register', { phone: number, name: 'Test Member', password: first, whatsappConsent: true })
  const cookie = response => response.headers.get('set-cookie').split(';')[0]
  const readCode = () => sent.at(-1).text.match(/\*(\d{6})\*/)[1]
  try {
    const registered = await signup(phone)
    const old = cookie(registered)
    const user = (await registered.json()).user
    assert.equal('nic' in user, false)
    const stranger = cookie(await signup(other))
    await drain()
    const before = sent.length
    const missing = await post('recovery/request', { phone: next })
    assert.equal(missing.status, 404)
    assert.match((await missing.json()).message, /No member account/)
    online = false
    assert.equal((await post('recovery/request', { phone })).status, 422)
    online = true
    await drain()
    assert.equal(sent.length, before)
    const { requestId } = await (await post('recovery/request', { phone })).json()
    const status = async () => (await (await post('recovery/status', { requestId })).json()).status
    assert.equal(await status(), 'pending')
    const retry = await post('recovery/request', { phone })
    assert.equal(retry.status, 429)
    assert.ok((await retry.json()).fields.retryAfter > 0)
    await drain()
    assert.equal(await status(), 'sent')
    assert.equal(sent.at(-1).jid, phone + '@s.whatsapp.net')
    const code = readCode()
    const wrong = code === '000000' ? '111111' : '000000'
    assert.equal((await post('recovery/verify', { requestId, code: wrong })).status, 400)
    assert.equal((await db.accountChallenge.findUnique({ where: { id: requestId } })).attempts, 1)
    const { token } = await (await post('recovery/verify', { requestId, code })).json()
    assert.ok(token)
    assert.equal((await post('recovery/verify', { requestId, code })).status, 400)
    assert.equal((await post('recovery/reset', { requestId, token, password: 'weak' })).status, 400)
    const reset = () => post('recovery/reset', { requestId, token, password: second })
    assert.deepEqual((await Promise.all([reset(), reset()])).map(r => r.status).sort(), [204, 400])
    assert.equal((await post('profile/name', { name: 'Expired' }, old)).status, 401)
    assert.equal((await post('login', { phone, password: first })).status, 401)
    await drain()
    assert.match(sent.at(-1).text, /password was changed/)
    const session = cookie(await post('login', { phone, password: second }))
    const renamed = await post('profile/name', { name: 'New Name', role: 'ADMIN', phone: other }, session)
    assert.deepEqual((await renamed.json()).user, { ...user, name: 'New Name' })
    const change = (number, currentPassword) => post('profile/phone/request', { phone: number, currentPassword }, session)
    assert.equal((await change(next, first)).status, 400)
    assert.equal((await change(other, second)).status, 409)
    const pending = await (await change(next, second)).json()
    await drain()
    assert.equal(sent.at(-1).jid, next + '@s.whatsapp.net')
    const data = { ...pending, code: readCode() }
    assert.equal((await post('profile/phone/verify', data, stranger)).status, 400)
    assert.equal((await post('recovery/verify', data)).status, 400)
    const result = await post('profile/phone/verify', data, session)
    assert.deepEqual((await result.json()).user, { ...user, name: 'New Name', phone: next })
    await drain()
    assert.match(sent.at(-1).text, /Welcome back/)
    assert.equal(sent.at(-1).jid, next + '@s.whatsapp.net')
    assert.equal((await post('profile/password', { currentPassword: second, password: third }, session)).status, 204)
    assert.equal((await post('login', { phone: next, password: third })).status, 200)
    await drain()
    for (const password of [first, second, third]) assert.ok(!JSON.stringify(sent).includes(password))
    const limited = await (await post('recovery/request', { phone: other })).json()
    await drain()
    const valid = readCode()
    for (let i = 0; i < 5; i++) {
      assert.equal((await post('recovery/verify', { ...limited, code: valid === '111111' ? '222222' : '111111' })).status, 400)
    }
    assert.equal((await post('recovery/verify', { ...limited, code: valid })).status, 400)
    await db.accountChallenge.update({ where: { id: limited.requestId }, data: { attempts: 0, expiresAt: new Date(0) } })
    assert.equal((await post('recovery/verify', { ...limited, code: valid })).status, 400)
  } finally {
    server.close()
    await db.$disconnect()
  }
})
