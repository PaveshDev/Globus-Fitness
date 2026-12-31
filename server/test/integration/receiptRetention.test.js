import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { db } from '../../src/config/database.js'
import { env } from '../../src/config/env.js'
import { sandbox } from '../../src/agents/config.js'
import { expireReceiptFiles, receiptDay, retentionCutoff } from '../../src/agents/receiptRetention.js'

test('receipt cleanup changes months at Colombo midnight, including January and leap years', () => {
  const april = new Date('2028-03-31T18:30:00Z')
  assert.equal(receiptDay(april), '2028-04-01')
  assert.equal(retentionCutoff(april).toISOString(), '2028-03-31T18:30:00.000Z')
  assert.equal(retentionCutoff(new Date(+april - 1)).toISOString(), '2028-02-29T18:30:00.000Z')
  assert.equal(retentionCutoff(new Date('2027-01-01T00:00Z')).toISOString(), '2026-12-31T18:30:00.000Z')
})

const url = new URL(env.databaseUrl)
const local = process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.pathname === '/globus_agents_test'
test('expire only older reviewed transfer files and keep duplicate checks', { skip: !local }, async t => {
  const user = await db.user.create({ data: {
    phone: '9477' + randomInt(1000000, 9999999), name: 'Retention test', passwordHash: randomUUID(),
  } })
  t.after(async () => {
    await db.receipt.deleteMany({ where: { payment: { userId: user.id } } })
    await db.payment.deleteMany({ where: { userId: user.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  })
  const now = new Date('2028-04-12T00:00Z')
  const cutoff = retentionCutoff(now)
  const old = new Date(+cutoff - 1)
  for (const [status, createdAt, reviewed, mode, expire] of [
    ['PAID', old, true, sandbox, true],
    ['FAILED', old, true, sandbox, true],
    ['PENDING', old, false, sandbox, false],
    ['PENDING', new Date('2027-12-01T00:00Z'), false, sandbox, false],
    ['FAILED', old, false, sandbox, false],
    ['PENDING', old, true, sandbox, false],
    ['PAID', old, false, sandbox, false],
    ['CHARGEDBACK', old, true, sandbox, false],
    ['PAID', old, true, !sandbox, false],
    ['PAID', cutoff, true, sandbox, false],
    ['PAID', now, true, sandbox, false],
  ]) {
    const id = randomUUID()
    const digest = randomUUID()
    const billingAddress = '/api/uploads/' + id
    await db.payment.create({ data: {
      id, userId: user.id, planId: 'admission', description: 'Test', amountMinor: 250000,
      status, createdAt, sandbox: mode, provider: 'BANK_TRANSFER', idempotencyKey: randomUUID(),
      billingName: user.name, billingEmail: '', billingAddress, billingCity: '',
      receipt: { create: { digest, bytes: Buffer.from('test'), reference: id, reviewedAt: reviewed ? now : null } },
    } })
    assert.equal(await expireReceiptFiles(now), expire ? 1 : 0)
    const row = await db.receipt.findUniqueOrThrow({ where: { digest }, include: { payment: true } })
    assert.equal(row.payment.status, status)
    assert.equal(row.reference, id)
    assert.equal(row.bytes === null, expire)
    assert.equal(row.payment.billingAddress, expire ? 'Receipt file expired' : billingAddress)
  }
  assert.equal(await expireReceiptFiles(now), 0)
})
