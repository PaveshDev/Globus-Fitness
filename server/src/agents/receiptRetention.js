import { serializable } from '../services/admissionService.js'
import { sandbox } from './config.js'
import { audit, guard } from './supervisor.js'

// Sri Lanka uses UTC+05:30 year-round. Payment.createdAt is set when the file is uploaded.
const offset = 330 * 60000
export const receiptDay = now => new Date(+now + offset).toISOString().slice(0, 10)

export function retentionCutoff(now) {
  const local = new Date(+now + offset)
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1) - offset)
}

export async function expireReceiptFiles(now = new Date()) {
  const cutoff = retentionCutoff(now)
  const batchSize = 50
  let total = 0
  for (;;) {
    const count = await serializable(async tx => {
      await guard(tx, 3)
      const rows = await tx.receipt.findMany({
        where: {
          bytes: { not: null }, reviewedAt: { not: null },
          payment: {
            sandbox, provider: 'BANK_TRANSFER', status: { in: ['PAID', 'FAILED'] },
            createdAt: { lt: cutoff },
          },
        },
        select: { paymentId: true },
        orderBy: { paymentId: 'asc' },
        take: batchSize,
      })
      if (!rows.length) return 0
      const ids = rows.map(row => row.paymentId)
      // Retain the digest, references, review and accounting records. Clear download links atomically.
      await tx.receipt.updateMany({ where: { paymentId: { in: ids } }, data: { bytes: null } })
      await tx.payment.updateMany({
        where: { id: { in: ids }, billingAddress: { startsWith: '/api/uploads/' } },
        data: { billingAddress: 'Receipt file expired' },
      })
      await audit(tx, 3, 'receipt.files.expired', String(ids.length))
      return ids.length
    })
    total += count
    if (count < batchSize) return total
  }
}
