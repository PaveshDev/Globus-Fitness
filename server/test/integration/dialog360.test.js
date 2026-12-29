import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'

const local =
  process.env.NODE_ENV === 'test' &&
  process.env.DATABASE_URL &&
  new URL(process.env.DATABASE_URL).hostname === '127.0.0.1' &&
  new URL(process.env.DATABASE_URL).pathname === '/globus_agents_test'

test(
  '360dialog registration through authenticated Express, queue, transfer and callbacks',
  { skip: !local },
  async (t) => {
    const phone = '9475' + randomInt(1000000, 9999999)
    const hook = randomUUID()
    Object.assign(process.env, {
      WHATSAPP_PROVIDER: '360dialog',
      WHATSAPP_MODE: 'sandbox',
      WHATSAPP_ENABLED: 'true',
      DIALOG360_API_KEY: randomUUID(),
      DIALOG360_WEBHOOK_SECRET: hook,
      DIALOG360_SANDBOX_RECIPIENT: phone,
      DIALOG360_PRIOR_USAGE: '0',
      DIALOG360_BSUID: '',
      WHATSAPP_LIVE_SEND_ENABLED: 'false',
      PAYHERE_SANDBOX: 'true',
      AI_ENABLED: 'false',
      ENABLE_BACKGROUND_WORKERS: 'false',
      BANK_NAME: 'Mock bank',
      BANK_ACCOUNT_NAME: 'Test',
      BANK_ACCOUNT_NUMBER: '00000',
    })
    const { default: app } = await import('../../src/app.js')
    const { db } = await import('../../src/config/database.js')
    const { processOne } = await import('../../src/agents/worker.js')
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port + '/api'
    const http = globalThis.fetch
    const sent = []
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(url, 'https://waba-sandbox.360dialog.io/v1/messages')
      sent.push(JSON.parse(options.body))
      return Response.json({ messages: [{ id: 'mock-' + sent.length }] })
    })
    const post = (path, body, cookie = '') =>
      http(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'GlobusFitness', cookie },
        body: JSON.stringify(body),
      })
    const webhook = (value) =>
      post('/whatsapp/360dialog/webhook/' + hook, { entry: [{ changes: [{ field: 'messages', value }] }] })
    const register = async (number, whatsappConsent) => {
      const result = await post('/auth/register', {
        name: 'Test Person',
        nic: '99' + number.slice(1),
        phone: number,
        password: randomUUID() + 'A7a',
        whatsappConsent,
      })
      assert.equal(result.status, 201)
      return { ...(await result.json()).user, cookie: result.headers.get('set-cookie').split(';')[0] }
    }
    const drain = async () => {
      for (let i = 0; i < 35; i++) if (!(await processOne())) return
    }
    try {
      assert.equal((await post('/whatsapp/360dialog/webhook/bad', {})).status, 403)
      const incoming = {
        messages: [
          { id: randomUUID(), from: phone, timestamp: Math.floor(Date.now() / 1000), text: { body: 'Hi' } },
        ],
      }
      assert.equal((await webhook(incoming)).status, 200)
      await drain()
      assert.equal(sent.length, 0)
      const user = await register(phone, true)
      // Only a post-registration inbound opens the sandbox conversation window.
      await webhook({ messages: [{ from: phone, id: randomUUID(),
        timestamp: Math.floor(Date.now() / 1000), type: 'audio' }] })
      const admin = await register('9474' + phone.slice(4), false)
      await db.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } })
      await drain()
      assert.equal(sent.length, 1)
      assert.equal(sent[0].to, phone)
      assert.match(sent[0].text.body, /Mock bank/)
      const status = { statuses: [{ id: 'mock-1', recipient_id: phone, status: 'delivered' }] }
      for (let i = 0; i < 2; i++) assert.equal((await webhook(status)).status, 200)
      await drain()
      assert.equal((await db.agentJob.findUnique({ where: { remote: 'mock-1' } })).delivery, 'delivered')
      const admit = (confirmed) =>
        post(
          '/admin/members/' + user.id + '/admit',
          { method: 'transfer', reference: randomUUID(), confirmed },
          admin.cookie,
        )
      assert.equal((await admit(false)).status, 400)
      assert.equal((await admit(true)).status, 200)
      await drain()
      assert.equal(sent.length, 2)
      assert.match(sent[1].text.body, /Payment confirmed/)
      const other = '9473' + phone.slice(4)
      const walk = await post(
        '/admin/members/walk-in',
        {
          phone: other,
          nic: '99' + other.slice(1),
          name: 'Test walkin',
          cashCollected: true,
          whatsappConsent: true,
        },
        admin.cookie,
      )
      assert.equal(walk.status, 201)
      await drain()
      assert.equal(sent.length, 2)
      const unpaid = '9472' + phone.slice(4)
      const add = await post(
        '/admin/members/walk-in',
        {
          phone: unpaid,
          nic: '99' + unpaid.slice(1),
          name: 'Unpaid walkin',
          cashCollected: false,
          whatsappConsent: true,
        },
        admin.cookie,
      )
      assert.equal(add.status, 201)
      const added = (await add.json()).user
      const jobs = await db.agentJob.findMany({ where: { userId: added.id, kind: 'send' } })
      assert.deepEqual(
        jobs.map((j) => j.payload.type),
        ['welcome'],
      )
      assert.equal(await db.payment.count({ where: { userId: added.id } }), 0)
      await drain()
      assert.equal(sent.length, 2)
      assert.equal(
        (await post('/admin/agents/greeting', { body: 'Welcome {memberName}' }, admin.cookie)).status,
        200,
      )
      const dashboard = await http(base + '/admin/agents', { headers: { cookie: admin.cookie } })
      assert.equal(dashboard.status, 200)
      const data = await dashboard.json()
      assert.equal(data.whatsapp.used, 2)
      assert.equal(data.whatsapp.greeting, 'Welcome {memberName}')
      assert.ok(data.whatsapp.recent.some((j) => j.delivery === 'recipient-mismatch'))
      assert.ok(!JSON.stringify(data).includes(process.env.DIALOG360_API_KEY))
    } finally {
      server.close()
      await db.$disconnect()
    }
  },
)
