import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const phone = '94770000000'
const secret = randomUUID()
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://localhost/unused',
  JWT_SECRET: randomUUID(),
  WHATSAPP_PROVIDER: '360dialog',
  WHATSAPP_MODE: 'sandbox',
  WHATSAPP_ENABLED: 'true',
  WHATSAPP_LIVE_SEND_ENABLED: 'false',
  WHATSAPP_TEMPLATES_ENABLED: 'true',
  DIALOG360_SANDBOX_RECIPIENT: '0770000000',
  DIALOG360_API_KEY: secret,
  DIALOG360_BSUID: '',
  DIALOG360_PRIOR_USAGE: '0',
  AI_ENABLED: 'false',
})
const { request, sandboxPayload, reserve, attempt, sandboxTemplate } = await import(
  '../src/agents/providers/dialog360Provider.js'
)
const { ingest, download } = await import('../src/agents/whatsapp.js')
const member = { optedAt: new Date(), inboundAt: new Date() }

test('sandbox authentication and fixed origin with no HTTP retries or secret errors', async (t) => {
  let calls = 0
  const responses = [200, 401, 403, 429, 500, 0]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://waba-sandbox.360dialog.io/v1/messages')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['D360-API-KEY'], secret)
    assert.equal(options.redirect, 'error')
    const status = responses[calls++]
    if (!status) throw Error('timeout')
    return Response.json({ messages: [{ id: 'a' }], detail: secret }, { status })
  })
  const post = () => request('messages', 'POST', sandboxPayload(phone, member, 'Hi'))
  assert.equal((await post()).messages[0].id, 'a')
  for (const reason of ['invalid-key', 'recipient-denied', 'quota', 'Uncertain 360dialog result', 'timeout'])
    await assert.rejects(post(), (e) => e.message === reason)
  assert.equal(calls, 6)
})
test('sandbox never redirects a different member or bypasses consent, media or window constraints', () => {
  assert.equal(sandboxPayload(phone, member, 'Hi').to, phone)
  assert.throws(() => sandboxPayload('94770000001', member, 'Hi'), /recipient-mismatch/)
  assert.throws(() => sandboxPayload(phone, { ...member, stoppedAt: new Date() }, 'Hi'), /no-consent/)
  assert.throws(() => sandboxPayload(phone, { optedAt: new Date() }, 'Hi'), /window-closed/)
  assert.throws(() => download('receipt'), /media-unsupported/)
  assert.throws(() => sandboxTemplate('globus_welcome', 'x'), /unsupported-template/)
  assert.equal(sandboxPayload(phone, { optedAt: new Date() }, 'Hi', 'disclaimer').type, 'template')
  assert.equal(sandboxTemplate('first_welcome_messsage', 'Sam').components[0].parameters[0].text, 'Sam')
  assert.equal(sandboxTemplate('interactive_template_sandbox').components.length, 2)
})
test('quota reservations prevent duplicate sends, bursts and request 26', async () => {
  const events = []
  const tx = {
    agentEvent: {
      count: ({ where }) =>
        events.filter(
          (e) =>
            e.action === where.action &&
            (!where.subject || e.subject === where.subject) &&
            (!where.created || e.recent),
        ).length,
      create: ({ data }) => events.push({ ...data, recent: true }),
    },
  }
  for (let i = 0; i < 5; i++) await reserve(tx, String(i))
  await assert.rejects(reserve(tx, '1'), /duplicate-attempt/)
  await assert.rejects(reserve(tx, '6'), /rate-limited/)
  for (let i = 0; i < 20; i++) events.push({ action: attempt })
  await assert.rejects(reserve(tx, '26'), /quota/)
})
test('webhook filters strangers, deduplicates text and statuses, records STOP, START and media fallback', async () => {
  const jobs = new Map(),
    profile = { ...member }
  const tx = {
    user: { findUnique: () => ({ id: 'm', role: 'MEMBER', createdAt: new Date(0) }) },
    agentMembership: { findUnique: () => profile, update: ({ data }) => Object.assign(profile, data) },
    agentEvent: { create: () => {} },
    agentJob: {
      findUnique: ({ where }) => jobs.get(where.key),
      upsert: ({ create }) => jobs.set(create.key, create),
    },
  }
  const hook = (messages, statuses = []) =>
    ingest(tx, { entry: [{ changes: [{ field: 'messages', value: { messages, statuses } }] }] })
  const message = {
    id: 'stop',
    from: phone,
    timestamp: Math.floor(Date.now() / 1000),
    text: { body: 'STOP' },
  }
  await hook([{ ...message, from: '94770000001' }])
  assert.equal(jobs.size, 0)
  await hook([message, message])
  assert.equal(jobs.size, 1)
  assert.ok(profile.stoppedAt)
  await hook([{ ...message, id: 'start', timestamp: message.timestamp + 1, text: { body: 'START' } }])
  assert.ok(profile.optedAt && !profile.stoppedAt)
  const status = { id: 'out', recipient_id: phone, status: 'delivered' }
  await hook([{ ...message, id: 'file', type: 'image', image: { id: 'abc' }, text: null }], [status, status])
  const records = Array.from(jobs.values())
  assert.equal(records.filter((j) => j.kind === 'status').length, 1)
  assert.ok(records.some((j) => j.kind === 'human'))
  assert.ok(records.some((j) => j.payload.unsupportedMedia))
})
