import Groq, { toFile } from 'groq-sdk'
import { OpusDecoder } from 'opus-decoder'
import { cfg } from './config.js'

export const voiceModel = 'whisper-large-v3-turbo'
export const retryModel = 'whisper-large-v3'
export const maxVoiceBytes = 2 * 1024 * 1024
export const maxVoiceSeconds = 60

// RFC 6716 §3.1. Count decoded samples even when a sender understates the
// duration in WhatsApp or forges the final Ogg granule position.
function packetSamples(packet) {
  const mode = packet[0] >> 3
  const frame = mode < 12 ? [480, 960, 1920, 2880][mode & 3]
    : mode < 16 ? [480, 960][mode & 1] : 120 << (mode & 3)
  const count = [1, 2, 2, packet[1] & 63][packet[0] & 3]
  return frame * count
}

// WhatsApp encoders differ in page boundaries, padding and final timestamps.
// Count complete Opus packets independently of the sender's declared duration.
function frames(audio) {
  if (!Buffer.isBuffer(audio) || audio.length > maxVoiceBytes || audio.length < 47) return
  const serial = audio.readUInt32LE(14)
  const data = []
  let offset = 0, sequence = 0, packets = 0, skip = 0, samples = 0, last = 0
  let partial = null, channels, end
  while (offset < audio.length) {
    const page = audio.subarray(offset)
    const flags = page[5]
    if (page.length < 27 || page.toString('latin1', 0, 4) !== 'OggS' || page[4] !== 0 ||
        (offset === 0 ? flags !== 2 : (flags & ~5) !== 0) || Boolean(flags & 1) !== Boolean(partial) ||
        page.readUInt32LE(14) !== serial || page.readUInt32LE(18) !== sequence++) return
    const segments = page[26]
    let cursor = 27 + segments, start = cursor
    if (cursor > page.length || (!segments && !(flags & 4))) return
    for (let i = 27; i < 27 + segments; i++) {
      cursor += page[i]
      if (cursor > page.length) return
      if (page[i] === 255 && i + 1 < 27 + segments) continue
      let packet = page.subarray(start, cursor)
      if (partial) packet = Buffer.concat([partial, packet])
      if (packet.length > (packets === 1 ? 65536 : 3840)) return
      partial = page[i] === 255 ? packet : null
      if (partial) continue
      if (packets === 0) {
        if (packet.length < 19 || packet.toString('latin1', 0, 8) !== 'OpusHead' ||
            packet[8] !== 1 || ![1, 2].includes(packet[9]) || packet[18] !== 0) return
        skip = packet.readUInt16LE(10)
        channels = packet[9]
        if (skip > 3840) return
      } else if (packets === 1) {
        if (packet.toString('latin1', 0, 8) !== 'OpusTags') return
      } else if (packet.length) {
        last = packetSamples(packet)
        if (!last || last > 5760) return
        samples += last
        if (samples - skip - last > maxVoiceSeconds * 48000) return
        data.push(packet)
      }
      start = cursor
      packets++
    }
    offset += cursor
    if (flags & 4) {
      if (offset !== audio.length) return
      end = Number(page.readBigUInt64LE(6))
    }
  }
  if (partial || !data.length || samples <= skip) return
  // Some recorders append an empty end page or include pre-skip in their clock.
  if (!end || end === Number(0xffffffffffffffffn)) end = samples
  if (end > samples + skip || end < samples - last) return
  const length = Math.min(end, samples) - skip
  if (length <= 0 || length > maxVoiceSeconds * 48000) return
  return { data, channels, skip, length }
}

async function wave(audio, report) {
  const input = frames(audio)
  if (!input) return void report('format')
  const decoder = new OpusDecoder({ channels: input.channels, sampleRate: 16000 })
  await decoder.ready
  try {
    const { channelData, samplesDecoded, errors } = decoder.decodeFrames(input.data)
    const start = Math.floor(input.skip / 3)
    const count = Math.floor(input.length / 3)
    if (errors.length || samplesDecoded < start + count) return void report('decode')
    const mono = channelData[0].subarray(start, start + count)
    let peak = 0, active = 0
    for (let i = 0; i < count; i++) {
      if (input.channels === 2) mono[i] = (mono[i] + channelData[1][start + i]) / 2
      const level = Math.abs(mono[i])
      peak = Math.max(peak, level)
      if (level > 0.0005) active++
    }
    if (active < 400 || peak < 0.003) return void report('silence')
    const wav = Buffer.alloc(44 + count * 2)
    wav.write('RIFF')
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(16000, 24)
    wav.writeUInt32LE(32000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(count * 2, 40)
    const gain = Math.min(12, 0.9 / peak)
    for (let i = 0; i < count; i++) wav.writeInt16LE(Math.round(mono[i] * gain * 32767), 44 + 2 * i)
    return wav
  } finally {
    decoder.free()
  }
}

function clearSpeech({ text, segments }) {
  if (typeof text !== 'string' || !Array.isArray(segments) || !segments.length) return null
  if (segments.some(s => !Number.isFinite(s.no_speech_prob) || s.no_speech_prob >= 0.6 ||
    !Number.isFinite(s.avg_logprob) || s.avg_logprob < -1 || s.compression_ratio > 2.4)) return null
  const body = text.normalize('NFC').replace(/\s+/gu, ' ').trim()
  if (body.length > 1600 || !/\p{L}/u.test(body) ||
      /^(?:\[.*\]|\(.*\)|(?:thanks|thank you) for watching[!. ]*)$/iu.test(body)) return null
  return body
}

const vocabulary = 'Sri Lankan Tamil, English. Globus Fitness. ஜிம், Sunday, சண்டே, opening time, workout plan, டயட் பிளான், weight loss, budget friendly, lean bulk, membership, payment.'
const hints = {
  ta: vocabulary,
  si: 'ග්ලෝබස් ෆිට්නස්. ජිම්, විවෘත, වේලාව, සාමාජිකත්වය, ගාස්තු, ආහාර, ව්‍යායාම.',
}

// Short code-switched notes can be misidentified as a different language.
// A second pass must be separately authorized and improve confidence.
export async function transcribe(audio, report = () => {}, retryLanguage) {
  if (!cfg.AI_ENABLED || !cfg.AI_PRIVACY_REVIEWED) return null
  let wav
  try {
    wav = await wave(audio, report)
    if (!wav) return null
    const client = new Groq({ timeout: cfg.AI_TIMEOUT_MS, maxRetries: 0, logLevel: 'off' })
    const file = await toFile(wav, 'note.wav', { type: 'audio/wav' })
    const request = (model, language) => client.audio.transcriptions.create({
      model, file, response_format: 'verbose_json', temperature: 0,
      prompt: language ? hints[language] : vocabulary,
      ...(language && { language }),
    }, { signal: AbortSignal.timeout(cfg.AI_TIMEOUT_MS) })
    const result = await request(voiceModel)
    const text = clearSpeech(result)
    if (text && vocabulary.includes(text) && text.length > 24) {
      report('unclear')
      return null
    }
    const lang = result.language?.toLowerCase()
    const foreign = lang && !['en', 'english', 'ta', 'tamil', 'si', 'sinhala', 'sinhalese'].includes(lang)
    const segment = result.segments?.[0]
    if (retryLanguage && wav.length <= 320044 && segment?.no_speech_prob < 0.5 &&
        segment.compression_ratio < 2.4 && (foreign || segment.avg_logprob < -0.75)) {
      const language = await retryLanguage(lang)
      if (hints[language]) {
        const second = await request(retryModel, language)
        const alternative = clearSpeech(second)
        const script = language === 'ta' ? /[\u0b80-\u0bff]/ : /[\u0d80-\u0dff]/
        if (alternative && script.test(alternative) && !hints[language].includes(alternative) &&
            second.segments[0].avg_logprob > (foreign ? -0.75 : segment.avg_logprob + 0.15)) return alternative
      }
    }
    if (!text || foreign) {
      report('unclear')
      return null
    }
    return text
  } catch (error) {
    report(!wav ? 'decode' : error.status === 429 ? 'quota'
      : [400, 401, 403, 404, 413, 422].includes(error.status) ? 'provider-' + error.status : 'provider')
    return null
  } finally {
    wav?.fill(0)
  }
}
