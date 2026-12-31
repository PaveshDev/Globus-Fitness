import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createCanvas } from '@napi-rs/canvas'

const local =
  process.env.NODE_ENV === 'test' &&
  process.env.DATABASE_URL &&
  new URL(process.env.DATABASE_URL).hostname === '127.0.0.1' &&
  new URL(process.env.DATABASE_URL).pathname === '/globus_agents_test'
test('Agent lifecycle on disposable PostgreSQL', { skip: !local }, async (t) => {
  const phone = '9477' + randomInt(1000000, 9999999)
  Object.assign(process.env, {
    AI_ENABLED: 'false',
    WHATSAPP_PROVIDER: 'meta', WHATSAPP_MODE: 'test',
    WHATSAPP_ENABLED: 'true',
    WHATSAPP_TEST_RECIPIENTS: phone,
    WHATSAPP_ACCESS_TOKEN: randomUUID(),
    WHATSAPP_PHONE_NUMBER_ID: '111',
    WHATSAPP_BUSINESS_ACCOUNT_ID: '222',
    WHATSAPP_APP_SECRET: randomUUID(),
    WHATSAPP_VERIFY_TOKEN: randomUUID(),
    WHATSAPP_GRAPH_API_VERSION: 'v23.0',
    PAYHERE_SANDBOX: 'true',
  })
  const { default: app } = await import('../../src/app.js')
  const { db } = await import('../../src/config/database.js')
  const { cfg } = await import('../../src/agents/config.js')
  const { sweep, processOne, schedule } = await import('../../src/agents/worker.js')
  const { day, account } = await import('../../src/agents/supervisor.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, opts) =>
    String(url).startsWith(base) ? realFetch(url, opts) : Response.json({ messages: [{ id: randomUUID() }] }),
  )
  const users = []
  async function post(path, body, cookie = '') {
    return fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'GlobusFitness', cookie },
      body: JSON.stringify(body),
    })
  }
  async function register(number, whatsappConsent = false, password = randomUUID() + 'A7a') {
    const res = await post('/auth/register', {
      phone: number,
      name: 'Synthetic member',
      nic: '99' + number.slice(1),
      password,
      whatsappConsent,
    })
    assert.equal(res.status, 201)
    const { user } = await res.json()
    users.push(user.id)
    return { ...user, cookie: res.headers.get('set-cookie').split(';')[0] }
  }
  try {
    const user = await register(phone, true)
    const adminPassword = randomUUID() + 'A7a'
    const admin = await register('9476' + phone.slice(4), false, adminPassword)
    await db.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } })
    const member = () => db.agentMembership.findUnique({ where: account(user.id) })
    const action = (name, body, who = admin) => post('/admin/agents/' + name, body, who.cookie)
    const select = () => post('/payments/select-plan', { planId: 'monthly', amountMinor: 300000 }, user.cookie)
    await t.test('consented welcome, admission gate and admin boundary', async () => {
      assert.equal(await db.agentJob.count({ where: { userId: user.id, kind: 'send' } }), 1)
      assert.equal((await select()).status, 403)
      assert.equal((await action('pause', { id: 0 }, user)).status, 403)
    })
    await t.test('signed WhatsApp incoming message and deduplication', async () => {
      const body = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '222',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '111' },
                  messages: [
                    {
                      id: randomUUID(),
                      from: phone,
                      timestamp: Math.floor(Date.now() / 1000),
                      text: { body: 'open?' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      const hook = (sig) =>
        fetch(base + '/webhooks/whatsapp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
          body,
        })
      const sig = 'sha256=' + createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(body).digest('hex')
      assert.equal((await hook('bad')).status, 403)
      for (let i = 0; i < 2; i++) assert.equal((await hook(sig)).status, 200)
      assert.equal(await db.agentJob.count({ where: { userId: user.id, kind: 'incoming' } }), 1)
      for (let i = 0; i < 12 && (await processOne()); i++) {
        /* drain */
      }
      assert.equal(await db.agentJob.count({ where: { userId: user.id, kind: 'context' } }), 1)
    })
    let size = 1
    const file = () => {
      const canvas = createCanvas(32, 32)
      canvas.getContext('2d').fillRect(0, 0, size++, 12)
      return canvas.toDataURL('image/png')
    }
    async function upload(planId, fileData, reference = randomUUID()) {
      const res = await post('/payments/bank-transfer', { planId, fileData, reference, amountMinor: 300000 }, user.cookie)
      assert.equal(res.status, 201)
      return (await res.json()).payment.id
    }
    const approve = (id) => action('approve', { id, confirmed: true, reference: randomUUID() })
    const proof = file()
    const id = await upload('admission', proof)
    await t.test('manual receipt verification, duplicates, protected originals', async () => {
      assert.equal((await member()).phase, 'ADMISSION_PENDING_VERIFICATION')
      assert.equal((await fetch(base + '/uploads/' + id)).status, 401)
      const slips = cookie => fetch(base + '/admin/agents/slips?id=' + id, { headers: { cookie } })
      assert.equal((await slips(user.cookie)).status, 403)
      const pending = await (await slips(admin.cookie)).json()
      assert.equal(pending.total, 1)
      assert.equal(pending.queue[0].id, id)
      assert.ok(pending.queue[0].receipt.mime)
      assert.equal((await fetch(base + '/uploads/' + id, { headers: { cookie: admin.cookie } })).status, 200)
      const createdAt = new Date(Date.now() - day)
      await db.user.update({ where: { id: user.id }, data: { createdAt } })
      cfg.ENABLE_DESTRUCTIVE_CLEANUP = true
      cfg.CLEANUP_DRY_RUN = false
      await sweep(2, new Date(+createdAt + 2 * day))
      assert.equal((await member()).phase, 'ADMISSION_PENDING_VERIFICATION')
      cfg.CLEANUP_DRY_RUN = true
      const { ai } = await import('../../src/agents/provider.js')
      const { extract } = await import('../../src/agents/receipts.js')
      const mock = t.mock.method(ai, 'extract', async () => ({
        reference: 'SYN8402', sender: 'Test Sender', bank: 'Sample Bank', amount: 2500,
        currency: 'LKR', date: '2026-01-02', time: '10:15', status: 'Successful', warnings: [], uncertain: false,
      }))
      const saved = { ...cfg }
      try {
        cfg.AI_ENABLED = true
        cfg.AI_ALLOW_REAL_RECEIPTS = false
        await extract(id)
        assert.equal(mock.mock.callCount(), 0)
        cfg.AI_PRIVACY_REVIEWED = true
        cfg.AI_ALLOW_REAL_RECEIPTS = true
        await extract(id)
        assert.equal(mock.mock.callCount(), 1)
        const row = await db.receipt.findUnique({ where: { paymentId: id }, include: { payment: true } })
        assert.equal(row.extraction.reference, 'SYN8402')
        assert.equal(row.payment.status, 'PENDING')
        assert.equal(row.reviewedAt, null)
      } finally {
        Object.assign(cfg, saved)
        mock.mock.restore()
      }
      const decideAndRemove = () => action('approve', { id, reference: randomUUID(), confirmed: true, removeFile: true })
      assert.equal((await decideAndRemove()).status, 409)
      await db.payment.update({ where: { id }, data: { createdAt: new Date(Date.now() - 45 * day) } })
      const older = await (await fetch(base + '/admin/agents/slips?older=1', { headers: { cookie: admin.cookie } })).json()
      assert.ok(older.olderCount > 0)
      assert.ok(older.queue.find(item => item.id === id)?.olderFile)
      assert.equal((await action('approve', { id, confirmed: true, removeFile: true })).status, 409)
      assert.equal((await fetch(base + '/uploads/' + id, { headers: { cookie: admin.cookie } })).status, 200)
      assert.equal((await decideAndRemove()).status, 200)
      assert.equal((await decideAndRemove()).status, 409)
      assert.equal((await fetch(base + '/uploads/' + id, { headers: { cookie: admin.cookie } })).status, 404)
      assert.equal(+(await member()).start, +createdAt)
      assert.equal(+(await member()).expiry, +createdAt + 30 * day)
      assert.equal((await member()).phase, 'ADMISSION_APPROVED')
      assert.equal((await select()).status, 200)
      const duplicate = await upload('monthly', proof)
      assert.equal((await member()).phase, 'SUSPICIOUS_REVIEW')
      assert.equal((await approve(duplicate)).status, 409)
      assert.equal((await action('reject', { id: duplicate })).status, 200)
    })
    await t.test('overdue escalation preserves coverage, activation and reminder deduplication', async () => {
      const before = await member()
      await sweep(6, new Date(Date.now() + 8 * day))
      assert.equal((await member()).phase, 'PLAN_PAYMENT_OVERDUE')
      const payment = await upload('monthly', file())
      await db.plan.update({ where: { id: 'monthly' }, data: { amountMinor: 335000 } })
      try {
        assert.equal((await approve(payment)).status, 200)
        assert.equal((await db.payment.findUnique({ where: { id: payment } })).amountMinor, 300000)
      } finally {
        await db.plan.update({ where: { id: 'monthly' }, data: { amountMinor: 300000 } })
      }
      assert.equal((await approve(payment)).status, 409)
      const after = await member()
      assert.equal(after.phase, 'ACTIVE_MEMBER')
      assert.equal(after.expiry - before.expiry, 30 * day)
      for (let i = 0; i < 2; i++) await sweep(5, new Date(after.expiry - 2 * day))
      assert.equal(
        await db.agentJob.count({ where: { userId: user.id, key: { contains: 'send:renewal:' } } }),
        1,
      )
    })
    await t.test('submitted admission proof survives the deadline and later rejection', async () => {
      const applicant = await register('9474' + phone.slice(4), true)
      const submitted = await post('/payments/bank-transfer', {
        planId: 'admission', fileData: file(), reference: randomUUID(),
      }, applicant.cookie)
      assert.equal(submitted.status, 201)
      const paymentId = (await submitted.json()).payment.id
      cfg.ENABLE_DESTRUCTIVE_CLEANUP = true
      cfg.CLEANUP_DRY_RUN = false
      for (const rejected of [false, true]) {
        if (rejected) assert.equal((await action('reject', { id: paymentId })).status, 200)
        await sweep(2, new Date(Date.now() + 3 * day))
        assert.ok(await db.user.findUnique({ where: { id: applicant.id } }))
        assert.ok(await db.receipt.findUnique({ where: { paymentId } }))
      }
      cfg.CLEANUP_DRY_RUN = true
    })
    await t.test('watchdog dry-run then cleanup only eligible records', async () => {
      const unpaid = await register('9475' + phone.slice(4))
      const future = new Date(+new Date(unpaid.createdAt) + 2 * day)
      await sweep(2, future)
      assert.ok(await db.user.findUnique({ where: { id: unpaid.id } }))
      cfg.ENABLE_DESTRUCTIVE_CLEANUP = true
      cfg.CLEANUP_DRY_RUN = false
      await sweep(2, new Date(+future - 1))
      assert.ok(await db.user.findUnique({ where: { id: unpaid.id } }))
      await schedule(future)
      assert.equal(await db.session.count({ where: { userId: unpaid.id } }), 0)
      assert.equal(await db.agentJob.count({ where: { userId: unpaid.id } }), 0)
      assert.equal(await db.agentMembership.count({ where: { userId: unpaid.id } }), 0)
      assert.equal((await fetch(base + '/auth/me', { headers: { cookie: unpaid.cookie } })).status, 401)
      assert.ok(await db.user.findUnique({ where: { id: admin.id } }))
      assert.ok(await register('9475' + phone.slice(4)))
      assert.equal(await db.user.findUnique({ where: { id: unpaid.id } }), null)
      assert.ok(await member())
    })
    await t.test('admin credentials survive expired sessions and long-term unpaid cleanup', async () => {
      await db.session.updateMany({ where: { userId: admin.id }, data: { expiresAt: new Date(0) } })
      const expired = await fetch(base + '/auth/me', { headers: { cookie: admin.cookie } })
      assert.equal(expired.status, 401)
      cfg.ENABLE_DESTRUCTIVE_CLEANUP = true
      cfg.CLEANUP_DRY_RUN = false
      await sweep(2, new Date(Date.now() + 3650 * day))
      const login = await post('/auth/login', { phone: admin.phone, password: adminPassword })
      assert.equal(login.status, 200)
      const { user: signedIn } = await login.json()
      assert.equal(signedIn.id, admin.id)
      assert.equal(signedIn.role, 'ADMIN')
    })
  } finally {
    server.close()
    await db.agentJob.deleteMany({ where: { userId: { in: users } } })
    await db.receipt.deleteMany({ where: { payment: { userId: { in: users } } } })
    await db.payment.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.$disconnect()
  }
})
