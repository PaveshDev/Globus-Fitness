import { useState } from 'react'
import { api } from '../../services/api.js'
import { formatPrice } from '../../data/gym.js'

function AdmissionRow({ payment, onConfirmed }) {

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(null)
  const approval = saved || payment.admissionApproval
  const isPending = payment.status === 'PENDING'
  const hasSlip = payment.billingAddress?.startsWith('http') || payment.billingAddress?.startsWith('/api/uploads')

  async function directVerify() {
    if(!window.confirm('Have you independently verified receipt of funds?'))return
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
          <p className="payment-note">Membership active. Member can select plans.</p>
        ) : payment.billingAddress?.startsWith('/api/uploads/') ? (
          <p className="payment-note">Review the original and verify the reference in AI agents.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button 
              className="button button-primary button-small" 
              disabled={busy} 
              onClick={directVerify}
              style={{ width: '100%' }}
            >
              {busy ? 'Verifying…' : '✓ Verify Slip & Unlock Member'}
            </button>


            {error && <p className="form-status error" role="alert">{error}</p>}
          </div>
        )}
      </td>
    </tr>
  )
}

export default function AdmissionReview({ admissions, onConfirmed }) {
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
                <AdmissionRow key={payment.id} payment={payment} onConfirmed={onConfirmed} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
