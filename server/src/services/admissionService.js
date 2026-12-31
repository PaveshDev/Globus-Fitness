import { db } from '../config/database.js'
import { env } from '../config/env.js'
import { httpError } from '../utils/index.js'
import { isUuid } from '../validators/index.js'

export async function admissionStatus(userId, client = db, excludeOrder) {
  const where = { userId, planId: 'admission', sandbox: env.payhere.sandbox }
  const coverage = await client.agentMembership.findUnique({
    where: { userId_sandbox: { userId, sandbox: where.sandbox } },
    select: { complimentarySince: true },
  })
  if (coverage?.complimentarySince)
    return { status: 'COMPLIMENTARY', since: coverage.complimentarySince, sandbox: where.sandbox }
  const select = { id: true, status: true, paidAt: true, billingAddress: true, admissionApproval: { select: { notifiedAt: true } } }
  
  const approved = await client.payment.findFirst({ where: { ...where, status: 'PAID', admissionApproval: { isNot: null } }, select })
  if (approved) {
    return {
      status: 'APPROVED',
      paymentId: approved.id,
      paidAt: approved.paidAt,
      notifiedAt: approved.admissionApproval?.notifiedAt || null,
      slipUrl: approved.billingAddress?.startsWith('/api/uploads') ? approved.billingAddress : null,
      sandbox: env.payhere.sandbox,
    }
  }

  const paid = await client.payment.findFirst({ where: { ...where, status: 'PAID' }, select, orderBy: { paidAt: 'desc' } })
  if (paid) {
    return {
      status: 'AWAITING_ADMIN',
      paymentId: paid.id,
      paidAt: paid.paidAt,
      notifiedAt: null,
      slipUrl: paid.billingAddress?.startsWith('/api/uploads') ? paid.billingAddress : null,
      sandbox: env.payhere.sandbox,
    }
  }

  const pending = await client.payment.findFirst({ where: { ...where, status: 'PENDING', ...(excludeOrder ? {id:{not:excludeOrder}} : {}) }, select, orderBy: { createdAt: 'desc' } })
  if (pending) {
    return {
      status: 'AWAITING_VERIFICATION',
      paymentId: pending.id,
      paidAt: null,
      notifiedAt: null,
      slipUrl: pending.billingAddress?.startsWith('/api/uploads') ? pending.billingAddress : null,
      sandbox: env.payhere.sandbox,
    }
  }

  return {
    status: 'PAYMENT_REQUIRED',
    paymentId: null,
    paidAt: null,
    notifiedAt: null,
    slipUrl: null,
    sandbox: env.payhere.sandbox,
  }
}

export async function enforceAdmission(userId, planId, client = db, excludeOrder) {
  const admission = await admissionStatus(userId, client, excludeOrder)
  if (admission.status === 'COMPLIMENTARY') throw httpError(409, 'Complimentary staff membership is active. No payment is due.')
  if (planId === 'admission' && admission.status !== 'PAYMENT_REQUIRED') {
    throw httpError(409, admission.status === 'AWAITING_VERIFICATION'
      ? 'Your payment slip has already been submitted and is awaiting admin verification.'
      : 'Your admission is already paid. Please wait for the admin confirmation instead of paying again.')
  }
  if (planId !== 'admission' && admission.status !== 'APPROVED') {
    throw httpError(403, admission.status === 'AWAITING_VERIFICATION'
      ? 'Your admission payment slip is awaiting admin verification. Membership plans will unlock once approved.'
      : admission.status === 'AWAITING_ADMIN'
      ? 'Your admission is paid. Membership payments unlock after the admin sends your WhatsApp confirmation.'
      : 'Pay your admission fee first. Membership payments unlock after the admin sends your WhatsApp confirmation.')
  }
}

export async function serializable(operation) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await db.$transaction(operation, { isolationLevel: 'Serializable', timeout: 15_000 }) }
    catch (error) { if (error.code !== 'P2034' || attempt === 2) throw error }
  }
}

export async function confirmAdmissionNotification(paymentId, adminId, notified) {
  if (!isUuid(paymentId) || notified !== true) throw httpError(400, 'Confirm that you sent the WhatsApp notification before unlocking membership payments.')
  const { review } = await import('../agents/supervisor.js')
  return serializable(async tx => {
    const payment = await tx.payment.findUnique({where:{id:paymentId}})
    if(payment?.planId!=='admission'||payment.sandbox!==env.payhere.sandbox)throw httpError(409,'Admission not found.')
    return review(tx,paymentId,adminId,true)
  })
}

export async function listAdmissions(requestedPage = '1') {
  const page = Math.max(1, Math.min(10000, Number.parseInt(requestedPage, 10) || 1))
  const where = { planId: 'admission', status: { in: ['PAID', 'PENDING'] }, sandbox: env.payhere.sandbox }
  const [admissions, total] = await db.$transaction([
    db.payment.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20,
      select: { id: true, status: true, amountMinor: true, sandbox: true, paidAt: true, createdAt: true,
        billingAddress: true, billingCity: true, provider: true,
        user: { select: { id: true, name: true, phone: true } },
        admissionApproval: { select: { notifiedAt: true, notifiedBy: { select: { name: true } } } },
      },
    }),
    db.payment.count({ where }),
  ])
  return { admissions, total, page, totalPages: Math.ceil(total / 20), sandbox: env.payhere.sandbox }
}
