import { useAuth } from '../../context/AuthContext.js'
import WalkInDesk, { RegisterWalkIn } from './WalkInDesk.jsx'
import SlipReview from './SlipReview.jsx'
import ConnectionManager from './ConnectionManager.jsx'
import BankDetails from '../../components/common/BankDetails.jsx'
import AgentPanel from './AgentPanel.jsx'
import { useRef, useState } from 'react'
import useApi from '../../hooks/useApi.js'
import PaymentTable from '../../components/common/PaymentTable.jsx'
import Pagination from '../../components/common/Pagination.jsx'
import AdmissionReview from '../../components/common/AdmissionReview.jsx'
import { api } from '../../services/api.js'

export default function AdminDashboard() {
  const { user } = useAuth()
  return user.role === 'WALK_IN' ? <WalkInDesk /> : <FullDashboard />
}

function FullDashboard() {
  const [reviewId, setReviewId] = useState(null)
  const [decision, setDecision] = useState('')
  function openReview(id) { setReviewId(id); setPage(1); setView('slips') }
  const [view, setView] = useState('members')
  const [page, setPage] = useState(1)
  const [actingId, setActingId] = useState(null)
  const [admitting, setAdmitting] = useState(null)
  const [paymentMethod, setPaymentMethod] = useState('transfer')
  const [admitError, setAdmitError] = useState('')
  const admitDialog = useRef(null)
  const overview = useApi('/admin/overview')
  const result = useApi(`/admin/${view === 'slips' ? 'agents/slips' : view}?page=${page}${view === 'slips' && reviewId ? '&id=' + encodeURIComponent(reviewId) : ''}`)

  function refresh() {
    result.reload()
    overview.reload()
  }

  async function directAdmit(event) {
    event.preventDefault()
    const userId = admitting.id
    const fields = new FormData(event.currentTarget)
    setActingId(userId)
    try {
      await api(`/admin/members/${userId}/admit`, { method: 'POST', body: {
        method: fields.get('method'), reference: fields.get('reference'), confirmed: fields.has('confirmed'),
      } })
      admitDialog.current.close()
      refresh()
    } catch (err) {
      setAdmitError(err.message)
    } finally {
      setActingId(null)
    }
  }

  return (
    <section className="account-content admin-home">
      <div className="admin-title">
        <h1>Club dashboard<span>.</span></h1>
        <RegisterWalkIn refresh={refresh} />
      </div>
      {overview.error ? <p role="alert">{overview.error} <button className="button button-outline" onClick={overview.reload}>Retry overview</button></p> :
        <div className="admin-overview">
          <dl className="admin-stats" aria-label="Club overview">
            {[['members','Members'], ['active','Active memberships'], ['reviews','Transfers to review']].map(([key,label])=>
              <div key={key}><dt>{label}</dt><dd>{overview.data?.[key] ?? '—'}</dd></div>)}
          </dl>
          {overview.data?.connection ? <ConnectionManager info={overview.data} compact /> :
            <p role="status">{overview.loading ? 'Checking WhatsApp…' : 'Manage messaging in AI agents.'}</p>}
        </div>}
      {overview.data?.dayPasses?.count > 0 && <p className="account-notice">
        Day passes sold today · {overview.data.dayPasses.count} · Rs. {(overview.data.dayPasses.amountMinor / 100).toLocaleString('en-US')} in cash
      </p>}
      <div className="section-toolbar">
        <div className="record-filters" aria-label="Record type">
          {['members', 'slips', 'admissions', 'payments', 'agents'].map((item) => (
            <button 
              key={item} 
              className="button button-outline button-small" 
              aria-pressed={view === item} 
              onClick={() => { setDecision(''); setReviewId(null); setView(item); setPage(1) }}
            >
              {({ members: 'Members', slips: 'Slip review', admissions: 'Admissions', payments: 'Payments', agents:'AI agents' })[item]}
            </button>
          ))}
        </div>

        <button className="button button-outline button-small" disabled={result.loading} onClick={refresh}>Refresh</button>
      </div>
      {['payments','admissions'].includes(view) && <details className="admin-bank">
        <summary>Receiving account {overview.data?.bank?.bankName && ' · ' + overview.data.bank.bankName}</summary>
        <BankDetails bank={overview.data?.bank} />
      </details>}
      {view === 'slips' && decision && <p className="account-notice" role="status">{decision}</p>}
      {result.loading ? (
        <p role="status">Loading records…</p>
      ) : result.error ? (
        <p className="form-status error" role="alert">{result.error}</p>
      ) : view==='slips' ? (
        <>
          {reviewId && <button className="button button-outline button-small" onClick={() => setReviewId(null)}>All pending slips</button>}
          <SlipReview data={result.data} initialId={reviewId} refresh={message => {
            setDecision(message)
            setReviewId(null)
            if (result.data.queue.length === 1 && page > 1) setPage(page - 1)
            refresh()
          }} />
          <Pagination page={page} totalPages={result.data.totalPages} onChange={setPage} />
        </>
      ) : view==='agents' ? (
        <AgentPanel data={result.data} refresh={refresh}/>
      ) : (
        <>
          <p className="record-count">{result.data.total} {result.data.total === 1 ? view.slice(0,-1) : view}</p>

          {view === 'admissions' ? (
            <AdmissionReview onReview={openReview} admissions={result.data.admissions} sandbox={result.data.sandbox} onConfirmed={refresh} />
          ) : view === 'payments' ? (
            <PaymentTable payments={result.data.payments} admin />
          ) : !result.data.members.length ? (
            <p className="empty-state">No registered members found.</p>
          ) : (
            <div className="table-scroll" role="region" aria-label="Registered members" tabIndex={0}>
              <table className="records-table">
                <caption className="sr-only">Registered members</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Phone</th>
                    <th scope="col">Admission Status</th>
                    <th scope="col">Payment Slip</th>
                    <th scope="col">Registered</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.members.map((member) => (
                    <tr key={member.id}>
                      <td data-label="Name"><strong>{member.name}</strong></td>
                      <td data-label="Phone">+{member.phone}</td>

                      <td data-label="Admission">
                        {member.admissionStatus === 'APPROVED' ? (
                          <span className="payment-status status-paid">Approved</span>
                        ) : member.admissionStatus === 'AWAITING_VERIFICATION' ? (
                          <span className="payment-status" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.3)' }}>
                            Slip Uploaded
                          </span>
                        ) : member.admissionStatus === 'AWAITING_ADMIN' ? (
                          <span className="payment-status">Paid (approval pending)</span>
                        ) : (
                          <span className="payment-status status-failed">Admission Pending</span>
                        )}
                      </td>
                      <td data-label="Receipt">
                        {member.slipUrl ? (
                          <a href={member.slipUrl} target="_blank" rel="noopener noreferrer" className="slip-link-pill">
                            📄 View Slip
                          </a>
                        ) : (
                          <span style={{ color: '#64748b', fontSize: '11px' }}>—</span>
                        )}
                      </td>
                      <td data-label="Registered">{new Date(member.createdAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo' })}</td>
                      <td data-label="Action">
                        {member.slipUrl && member.admissionStatus !== 'APPROVED' ? (
                          <button className="button button-outline button-small" onClick={()=>{openReview(member.slipUrl.split('/').pop())}}>Review receipt</button>
                        ) : member.role !== 'ADMIN' && member.admissionStatus !== 'APPROVED' ? (
                          <button 
                            className="button button-primary button-small" 
                            disabled={actingId === member.id} 
                            onClick={() => {
                              setAdmitting(member)
                              setAdmitError('')
                              setPaymentMethod('transfer')
                              admitDialog.current.showModal()
                            }}
                          >
                            {actingId === member.id ? 'Unlocking…' : 'Approve Admission'}
                          </button>
                        ) : (
                          <span style={{ color: '#64748b', fontSize: '12px' }}>✓ Verified</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Pagination page={page} totalPages={result.data.totalPages} onChange={setPage} />
        </>
      )}

      <dialog ref={admitDialog} className="walkin-modal-backdrop" aria-labelledby="verify-title"
        onClose={() => setAdmitting(null)} onCancel={event => { if (actingId) event.preventDefault() }}>
        {admitting && <form className="walkin-modal-card walkin-modal-form" onSubmit={directAdmit}>
          <h2 id="verify-title">Verify admission payment</h2>
          <p>{admitting.name} · +{admitting.phone}</p>
          {admitting.admissionStatus === 'AWAITING_ADMIN' ?
            <input type="hidden" name="method" value="gateway" /> :
            <label className="field-group">Payment method
              <select name="method" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
                <option value="transfer">Bank transfer or deposit · WhatsApp slip</option>
                <option value="cash">Cash at front desk</option>
              </select>
            </label>}
          {admitting.admissionStatus !== 'AWAITING_ADMIN' && paymentMethod === 'transfer' && <label className="field-group">Verified bank reference
            <input name="reference" required minLength={3} maxLength={100} />
            <small>Use the unique transaction ID from the credit in the gym’s bank statement.</small>
          </label>}
          <label><input type="checkbox" required name="confirmed" /> I independently verified that Globus received Rs. 2,500 for this member.</label>
          {admitError && <p role="alert">{admitError}</p>}
          <div className="modal-actions">
            <button className="button button-outline" type="button" disabled={!!actingId} onClick={() => admitDialog.current.close()}>Cancel</button>
            <button className="button button-primary" disabled={!!actingId}>Confirm admission</button>
          </div>
        </form>}
      </dialog>

    </section>
  )
}
