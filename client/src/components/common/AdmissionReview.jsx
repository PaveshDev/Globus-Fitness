import { PaymentDecision } from '../../pages/admin/SlipReview.jsx'
import { useState } from 'react'
import { api } from '../../services/api.js'
import { formatPrice } from '../../data/gym.js'

function AdmissionRow({ payment, onReview, onConfirmed }) {

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(null)
  const approval = saved || payment.admissionApproval
  const isPending = payment.status === 'PENDING'
  const hasSlip = payment.billingAddress?.startsWith('http') || payment.billingAddress?.startsWith('/api/uploads')

  async function directVerify() {
    setBusy(true)
    setError('')
    try {
      const result = await api(`/admin/admissions/${payment.id}/verify`, { method: 'POST' })
      setSaved(result.approval)
      onConfirmed()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }



  return (
    <tr>
      <td data-label="Member">
        <strong>{payment.user.name}</strong>
        <small>+{payment.user.phone}</small>
      </td>
      <td data-label="Amount & date">
        {formatPrice(payment.amountMinor / 100)}
        {payment.sandbox && <span className="test-label">Test payment</span>}
        <small>
          {payment.paidAt 
            ? new Date(payment.paidAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' }) 
            : `Submitted ${new Date(payment.createdAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' })}`}
        </small>
        {payment.provider && (
          <small style={{ color: '#38bdf8' }}>Method: {payment.provider.replace('_', ' ')}</small>
        )}
      </td>
      <td data-label="Receipt">
        {hasSlip ? (
          <a href={payment.billingAddress} target="_blank" rel="noopener noreferrer" className="slip-link-pill">
            📄 View Attached Slip
          </a>
        ) : (
          <small style={{ color: '#94a3b8' }}>{payment.billingAddress || 'No file attached'}</small>
        )}
      </td>
      <td data-label="Status">
        {approval ? (
          <>
            <span className="payment-status status-paid">Membership unlocked</span>
            <small>Approved {new Date(approval.notifiedAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo' })}</small>
            {approval.notifiedBy && <small>By {approval.notifiedBy.name}</small>}
          </>
        ) : isPending ? (
          <span className="payment-status" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.3)' }}>
            Slip Uploaded (Pending Review)
          </span>
        ) : (
          <span className="payment-status">
            Awaiting admin approval
          </span>
        )}
      </td>
      <td data-label="Action" className="admission-actions">
        {approval ? (
          <p className="payment-note">Admission verified.</p>
        ) : payment.provider === 'BANK_TRANSFER' || payment.billingAddress?.startsWith('/api/uploads/') ? (
          <button className="button button-outline button-small" onClick={() => onReview(payment.id)}>Review receipt</button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <PaymentDecision payment={payment} busy={busy} onConfirm={directVerify} />


            {error && <p className="form-status error" role="alert">{error}</p>}
          </div>
        )}
      </td>
    </tr>
  )
}

export default function AdmissionReview({ admissions, onReview, onConfirmed }) {
  return (
    <>
      <p className="account-notice">
        Check the funds in the gym account before approval. Approval activates membership and queues a WhatsApp welcome for opted-in members.
      </p>

      {!admissions.length ? (
        <p className="empty-state">No admission payments or slips to review yet.</p>
      ) : (
        <div className="table-scroll" role="region" aria-label="Admission approvals" tabIndex={0}>
          <table className="records-table">
            <caption className="sr-only">Admission approvals and WhatsApp confirmations</caption>
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Amount &amp; Date</th>
                <th scope="col">Payment Proof / Slip</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {admissions.map((payment) => (
                <AdmissionRow onReview={onReview} key={payment.id} payment={payment} onConfirmed={onConfirmed} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
