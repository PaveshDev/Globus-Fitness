import { memberFilter } from '../services/memberAccess.js'
import { downloadContentFromMessage } from 'baileys'
import { createHash, timingSafeEqual } from 'node:crypto'
import { serializable } from '../services/admissionService.js'
import { cfg, channel, sandbox } from './config.js'
import { seal, unseal } from './providers/baileysSessionStore.js'
import { account, audit, day, enqueue, scope, voiceAgent } from './supervisor.js'
import { maxVoiceBytes, maxVoiceSeconds, retryModel, transcribe, voiceModel } from './transcribe.js'

export const voiceLifetime = 10 * 60000
const binding = phone => channel + ':voice:' + phone

export function encodeVoice(audio, phone) {
  const { directPath, mediaKey, fileSha256, mimetype } = audio
  const size = Number(audio.fileLength)
  const seconds = Number(audio.seconds ?? 0)
  if (!/^audio\/ogg(?:\s*;\s*codecs="?opus"?)?$/i.test(mimetype) ||
      !Number.isSafeInteger(size) || size < 47 || size > maxVoiceBytes ||
      !Number.isSafeInteger(seconds) || seconds < 0 || seconds > maxVoiceSeconds ||
      mediaKey?.length !== 32 || fileSha256?.length !== 32 ||
      typeof directPath !== 'string' || directPath.length > 4096 || !/^\/[a-z0-9][^\s\\#]*$/i.test(directPath))
    return null
  // Baileys validates the supplied WhatsApp host and falls back to its default CDN.
  const url = typeof audio.url === 'string' && audio.url.length <= 4096 ? audio.url : undefined
  return seal({ directPath, url, mediaKey, fileSha256, size }, binding(phone)).toString('base64')
}

// Ingest runs in a serializable transaction after message id deduplication.
export async function queueVoice(tx, member, id, timestamp, voice) {
  const { userId, optedAt, stoppedAt } = member
  if (!optedAt || stoppedAt || timestamp + 1000 < +optedAt || timestamp < Date.now() - voiceLifetime) return
  if (await tx.agentControl.count({ where: { paused: true, agent: { in: [0, 1, voiceAgent] } } })) return
  const recent = await tx.agentJob.count({ where: {
    userId, sandbox, agent: voiceAgent, kind: 'incoming', created: { gte: new Date(Date.now() - 300000) },
  } })
  if (recent > 4) return
  await tx.agentMembership.update({ where: account(userId), data: { inboundAt: new Date(timestamp) } })
  await enqueue(tx, voiceAgent, 'incoming', id, userId, recent === 4 ? {} : { voice })
}

async function reserve(job, phone, model = voiceModel) {
  const { userId } = job
  return serializable(async tx => {
    const count = (ms, subject) => tx.agentEvent.count({ where: {
      model: { in: [voiceModel, retryModel] }, subject, created: { gte: new Date(Date.now() - ms) },
    } })
    if (!await voiceCurrent(tx, job, phone)) return false
    if (await count(day, userId) >= 12 || await count(60000) >= 8 ||
        await count(day) >= cfg.AI_DAILY_REQUESTS) {
      await audit(tx, voiceAgent, 'ai.blocked')
      return false
    }
    await tx.agentEvent.create({ data: { agent: voiceAgent, model, subject: userId, action: 'voice.attempt' } })
    return true
  })
}

export async function downloadVoice(envelope, phone, download = downloadContentFromMessage) {
  const f = unseal(Buffer.from(envelope, 'base64'), binding(phone))
  const signal = AbortSignal.timeout(Math.min(10000, cfg.BAILEYS_MESSAGE_TIMEOUT_MS))
  const stream = await download({ url: f.url, directPath: f.directPath, mediaKey: f.mediaKey }, 'audio', {
    options: { signal, redirect: 'error' },
  })
  const audio = Buffer.alloc(f.size)
  let offset = 0
  for await (const chunk of stream) {
    offset += chunk.length
    if (offset > f.size) throw Error('Oversize voice note')
    audio.set(chunk, offset - chunk.length)
  }
  if (offset !== f.size || !timingSafeEqual(createHash('sha256').update(audio).digest(), f.fileSha256))
    throw Object.assign(Error('Voice note mismatch'), { code: 'VOICE_MISMATCH' })
  return audio
}

export const speech = { download: downloadVoice, transcribe }

export async function voiceCurrent(tx, job, phone) {
  if (+job.created < Date.now() - voiceLifetime ||
      await tx.agentControl.count({ where: { paused: true, agent: { in: [0, 1, voiceAgent] } } })) return false
  return tx.agentMembership.count({ where: {
    userId: job.userId, sandbox, stoppedAt: null, optedAt: { lte: job.created },
    user: { phone, ...memberFilter },
  } })
}

export async function listen(job, phone) {
  const { payload, userId, key } = job
  if (+job.created < Date.now() - voiceLifetime || !key.startsWith(scope)) return
  let text, audio
  let reason = payload.voice === null ? 'format' : !cfg.AI_ENABLED ? 'disabled' : 'quota'
  const retryLanguage = async lang => {
    const previous = await serializable(tx => tx.agentJob.findFirst({
      where: { sandbox, userId, kind: 'context', key: { startsWith: scope },
        created: { gte: new Date(Date.now() - 1800000) } },
      orderBy: { created: 'desc' }, select: { payload: true },
    }))
    const recent = previous?.payload.language
    if (!await reserve(job, phone, retryModel)) return
    if (['si', 'sinhala', 'sinhalese'].includes(lang)) return 'si'
    if (['ta', 'tamil'].includes(lang)) return 'ta'
    return recent === 'si' || recent === 'singlish' ? 'si' : 'ta'
  }
  if (payload.voice && cfg.AI_ENABLED && cfg.AI_PRIVACY_REVIEWED && await reserve(job, phone)) {
    try {
      audio = await speech.download(payload.voice, phone)
      if (!await serializable(tx => voiceCurrent(tx, job, phone))) return
      reason = 'unclear'
      text = await speech.transcribe(audio, code => { reason = code }, retryLanguage)
    } catch (error) {
      // Record only fixed codes. Errors can include signed media URLs.
      const status = error.output?.statusCode
      reason = audio ? 'provider' : error.code === 'VOICE_MISMATCH' ? 'integrity'
        : [400, 403, 404, 410, 429].includes(status) ? 'download-' + status : 'download'
    } finally {
      audio?.fill(0)
    }
  }
  if (!text || /^(?:start|stop|unsubscribe|නවත්වන්න|நிறுத்து|one|ஒன்று|එක|\d+)[.!? ]*$/iu.test(text)) {
    await serializable(async tx => {
      if (!await voiceCurrent(tx, job, phone)) return
      await audit(tx, voiceAgent, text ? 'voice.typed-confirmation' : 'voice.' + reason)
      await enqueue(tx, 1, 'send', key, userId, {
        type: 'reply', notice: text ? 'voiceCommand' : reason === 'quota' ? 'voiceLimit'
          : ['format', 'decode', 'silence', 'unclear'].includes(reason) ? 'voiceRetry' : 'voiceUnavailable',
      })
    })
    return
  }
  if (!await serializable(tx => voiceCurrent(tx, job, phone))) return
  return text.replace(/\d{5,}[vVxX]?/g, '[redacted]')
    .replace(/(?:password|secret|token|pin|otp)\b.*/i, '[redacted]')
}
