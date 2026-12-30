import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

Object.assign(process.env, {
  DATABASE_URL: 'postgresql://localhost/unused', JWT_SECRET: randomUUID(),
  WHATSAPP_ENABLED: 'false', WHATSAPP_PROVIDER: 'meta', WHATSAPP_MODE: 'test',
  AI_ENABLED: 'true', AI_PRIVACY_REVIEWED: 'true', GROQ_FREE_PLAN_CONFIRMED: 'true',
  GROQ_API_KEY: randomUUID(), GROQ_BASE_URL: 'https://example.invalid',
})
const { transcribe, maxVoiceBytes, voiceModel } = await import('../src/agents/transcribe.js')
const { cfg } = await import('../src/agents/config.js')

// Synthetic Ogg pages with 20 ms Opus packets. No external audio or network.
function page(sequence, flags, packets, samples = 0) {
  const header = Buffer.alloc(27)
  header.write('OggS')
  header[5] = flags
  header.writeBigUInt64LE(BigInt(samples), 6)
  header.writeUInt32LE(sequence, 18)
  header[26] = packets.length
  return Buffer.concat([header, Buffer.from(packets.map(p => p.length)), ...packets])
}

function note(count = 50, end = count * 960, packet = Buffer.from([0xf8, 1, 2, 3, 4])) {
  const head = Buffer.alloc(19)
  head.write('OpusHead')
  head[8] = head[9] = 1
  const pages = [page(0, 2, [head]), page(1, 0, [Buffer.from('OpusTags')])]
  for (let i = 0; i < count; i += 50) {
    const n = Math.min(50, count - i)
    const final = i + n === count
    const packets = Array(n).fill(packet)
    pages.push(page(pages.length, final ? 4 : 0, packets, final ? end : (i + n) * 960))
  }
  return Buffer.concat(pages)
}

const confidence = { no_speech_prob: 0.02, avg_logprob: -0.2, compression_ratio: 1.1 }
// The SDK may also probe the runtime Response constructor through fetch('data:,').
const uploads = request => request.mock.calls.filter(call => String(call.arguments[0]) !== 'data:,')

test('a three-second silent Opus note is discarded before Whisper can invent speech', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request') })
  assert.equal(await transcribe(note(150, 144000, Buffer.from([0xf8, 0xff, 0xfe]))), null)
  assert.equal(request.mock.callCount(), 0)
})

test('transcribes up to one minute in the detected language with an anonymous upload', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({
    text: '  ஜிம்   எப்போது திறக்கும்? ', segments: [confidence],
  }))
  const audio = note(3000)
  assert.equal(await transcribe(audio), 'ஜிம் எப்போது திறக்கும்?')
  const [url, { body, signal }] = uploads(request)[0].arguments
  assert.match(String(url), /\/audio\/transcriptions$/)
  assert.ok(signal)
  assert.equal(body.get('file').name, 'note.wav')
  assert.equal(body.get('file').size, 44 + 60 * 32000)
  assert.equal(body.get('file').type, 'audio/wav')
  assert.equal(body.get('model'), voiceModel)
  assert.equal(body.get('response_format'), 'verbose_json')
  assert.equal(body.has('language'), false)
})

test('malformed, oversized, chained, overlong and deceptively timestamped data never leave the server', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request') })
  for (const audio of [null, Buffer.alloc(maxVoiceBytes + 1), Buffer.alloc(1024), note().subarray(0, -1),
    Buffer.concat([note(), note()]), note(3001), note(3100, 960), note(50, 2 ** 40)]) {
    assert.equal(await transcribe(audio), null)
  }
  for (const key of ['AI_ENABLED', 'AI_PRIVACY_REVIEWED']) {
    cfg[key] = false
    try { assert.equal(await transcribe(note()), null) } finally { cfg[key] = true }
  }
  assert.equal(request.mock.callCount(), 0)
})

test('silence, low confidence, repetition, missing metadata and service errors use fallback without retries', async t => {
  let response
  const request = t.mock.method(globalThis, 'fetch', async () => response)
  const failures = [
    ...[{ no_speech_prob: 0.9 }, { avg_logprob: -1.5 }, { compression_ratio: 3 }]
      .map(values => ({ text: 'hours', segments: [{ ...confidence, ...values }] })),
    { text: 'hours' }, { text: 'Thank you for watching!', segments: [confidence] },
    { text: '[Music]', segments: [confidence] }, { text: 'hi'.repeat(1000), segments: [confidence] },
  ]
  for (const result of failures) {
    response = Response.json(result)
    assert.equal(await transcribe(note()), null)
  }
  response = Response.json({}, { status: 429 })
  assert.equal(await transcribe(note()), null)
  assert.equal(uploads(request).length, failures.length + 1)
})
test('a short misdetected note uses one budgeted Tamil retry with a better transcript', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (_, init) => Response.json(
    init.body.get('language') === 'ta'
      ? { text: 'கண்டி ஜிம் ஓப்பன் பண்ணுறதா?', language: 'Tamil', segments: [confidence] }
      : { text: 'Can we give up on the radar?', language: 'English', segments: [{ ...confidence, avg_logprob: -0.97 }] }
  ))
  assert.equal(await transcribe(note(), undefined, async () => 'ta'), 'கண்டி ஜிம் ஓப்பன் பண்ணுறதா?')
  assert.equal(uploads(request).length, 2)
  assert.equal(uploads(request)[1].arguments[1].body.get('model'), 'whisper-large-v3')
})

test('accepts an empty final page and a recorder without an end marker', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ text: 'Open?', segments: [confidence] }))
  const audio = note()
  audio[audio.lastIndexOf('OggS') + 5] = 0
  assert.equal(await transcribe(audio), 'Open?')
  assert.equal(await transcribe(Buffer.concat([audio, page(3, 4, [])])), 'Open?')
})
