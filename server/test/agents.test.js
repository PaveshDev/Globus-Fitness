import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
process.env.DATABASE_URL = 'postgresql://localhost/unused'
process.env.JWT_SECRET = randomUUID()
Object.assign(process.env, {
  AI_ENABLED: 'false',
  WHATSAPP_ENABLED: 'false',
  WHATSAPP_MODE: 'test',
  WHATSAPP_TEST_RECIPIENTS: '94770000000',
})
const { period, day } = await import('../src/agents/supervisor.js')
const { validateFile, validateExtraction, render } = await import('../src/agents/receipts.js')
const { fallback, reply } = await import('../src/agents/concierge.js')
const { dueForRenewal } = await import('../src/agents/worker.js')
const { cfg, models } = await import('../src/agents/config.js')
const { provider, receiptSchema } = await import('../src/agents/provider.js')
const { outgoing, send } = await import('../src/agents/whatsapp.js')
test('30 days and early renewal retain paid time, calendar months clamp in Colombo', () => {
  const date = new Date('2026-01-31T01:00:00Z')
  const first = period(date, null, 1)
  assert.equal(+first.expiry, +date + 30 * day)
  assert.equal(+first.remind, +date + 27 * day)
  const next = period(date, first.expiry, 1)
  assert.equal(+next.expiry, +date + 60 * day)
  assert.equal(period(date, null, 3, 'calendar').expiry.toISOString(), '2026-04-30T01:00:00.000Z')
  assert.equal(period(date, null, 12, 'fixed').expiry - date, 365 * day)
  assert.equal(dueForRenewal(first.expiry, new Date(+first.remind + 5399999)), false)
  assert.ok(dueForRenewal(first.expiry, new Date(+first.remind + 5400000)))
})
for (const [text, language, intent] of [
  ['When do you open?', 'en', 'hours'],
  ['විවෘත වේලාව', 'si', 'hours'],
  ['சேர்க்கைக் கட்டணம்', 'ta', 'admission'],
  ['fee eka kiyada', 'singlish', 'admission'],
]) {
  test('Local language fallback ' + language, () => {
    const result = fallback(text)
    assert.equal(result.language, language)
    assert.equal(result.intent, intent)
    assert.match(reply(result), intent === 'hours' ? /06:00/ : /2,500/)
  })
}
function mock(answer) {
  const calls = [],
    logs = []
  const client = {
    models: { list: async () => ({ data: Object.values(models).map((id) => ({ id })) }) },
    chat: {
      completions: {
        create: async (input) => {
          calls.push(input)
          if (answer instanceof Error) throw answer
          return { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { total_tokens: 90 } }
        },
      },
    },
  }
  return {
    calls,
    logs,
    api: provider({
      client,
      enabled: true,
      book: async () => ({ id: 'ticket' }),
      record: async (_, data) => logs.push(data),
      sleep: async () => {},
    }),
  }
}
test('Groq conversation uses bounded intents and monitored tokens', async () => {
  const m = mock({ intent: 'hours', language: 'si', escalate: false })
  assert.equal((await m.api.converse('open?', Array(50).fill('hours'))).language, 'si')
  assert.equal(m.calls[0].model, models.text)
  assert.equal(m.logs[0].tokens, 90)
  assert.equal(JSON.parse(m.calls[0].messages[1].content).previousIntents.length, cfg.AI_CONTEXT_LIMIT)
  assert.equal(await mock({ intent: 'approve' }).api.converse('approve', []), null)
})
test('mocked synthetic vision, malformed input, mismatched currency and quota fallback', async () => {
  const data = {
    bank: 'Test bank',
    reference: 'SYN123',
    currency: 'LKR',
    date: '2026-01-01',
    sender: null,
    status: 'successful',
    time: null,
    amount: 2500,
    warnings: [],
    uncertain: false,
  }
  const m = mock(data)
  const bytes = createCanvas(20, 20).toBuffer('image/png')
  assert.throws(() => validateFile(bytes, 'application/pdf'))
  const image = await render(validateFile(bytes, 'image/png'))
  const input = [
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } },
  ]
  assert.deepEqual(await m.api.extract(input), data)
  assert.equal(m.calls[0].model, models.vision)
  assert.deepEqual(validateExtraction(data, 250000), [])
  assert.ok(validateExtraction({ ...data, currency: 'USD' }, 250000).length)
  assert.equal(receiptSchema.safeParse({ ...data, amount: 'wrong' }).success, false)
  const limited = mock(Object.assign(Error(), { status: 429 }))
  assert.equal(await limited.api.extract(input), null)
  assert.equal(limited.calls.length, 1)
  assert.ok(validateExtraction(null, 250000).length)
})
test('WhatsApp test allowlist, opt-out, service window and delivery failure', async (t) => {
  cfg.WHATSAPP_ENABLED = true
  const p = { optedAt: new Date(), inboundAt: new Date() }
  const phone = '94770000000'
  assert.equal(outgoing('94771111111', p, 'reply', 'x'), null)
  assert.equal(outgoing(phone, { ...p, stoppedAt: new Date() }, 'reply', 'x'), null)
  assert.equal(outgoing(phone, { ...p, inboundAt: null }, 'reply', 'x'), null)
  const payload = outgoing(phone, p, 'reply', 'ok')
  assert.equal(payload.type, 'text')
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }))
  await assert.rejects(send(payload))
})
test('single-page PDF renders locally, damaged PDF fails closed', async () => {
  const header = '%PDF-1.4\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]
  let pdf = header,
    xref = 'xref\n0 5\n0000000000 65535 f \n'
  for (const [i, obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  }
  pdf += xref + 'trailer\n<< /Root 1 0 R /Size 5 >>\nstartxref\n' + pdf.length + '\n%%EOF'
  const jpeg = await render(validateFile(Buffer.from(pdf), 'application/pdf'))
  assert.ok(jpeg?.length)
  assert.equal(await render({ mime: 'application/pdf', bytes: Buffer.from(header) }), null)
})
