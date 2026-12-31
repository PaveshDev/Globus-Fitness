import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { db } from '../../src/config/database.js'
import { env } from '../../src/config/env.js'
import { hashPassword } from '../../src/utils/index.js'
import app from '../../src/app.js'

const url = new URL(env.databaseUrl)
const local = process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.pathname === '/globus_agents_test'
test('walk-in cashier can only create members and record confirmed cash', { skip: !local }, async t => {
  const password = randomUUID() + 'Aa1'
  const suffix = randomInt(1000000, 9999999)
  const phone = '9477' + suffix
  const desk = await db.user.create({ data: {
    name: 'Test cashier', role: 'WALK_IN', phone: '9476' + suffix, passwordHash: await hashPassword(password),
  } })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const passId = randomUUID()
  t.after(async () => {
    server.close()
    const where = { user: { phone } }
    const member = await db.user.findUnique({ where: { phone } })
    if (member) {
      await db.agentJob.deleteMany({ where: { userId: member.id } })
      await db.agentEvent.deleteMany({ where: { OR: [{ subject: member.id }, { actor: desk.id }] } })
    }
    await db.dayPassSale.deleteMany({ where: { id: passId } })
    await db.admissionApproval.deleteMany({ where: { payment: where } })
    await db.receipt.deleteMany({ where: { payment: where } })
    await db.payment.deleteMany({ where })
    await db.user.deleteMany({ where: { phone: { in: [phone, desk.phone] } } })
    await db.$disconnect()
  })
  let cookie = ''
  const call = (path, body) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    headers: { 'X-Requested-With': 'GlobusFitness', 'Content-Type': 'application/json', Cookie: cookie },
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
  const login = await call('auth/login', { phone: desk.phone, password })
  assert.equal(login.status, 200)
  cookie = login.headers.get('set-cookie').split(';')[0]
  for (const path of ['admin/members', 'admin/payments', 'admin/overview', 'admin/admissions',
    'admin/cash', 'admin/agents/slips', 'uploads/' + randomUUID(), 'payments/options'])
    assert.equal((await call(path)).status, 403, path)
  assert.equal((await call('admin/members/' + randomUUID() + '/admit', { method: 'transfer' })).status, 403)
  const created = await call('admin/members/walk-in', { name: 'Test walk in', phone, role: 'ADMIN', cashCollected: false })
  assert.equal(created.status, 201)
  assert.equal((await created.json()).user.role, 'MEMBER')
  const record = (planId, amountMinor, confirmed = true, idempotencyKey = randomUUID()) =>
    call('admin/members/cash', { planId, amountMinor, phone, confirmed, idempotencyKey })
  assert.equal((await record('day-pass', 15000, true, passId)).status, 201)
  assert.equal((await record('admission', 250000, false)).status, 400)
  assert.equal((await record('admission', 250000)).status, 201)
  assert.equal((await record('admission', 250000)).status, 409)
  assert.equal((await record('monthly', 250000)).status, 409)
  assert.equal((await record('monthly', 300000)).status, 201)
  assert.equal((await record('monthly', 300000)).status, 409)
  await db.user.update({ where: { id: desk.id }, data: { role: 'ADMIN' } })
  const report = await call('admin/cash')
  assert.equal(report.status, 200)
  const { entries } = await report.json()
  assert.deepEqual(entries.filter(e => e.operator === desk.id).map(e => e.kind).sort(), ['admission', 'day-pass', 'monthly'])
  assert.equal((await call('admin/cash?date=2026-02-30')).status, 400)
  assert.equal(await db.payment.count({ where: { user: { phone }, status: 'PAID' } }), 2)
})
