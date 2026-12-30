import Groq, { toFile } from 'groq-sdk'
import { cfg } from './config.js'

export const voiceModel = 'whisper-large-v3-turbo'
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

// Only one complete Ogg Opus stream. Voice notes use small packets, so
// decline split packets instead of assembling unbounded data across pages.
function validNote(audio) {
  if (!Buffer.isBuffer(audio) || audio.length > maxVoiceBytes || audio.length < 47) return false
  const serial = audio.readUInt32LE(14)
  let offset = 0, sequence = 0, packets = 0, skip = 0, samples = 0, last = 0, active = 0
  while (offset + 27 <= audio.length) {
    const page = audio.subarray(offset)
    const flags = page[5]
    if (page.toString('latin1', 0, 4) !== 'OggS' || page[4] !== 0 ||
        (offset === 0 ? flags !== 2 : flags !== 0 && flags !== 4) ||
        page.readUInt32LE(14) !== serial || page.readUInt32LE(18) !== sequence++) return false
    const segments = page[26]
    let cursor = 27 + segments, start = cursor
    if (!segments || cursor > page.length) return false
    for (let i = 27; i < 27 + segments; i++) {
      cursor += page[i]
      if (cursor > page.length) return false
      if (page[i] === 255) continue
      const packet = page.subarray(start, cursor)
      if (packets === 0) {
        if (packet.length !== 19 || packet.toString('latin1', 0, 8) !== 'OpusHead' ||
            packet[8] !== 1 || ![1, 2].includes(packet[9]) || packet[18] !== 0) return false
        skip = packet.readUInt16LE(10)
        if (skip > 3840) return false
      } else if (packets === 1) {
        if (packet.toString('latin1', 0, 8) !== 'OpusTags') return false
      } else {
        if (!packet.length) return false
        last = packetSamples(packet)
        if (!last || last > 5760) return false
        samples += last
        // Whisper can confidently invent words on digital silence. Require
        // at least 100 ms beyond tiny DTX and three-byte silent Opus frames.
        if (packet.length > 3) active += last
        if (samples - skip - last > maxVoiceSeconds * 48000) return false
      }
      start = cursor
      packets++
    }
    if (start !== cursor) return false
    offset += cursor
    if (flags === 4) {
      // RFC 7845 §4.5 permits trimming padding from the last packet.
      const end = Number(page.readBigUInt64LE(6))
      return active >= 4800 && offset === audio.length && end > skip && end <= samples &&
        end >= samples - last && end - skip <= maxVoiceSeconds * 48000
    }
  }
  return false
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

export async function transcribe(audio) {
  if (!cfg.AI_ENABLED || !cfg.AI_PRIVACY_REVIEWED || !validNote(audio)) return null
  try {
    const client = new Groq({ timeout: cfg.AI_TIMEOUT_MS, maxRetries: 0, logLevel: 'off' })
    const result = await client.audio.transcriptions.create({
      model: voiceModel,
      file: await toFile(audio, 'note.ogg', { type: 'audio/ogg' }),
      response_format: 'verbose_json',
      temperature: 0,
    }, { signal: AbortSignal.timeout(cfg.AI_TIMEOUT_MS) })
    return clearSpeech(result)
  } catch {
    // SDK errors can carry sensitive request data. Let the caller send a text fallback.
    return null
  }
}
