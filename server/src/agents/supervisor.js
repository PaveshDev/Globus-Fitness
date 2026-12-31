import { admissionOverdue } from '../services/memberAccess.js'
import { randomUUID } from 'node:crypto'
import { cfg, sandbox, channel, dialog, baileys } from './config.js'
import { admissionStatus, enforceAdmission } from '../services/admissionService.js'
import { httpError } from '../utils/index.js'

export const day = 86400000
export const plans = ['monthly']
export const agents = [
  'Supervisor',
  'WhatsApp concierge',
  'Admission watchdog',
  'Receipt review',
  'Billing',
  'Renewals',
  'Overdue accounts',
  'WhatsApp group onboarding',
  'Account recovery',
  'WhatsApp voice notes',
]
export const voiceAgent = 9
export const account = (userId) => ({ userId_sandbox: { userId, sandbox } })
export const audit = (tx, agent, action, subject, actor) =>
  tx.agentEvent.create({ data: { agent, action, subject, actor } })
export async function guard(tx, ...ids) {
  if (await tx.agentControl.count({ where: { agent: { in: [0, ...ids] }, paused: true } }))
    throw httpError(409, 'Agent paused by administrator.')
}
export const scope = [sandbox, channel, ''].join(':')
export const jobKey = (kind, id) =>
  ['incoming', 'send', 'status', 'context', 'group'].includes(kind)
    ? scope + kind + ':' + id
    : [sandbox, kind, id].join(':')
export function enqueue(tx, agent, kind, id, userId, payload = {}) {
  const key = jobKey(kind, id)
  const disabled = kind === 'send' && (dialog || baileys) && !cfg.WHATSAPP_ENABLED
  return tx.agentJob.upsert({
    where: { key },
    // PostgreSQL now() is the transaction start, which can precede consent in this transaction.
    create: {
      key,
      sandbox,
      agent,
      kind,
      userId,
      payload,
      ...(disabled && { state: 'suppressed', delivery: 'disabled' }),
      ...(['send', 'group'].includes(kind) && { created: new Date() }),
    },
    update: {},
  })
}
export const notify = (tx, userId, type, id, body) =>
  enqueue(tx, 1, 'send', type + ':' + id, userId, { type, body })
export async function profile(tx, userId) {
  const where = account(userId)
  const existing = await tx.agentMembership.findUnique({ where })
  if (existing) return existing
  const admission = await admissionStatus(userId, tx)
  const phase =
    admission.status === 'APPROVED'
      ? 'ADMISSION_APPROVED'
      : admission.status === 'PAYMENT_REQUIRED'
        ? 'REGISTERED_UNPAID'
        : 'ADMISSION_PENDING_VERIFICATION'
  return tx.agentMembership.create({ data: { userId, sandbox, phase } })
}
export async function registered(tx, user, consent, cashCollectedBy = null, groupConsent = false) {
  const userId = user.id
  await tx.agentMembership.create({
    data: { userId, sandbox, registeredHere: true, optedAt: consent ? new Date() : null },
  })
  await audit(tx, 0, consent ? 'registered.opted-in' : 'registered', userId)
  if (consent && groupConsent) await audit(tx, 7, scope + 'group.opted-in', userId)
  if (cashCollectedBy) {
    await manualAdmission(tx, user, cashCollectedBy)
  } else if (consent) {
    await notify(tx, userId, 'welcome', userId)
  }
}
export function period(now, previous, months, mode = cfg.PLAN_DURATION) {
  if (![1, 3, 6, 12].includes(months)) throw httpError(400, 'Unsupported plan duration.')
  const start = new Date(Math.max(+now, Number(previous || 0)))
  const offset = 19800000
  const local = new Date(+start + offset)
  if (months === 1 || mode === 'fixed')
    local.setUTCDate(local.getUTCDate() + (months === 12 ? 365 : 30 * months))
  else {
    const date = local.getUTCDate()
    local.setUTCMonth(local.getUTCMonth() + months + 1, 0)
    local.setUTCDate(Math.min(date, local.getUTCDate()))
  }
  const expiry = new Date(+local - offset)
  return { start, expiry, remind: new Date(+expiry - 3 * day) }
}
export async function selectPlan(tx, userId, planId) {
  await guard(tx, 4)
  if (!plans.includes(planId)) throw httpError(400, 'Choose a valid plan.')
  await enforceAdmission(userId, planId, tx)
  const plan = await tx.plan.findFirst({ where: { id: planId, active: true, currency: 'LKR' } })
  const p = await profile(tx, userId)
  if (p.phase === 'PLAN_PAYMENT_OVERDUE' && p.selected !== planId)
    throw httpError(409, 'Please contact the gym to change an overdue plan.')
  if (
    !plan ||
    p.phase === 'SUSPICIOUS_REVIEW' ||
    (await tx.payment.count({ where: { sandbox, userId, status: 'PENDING', provider: 'BANK_TRANSFER' } }))
  )
    throw httpError(409, 'A payment needs review or the plan is unavailable.')
  if (p.selected === planId) return plan
  const selectedAt = p.selectedAt || new Date()
  await tx.agentMembership.update({
    where: account(userId),
    data: {
      phase: p.phase === 'PLAN_PAYMENT_OVERDUE' ? p.phase : 'PLAN_SELECTED_PENDING_PAYMENT',
      selected: planId,
      selectedAt,
      proofAt: null,
    },
  })
  const event = await audit(tx, 4, 'plan.' + planId, userId)
  await enqueue(tx, 1, 'send', 'selection:' + event.id, userId, {
    type: 'selection',
    plan: { id: plan.id, title: plan.title, amountMinor: plan.amountMinor },
    planId,
    body: plan.title + ' · LKR ' + plan.amountMinor / 100,
  })
  return plan
}

export async function review(tx, id, adminId, approve, verifiedRef) {
  await guard(tx, 3, 4)
  const pay = await tx.payment.findUnique({
    where: { id },
    include: { receipt: true, plan: true, user: { select: { createdAt: true, staffMemberSince: true } }, admissionApproval: true },
  })
  if (!pay || pay.sandbox !== sandbox || pay.userId === adminId) throw httpError(409, 'Payment unavailable.')
  const { userId, planId, receipt, plan } = pay
  const initial = planId === 'admission'
  if (pay.admissionApproval && approve && pay.status === 'PAID') return pay.admissionApproval
  if (
    receipt?.reviewedAt ||
    !((pay.status === 'PENDING' && pay.provider === 'BANK_TRANSFER') || (pay.status === 'PAID' && approve))
  )
    throw httpError(409, 'Payment already reviewed or unpaid.')
  const p = await profile(tx, userId)
  if (approve && p.complimentarySince) throw httpError(409, 'Complimentary membership is active.')
  const where = account(userId)
  const now = new Date()
  if (
    approve &&
    // A monthly order retains its server-recorded amount across later price changes.
    ((planId !== 'monthly' && plan.amountMinor !== pay.amountMinor) ||
      !Number.isSafeInteger(pay.amountMinor) || pay.amountMinor <= 0 ||
      pay.currency !== 'LKR' ||
      (initial && pay.amountMinor !== 250000))
  )
    throw httpError(409, 'Check amount and currency.')
  if (!initial && pay.status === 'PAID' && !p.registeredHere && !p.expiry && !p.selected)
    throw httpError(409, 'Reconcile historical coverage before activation.')
  if (!initial) await enforceAdmission(userId, planId, tx)
  if (initial && approve && (await admissionStatus(userId, tx)).status === 'APPROVED')
    throw httpError(409, 'Admission already approved.')
  if (!initial && !receipt) {
    await tx.receipt.create({ data: { paymentId: id, reviewer: adminId, reviewedAt: now } })
  }
  if (receipt) {
    const ref = normalizeRef(verifiedRef)
    if (approve && (ref.length < 3 || receipt.warnings.includes('duplicate file')))
      throw httpError(409, 'Use the review queue with a verified unique bank reference.')
    await tx.receipt.update({
      where: { paymentId: id },
      data: { reviewer: adminId, reviewedAt: now, verifiedRef: approve ? ref : null },
    })
  }
  await tx.payment.update({
    where: { id },
    data: { status: approve ? 'PAID' : 'FAILED', paidAt: approve ? pay.paidAt || now : null },
  })
  await audit(tx, 0, approve ? 'approved' : 'rejected', id, adminId)
  if (!approve) {
    await tx.agentMembership.update({
      where,
      data: { phase: initial ? 'REGISTERED_UNPAID' : 'PLAN_SELECTED_PENDING_PAYMENT', proofAt: null },
    })
    await notify(tx, userId, 'rejected', id)
    return { paymentId: id }
  }
  const approval = initial
    ? await tx.admissionApproval.create({ data: { paymentId: id, notifiedById: adminId } })
    : { paymentId: id }
  const anchor = initial && !admissionOverdue(pay.user.staffMemberSince, now)
    ? (pay.user.staffMemberSince ?? pay.user.createdAt) : now
  if (!initial && plan.months > 1 && process.env.NODE_ENV === 'production' && !cfg.BILLING_CONFIRMED)
    throw httpError(409, 'Confirm the duration policy first.')
  const { start, expiry } = period(anchor, initial ? null : p.expiry, initial ? 1 : plan.months)
  await tx.agentMembership.update({
    where,
    data: {
      phase: initial ? 'ADMISSION_APPROVED' : 'ACTIVE_MEMBER',
      selected: null,
      selectedAt: null,
      proofAt: null,
      start,
      expiry,
      currentPlan: initial ? 'monthly' : planId,
    },
  })
  await audit(tx, 4, 'coverage.created', id, adminId)
  await notify(
    tx,
    userId,
    initial ? 'approval' : 'activation',
    id,
    dateText(start) + ' – ' + dateText(expiry),
  )
  if (initial && baileys && cfg.WHATSAPP_ENABLED && p.optedAt && !p.stoppedAt &&
      await tx.agentEvent.count({ where: { agent: 7, subject: userId, action: scope + 'group.opted-in' } })) {
    await enqueue(tx, 7, 'group', userId, userId, { paymentId: id })
  }
  return approval
}
export const dateText = (d) => d.toLocaleDateString('en-GB', { timeZone: 'Asia/Colombo' })
export const normalizeRef = (v) =>
  typeof v === 'string' && /^[a-z0-9 /._-]{3,100}$/i.test(v) ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
export async function manualAdmission(tx, user, adminId, transferRef = null, method = 'cash') {
  if ((await admissionStatus(user.id, tx)).status === 'COMPLIMENTARY') throw httpError(409, 'Complimentary membership is active.')
  const pending = await tx.payment.findFirst({
    where: { userId: user.id, sandbox, planId: 'admission', status: { in: ['PENDING', 'PAID'] } },
    orderBy: { createdAt: 'desc' },
  })
  if (method === 'gateway' && (pending?.provider !== 'PAYHERE' || pending.status !== 'PAID'))
    throw httpError(409, 'No settled gateway payment found.')
  if (pending) {
    if (pending.provider === 'BANK_TRANSFER')
      throw httpError(409, 'Open Slip review to verify the uploaded receipt.')
    if (method !== 'gateway') throw httpError(409, 'Review the existing admission payment first.')
    return review(tx, pending.id, adminId, true)
  }
  const payment = await tx.payment.create({
    data: {
      userId: user.id,
      planId: 'admission',
      description: transferRef ? 'Admission (Bank Transfer)' : 'Cash admission',
      amountMinor: 250000,
      status: transferRef ? 'PENDING' : 'PAID',
      provider: transferRef ? 'BANK_TRANSFER' : 'ADMIN_MANUAL',
      ...(transferRef && { receipt: { create: { reference: transferRef } } }),
      sandbox,
      idempotencyKey: randomUUID(),
      billingName: user.name,
      billingAddress: transferRef ? 'WhatsApp slip checked by admin' : 'Cash',
      billingCity: 'Front desk',
      billingEmail: '',
      paidAt: transferRef ? null : new Date(),
    },
  })
  return review(tx, payment.id, adminId, true, transferRef)
}
