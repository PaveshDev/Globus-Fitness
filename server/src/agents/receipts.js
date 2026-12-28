import { imageSize } from 'image-size'
import { Worker } from 'node:worker_threads'
import { createHash, randomUUID } from 'node:crypto'
import { db } from '../config/database.js'
import { httpError } from '../utils/index.js'
import { enforceAdmission, serializable } from '../services/admissionService.js'
import { account, audit, enqueue, guard, normalizeRef, notify, profile, selectPlan } from './supervisor.js'
import { cfg, sandbox } from './config.js'
import { ai } from './provider.js'

export const maxBytes = 10 * 1024 * 1024
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export function validateFile(bytes, mime) {
  const matches = {
    'image/png': bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
    'application/pdf': bytes.toString('ascii', 0, 5) === '%PDF-' && bytes.subarray(-1024).includes('%%EOF'),
  }
  if (bytes.length < 24 || bytes.length > maxBytes || matches[mime] !== true)
    throw httpError(400, 'Invalid receipt format or size.')
  if (mime !== 'application/pdf') {
    try {
      const { width, height } = imageSize(bytes)
      if (!width || !height || width * height > 16000000 || Math.max(width, height) > 12000) throw Error()
    } catch {
      throw httpError(400, 'Invalid image or resolution above 16 megapixels.')
    }
  }
  return { bytes, mime, digest: hash(bytes) }
}
export function upload(data) {
  const match =
    typeof data === 'string' &&
    /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([a-z0-9+/]+=*)$/i.exec(data)
  if (!match) throw httpError(400, 'Attach a receipt image or PDF.')
  return validateFile(Buffer.from(match[2], 'base64'), match[1])
}
export async function submit(tx, user, planId, file, reference, source) {
  await guard(tx, 3)
  const userId = user.id
  const initial = planId === 'admission'
  await enforceAdmission(userId, planId, tx)
  await profile(tx, userId)
  const plan = initial
    ? await tx.plan.findFirst({ where: { id: planId, active: true, currency: 'LKR' } })
    : await selectPlan(tx, userId, planId)
  if (!plan) throw httpError(400, 'Plan unavailable.')
  const duplicate = await tx.receipt.findUnique({ where: { digest: file.digest }, select: { paymentId: true } })
  const ref = reference === 'Online Bank Transfer / Slip Upload' ? '' : normalizeRef(reference)
  const warnings = duplicate ? ['duplicate file'] : []
  if (ref && (await tx.receipt.count({ where: { OR: [{ reference: ref }, { verifiedRef: ref }] } })))
    warnings.push('duplicate reference')
  const id = randomUUID()
  const receipt = { ...file, reference: ref || null, warnings }
  if (duplicate) {
    receipt.digest = null
    receipt.bytes = null
  }
  const payment = await tx.payment.create({
    data: {
      id,
      userId,
      planId,
      description: plan.title + ' (Bank Transfer)',
      provider: 'BANK_TRANSFER',
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      sandbox,
      idempotencyKey: source || randomUUID(),
      billingName: user.name,
      billingEmail: '',
      billingAddress: duplicate ? 'Duplicate receipt' : '/api/uploads/' + id,
      billingCity: 'Bank transfer',
      receipt: { create: receipt },
    },
    select: { id: true, status: true },
  })
  await tx.agentMembership.update({
    where: account(userId),
    data: {
      proofAt: new Date(),
      phase: warnings.length
        ? 'SUSPICIOUS_REVIEW'
        : initial
          ? 'ADMISSION_PENDING_VERIFICATION'
          : 'PLAN_SELECTED_PENDING_PAYMENT',
    },
  })
  await audit(tx, 3, warnings.length ? 'receipt.flagged' : 'receipt.received', id)
  if (!duplicate) await enqueue(tx, 3, 'extract', id, userId, { id })
  await notify(tx, userId, 'ack', id)
  return payment
}
export function render(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./render.js', import.meta.url), {
      workerData: file,
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    })
    const timer = setTimeout(() => {
      worker.terminate()
      reject(Error('Timeout'))
    }, 10000)
    worker.once('message', (data) => {
      clearTimeout(timer)
      worker.terminate()
      resolve(data ? Buffer.from(data) : null)
    })
    worker.once('error', () => {
      clearTimeout(timer)
      reject(Error('Unreadable'))
    })
  })
}
export function validateExtraction(result, expected) {
  if (!result) return ['manual verification required']
  const warnings = [...result.warnings]
  if (
    result.uncertain ||
    !normalizeRef(result.reference) ||
    !result.bank ||
    !result.sender ||
    !result.date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(result.date) ||
    !Number.isFinite(Date.parse(result.date)) ||
    new Date(result.date).toISOString().slice(0, 10) !== result.date ||
    Date.parse(result.date) > Date.now() + 19800000 ||
    !/^(success|successful|completed)$/i.test(result.status)
  )
    warnings.push('missing or uncertain details')
  if (
    result.currency !== 'LKR' ||
    result.amount === null ||
    Math.round(result.amount * 100) !== expected ||
    Number(result.amount.toFixed(2)) !== result.amount
  )
    warnings.push('amount or currency mismatch')
  return warnings
}
// Both the synthetic diagnostic and the authorized worker use the same bounded image path.
export async function readReceipt(file, provider = ai) {
  const image = await render(file).catch(() => null)
  if (!image || image.length >= 2500000) return null
  return provider.extract([
    { type: 'text', text: 'Extract the visible transaction fields from this image as JSON.' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } },
  ])
}

export async function extract(id) {
  const receipt = await db.receipt.findUnique({ where: { paymentId: id }, include: { payment: true } })
  if (!receipt || receipt.reviewedAt) return
  let result = null
  if (cfg.AI_ENABLED && cfg.AI_ALLOW_REAL_RECEIPTS && cfg.AI_PRIVACY_REVIEWED) {
    result = await readReceipt({ bytes: receipt.bytes, mime: receipt.mime })
  }
  await serializable(async (tx) => {
    const reference = normalizeRef(result?.reference) || receipt.reference
    const warnings = [...receipt.warnings, ...validateExtraction(result, receipt.payment.amountMinor)]
    if (
      reference &&
      (await tx.receipt.count({
        where: { paymentId: { not: id }, OR: [{ reference }, { verifiedRef: reference }] },
      }))
    )
      warnings.push('duplicate reference')
    if (reference && receipt.reference && reference !== receipt.reference) warnings.push('reference mismatch')
    const changed = await tx.receipt.updateMany({
      where: { paymentId: id, reviewedAt: null },
      data: { reference, warnings, extraction: result || undefined },
    })
    if (changed.count && warnings.some((w) => w.includes('duplicate') || w.includes('mismatch')))
      await tx.agentMembership.update({
        where: account(receipt.payment.userId),
        data: { phase: 'SUSPICIOUS_REVIEW' },
      })
  })
}
