import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { db } from '../../src/config/database.js'
import { env } from '../../src/config/env.js'
import { deskPassword } from '../../src/agents/accountRecovery.js'
import { hashPassword } from '../../src/utils/index.js'
import app from '../../src/app.js'

const url = new URL(env.databaseUrl)
const local = process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.pathname === '/globus_agents_test'
test('walk-in cashier can only create members and record confirmed cash', { skip: !local }, async t => {
  const password = randomUUID() + 'Aa1'
  const suffix = randomInt(1000000, 9999999)
  const phone = '9477' + suffix
  const firstPhone = '9475' + suffix
  const desk = await db.user.create({ data: {
    name: 'Test cashier', role: 'WALK_IN', phone: '9476' + suffix, passwordHash: await hashPassword(password),
  } })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const passId = randomUUID()
  t.after(async () => {
    server.close()
    const where = { user: { phone: { in: [phone, firstPhone] } } }
    for (const member of await db.user.findMany({ where: { phone: { in: [phone, firstPhone] } } })) {
      await db.agentJob.deleteMany({ where: { userId: member.id } })
      await db.agentEvent.deleteMany({ where: { OR: [{ subject: member.id }, { actor: desk.id }] } })
    }
    await db.dayPassSale.deleteMany({ where: { id: passId } })
    await db.admissionApproval.deleteMany({ where: { payment: where } })
    await db.receipt.deleteMany({ where: { payment: where } })
    await db.payment.deleteMany({ where })
    await db.user.deleteMany({ where: { phone: { in: [phone, firstPhone, desk.phone] } } })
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
  assert.equal((await call('admin/fees', {})).status, 403)
  const first = await call('admin/members/walk-in', {
    name: 'First login', phone: firstPhone, cashCollected: true, whatsappConsent: true, password,
  })
  assert.equal(first.status, 201)
  const firstId = (await first.json()).user.id
  const challenge = await db.accountChallenge.findFirstOrThrow({ where: { userId: firstId, purpose: 'walk-in' } })
  const temporary = deskPassword(challenge)
  const staffCookie = cookie
  const signIn = async value => {
    const response = await call('auth/login', { phone: firstPhone, password: value })
    assert.equal(response.status, 200)
    cookie = response.headers.get('set-cookie').split(';')[0]
    return (await response.json()).user
  }
  await signIn(password)
  const otherSession = cookie
  // Reissue a pending invitation in the isolated fixture to test session isolation.
  await db.accountChallenge.create({ data: challenge })
  const signedIn = await signIn(temporary)
  const setupCookie = cookie
  assert.equal((await (await call('auth/me')).json()).user.firstLogin, true)
  assert.equal((await call('auth/profile/password', { firstLogin: true, password: temporary })).status, 400)
  const nextPassword = randomUUID() + 'Ab1'
  const setup = () => call('auth/profile/password', { password: nextPassword, firstLogin: true })
  cookie = otherSession
  assert.equal((await setup()).status, 400)
  cookie = setupCookie
  const grant = { id: challenge.id }
  await db.accountChallenge.update({ where: grant, data: { expiresAt: new Date(0) } })
  assert.equal((await setup()).status, 400)
  await db.accountChallenge.update({ where: grant, data: { expiresAt: new Date(Date.now() + 60000) } })
  assert.equal((await setup()).status, 204)
  assert.equal(signedIn.firstLogin, true)
  assert.ok(!(await (await call('auth/me')).json()).user.firstLogin)
  assert.equal((await setup()).status, 400)
  assert.equal((await call('auth/login', { phone: firstPhone, password: temporary })).status, 401)
  assert.equal((await call('auth/login', { phone: firstPhone, password })).status, 401)
  assert.ok(!(await signIn(nextPassword)).firstLogin)
  cookie = staffCookie
  const created = await call('admin/members/walk-in', { name: 'Test walk in', phone, role: 'ADMIN', cashCollected: false })
  assert.equal(created.status, 201)
  const member = (await created.json()).user
  assert.equal(member.role, 'MEMBER')
  const lookup = value => call('admin/members/lookup', { phone: value })
  assert.equal((await lookup('077')).status, 400)
  assert.deepEqual((await (await lookup(desk.phone)).json()).matches, [])
  const partial = await (await lookup('0' + phone.slice(2, 9))).json()
  assert.equal(partial.complete, false)
  assert.ok(partial.matches.some(row => row.id === member.id))
  const exact = await (await lookup('+' + phone)).json()
  assert.deepEqual(exact.matches, [{ id: member.id, phone, name: member.name }])
  assert.equal((await call('admin/members/cash', {
    planId: 'admission', memberId: firstId, amountMinor: 250000, phone, confirmed: true, idempotencyKey: randomUUID(),
  })).status, 409)
  const record = (planId, amountMinor, confirmed = true, idempotencyKey = randomUUID()) =>
    call('admin/members/cash', { planId, memberId: member.id, amountMinor, phone, confirmed, idempotencyKey })
  assert.equal((await record('day-pass', 15000, true, passId)).status, 201)
  assert.equal((await record('admission', 250000, false)).status, 400)
  assert.equal((await record('admission', 250000)).status, 201)
  assert.equal((await record('admission', 250000)).status, 409)
  assert.equal((await record('monthly', 250000)).status, 409)
  assert.equal((await record('monthly', 300000)).status, 201)
  assert.equal((await record('monthly', 300000)).status, 409)
  const coverageRequest = { memberId: desk.id, phone: desk.phone, coverage: 'complimentary', previousCoverage: 'staff', adminPassword: password }
  assert.equal((await call('admin/staff', coverageRequest)).status, 403)
  await db.user.update({ where: { id: desk.id }, data: { role: 'ADMIN' } })
  const report = await call('admin/cash')
  assert.equal(report.status, 200)
  const { entries } = await report.json()
  assert.deepEqual(entries.filter(e => e.operator === desk.id && e.phone !== firstPhone).map(e => e.kind).sort(), ['admission', 'day-pass', 'monthly'])
  assert.equal((await call('admin/cash?date=2026-02-30')).status, 400)
  assert.equal(await db.payment.count({ where: { user: { phone }, status: 'PAID' } }), 2)

  const colleague = await db.user.create({ data: {
    name: 'Second cashier', role: 'WALK_IN', phone: '9474' + suffix, passwordHash: await hashPassword(password),
  } })
  try {
    const request = { ...coverageRequest, memberId: colleague.id, phone: colleague.phone }
    const adminCookie = cookie
    const colleagueLogin = await call('auth/login', { phone: colleague.phone, password })
    assert.equal(colleagueLogin.status, 200)
    const options = async () => {
      cookie = colleagueLogin.headers.get('set-cookie').split(';')[0]
      const response = await call('payments/options')
      cookie = adminCookie
      assert.equal(response.status, 200)
      return response.json()
    }
    assert.equal((await call('admin/staff', request)).status, 200)
    const free = await options()
    assert.equal(free.admission.status, 'COMPLIMENTARY')
    assert.deepEqual(free.plans, [])
    assert.equal((await call('admin/staff', request)).status, 409)
    assert.equal((await call('admin/staff', { ...request, coverage: 'regular', previousCoverage: 'complimentary' })).status, 200)
    assert.equal((await options()).admission.status, 'PAYMENT_REQUIRED')
    assert.equal(await db.payment.count({ where: { userId: colleague.id } }), 0)
  } finally {
    await db.agentJob.deleteMany({ where: { userId: colleague.id } })
    await db.agentEvent.deleteMany({ where: { subject: colleague.id } })
    await db.user.delete({ where: { id: colleague.id } })
  }
})
