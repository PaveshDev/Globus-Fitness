import BankDetails from '../../components/common/BankDetails.jsx'
import AgentPanel from './AgentPanel.jsx'
import { useRef, useState } from 'react'
import useApi from '../../hooks/useApi.js'
import PaymentTable from '../../components/common/PaymentTable.jsx'
import Pagination from '../../components/common/Pagination.jsx'
import AdmissionReview from '../../components/common/AdmissionReview.jsx'
import Icon from '../../components/common/Icon.jsx'
import { api } from '../../services/api.js'

export default function AdminDashboard() {
  const [view, setView] = useState('members')
  const [page, setPage] = useState(1)
  const [actingId, setActingId] = useState(null)
  const walkInDialog = useRef(null)
  const [walkInForm, setWalkInForm] = useState({ name: '', phone: '', nic: '', password: '' })
  const [walkInBusy, setWalkInBusy] = useState(false)
  const [walkInError, setWalkInError] = useState('')
  const [createdCredentials, setCreatedCredentials] = useState(null)
  const [copied, setCopied] = useState(false)

  const transfer = useApi('/payments/options')
  const result = useApi(`/admin/${view}?page=${page}`)

  async function directAdmit(userId) {
    setActingId(userId)
    try {
      await api(`/admin/members/${userId}/admit`, { method: 'POST' })
      result.reload()
    } catch (err) {
      alert(err.message)
    } finally {
      setActingId(null)
    }
  }

  async function handleWalkInSubmit(e) {
    e.preventDefault()
    setWalkInBusy(true)
    setWalkInError('')
    try {
      const res = await api('/admin/members/walk-in', {
        method: 'POST',
        body: walkInForm,
      })
      setCreatedCredentials(res.credentials)
      result.reload()
    } catch (err) {
      setWalkInError(err.message || 'Failed to register walk-in member.')
    } finally {
      setWalkInBusy(false)
    }
  }

  function copyCredentials() {
    if (!createdCredentials) return
    const text = `Globus Fitness Member Login:\nPhone: ${createdCredentials.displayPhone || createdCredentials.phone}\nPassword: ${createdCredentials.password}\nLogin URL: ${window.location.origin}/login`
    navigator.clipboard?.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  function resetWalkInModal() {
    walkInDialog.current.close()
    setWalkInForm({ name: '', phone: '', nic: '', password: '' })
    setWalkInError('')
    setCreatedCredentials(null)
  }

  return (
    <section className="account-content">
      <h1>Club management<span>.</span></h1>
      <p className="account-intro">Manage members, verify transfers and review agent activity.</p>
      <details className="admin-bank">
        <summary>Receiving account {transfer.data?.bank?.bankName && ' · ' + transfer.data.bank.bankName}</summary>
        {transfer.loading ? <p role="status">Loading bank details…</p> : transfer.error ?
          <button className="button button-outline" onClick={transfer.reload}>Retry bank details</button> :
          <BankDetails bank={transfer.data?.bank} />}
      </details>

      <div className="section-toolbar">
        <div className="record-filters" aria-label="Record type">
          {['members', 'admissions', 'payments', 'agents'].map((item) => (
            <button 
              key={item} 
              className="button button-outline button-small" 
              aria-pressed={view === item} 
              onClick={() => { setView(item); setPage(1) }}
            >
              {({ members: 'Members', admissions: 'Admissions & Slips', payments: 'Payments', agents:'AI agents' })[item]}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button 
            type="button" 
            className="button button-primary button-small"
            onClick={() => walkInDialog.current.showModal()}
          >
            <span>+ Add Walk-in Member</span>
          </button>
          <button className="button button-outline button-small" disabled={result.loading} onClick={result.reload}>
            Refresh
          </button>
        </div>
      </div>

      {result.loading ? (
        <p role="status">Loading records…</p>
      ) : result.error ? (
        <p className="form-status error" role="alert">{result.error}</p>
      ) : view==='agents' ? (
        <AgentPanel data={result.data} refresh={result.reload}/>
      ) : (
        <>
          <p className="record-count">{result.data.total} {result.data.total === 1 ? view.slice(0,-1) : view}</p>

          {view === 'admissions' ? (
            <AdmissionReview admissions={result.data.admissions} sandbox={result.data.sandbox} onConfirmed={result.reload} />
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
                    <th scope="col">NIC</th>
                    <th scope="col">Role</th>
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
                      <td data-label="NIC">{member.nic}</td>
                      <td data-label="Role">{member.role === 'ADMIN' ? 'Admin' : 'Member'}</td>
                      <td data-label="Admission">
                        {member.admissionStatus === 'APPROVED' ? (
                          <span className="payment-status status-paid">Unlocked (Active)</span>
                        ) : member.admissionStatus === 'AWAITING_VERIFICATION' ? (
                          <span className="payment-status" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.3)' }}>
                            Slip Uploaded
                          </span>
                        ) : member.admissionStatus === 'AWAITING_ADMIN' ? (
                          <span className="payment-status">Paid (WhatsApp Pending)</span>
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
                          <button className="button button-outline button-small" onClick={()=>{setPage(1);setView('agents')}}>Review receipt</button>
                        ) : member.role !== 'ADMIN' && member.admissionStatus !== 'APPROVED' ? (
                          <button 
                            className="button button-primary button-small" 
                            disabled={actingId === member.id} 
                            onClick={() => directAdmit(member.id)}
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

      {/* Walk-in Member Registration Modal */}
        <dialog ref={walkInDialog} className="walkin-modal-backdrop" aria-labelledby="walkin-modal-title"
          onCancel={event => { event.preventDefault(); if (!walkInBusy) resetWalkInModal() }}>
          <div className="walkin-modal-card">
            <div className="walkin-modal-header">
              <h2 id="walkin-modal-title">
                {createdCredentials ? '✓ Member Registered Successfully' : 'Register Walk-in Gym Member'}
              </h2>
              <button type="button" className="icon-button" disabled={walkInBusy} onClick={resetWalkInModal} aria-label="Close modal">
                <Icon name="close" />
              </button>
            </div>

            {!createdCredentials ? (
              <form onSubmit={handleWalkInSubmit} className="walkin-modal-form">
                <p className="modal-description">
                  Enter the details of a member paying admission in cash at the gym front desk. Admission fee (Rs. 2,500) will be recorded as collected in person, and member access will be unlocked immediately.
                </p>

                <div className="field-group">
                  <label htmlFor="walkin-name">Full Name *</label>
                  <input 
                    id="walkin-name" 
                    type="text" 
                    required 
                    placeholder="e.g. Kasun Perera"
                    value={walkInForm.name}
                    onChange={(e) => setWalkInForm({ ...walkInForm, name: e.target.value })}
                  />
                </div>

                <div className="field-row">
                  <div className="field-group">
                    <label htmlFor="walkin-phone">Phone Number *</label>
                    <input 
                      id="walkin-phone" 
                      type="tel" 
                      required 
                      placeholder="0771234567"
                      value={walkInForm.phone}
                      onChange={(e) => setWalkInForm({ ...walkInForm, phone: e.target.value })}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="walkin-nic">NIC Number *</label>
                    <input 
                      id="walkin-nic" 
                      type="text" 
                      required 
                      placeholder="200012345678"
                      value={walkInForm.nic}
                      onChange={(e) => setWalkInForm({ ...walkInForm, nic: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field-group">
                  <label htmlFor="walkin-password">Initial Password (Optional)</label>
                  <input 
                    id="walkin-password" 
                    type="text" 
                    placeholder="Leave blank to generate"
                    value={walkInForm.password}
                    onChange={(e) => setWalkInForm({ ...walkInForm, password: e.target.value })}
                  />
                  <small style={{ color: '#94a3b8' }}>If left blank, a secure temporary password will be generated.</small>
                </div>

                <div className="cash-collected-notice">
                  <Icon name="check" />
                  <div>
                    <strong>Admission Fee: Rs. 2,500 (Cash Collected)</strong>
                    <p>Handover received at Globus Fitness front desk. Member's 30-day initial period begins today.</p>
                  </div>
                </div>

                {walkInError && <p className="form-status error" role="alert">{walkInError}</p>}

                <div className="modal-actions">
                  <button type="button" className="button button-outline" onClick={resetWalkInModal} disabled={walkInBusy}>
                    Cancel
                  </button>
                  <button type="submit" className="button button-primary" disabled={walkInBusy}>
                    {walkInBusy ? 'Registering & Admitting…' : 'Register & Unlock Member'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="credentials-card">
                <div className="credentials-success-badge">
                  <span>✓ Member Account Created &amp; Admitted</span>
                </div>
                <p>Provide these login credentials to the member so they can access their profile on the website:</p>

                <dl className="credentials-list">
                  <div>
                    <dt>Login Phone / Username</dt>
                    <dd>{createdCredentials.displayPhone || createdCredentials.phone}</dd>
                  </div>
                  <div>
                    <dt>Password</dt>
                    <dd className="password-display">{createdCredentials.password}</dd>
                  </div>
                  <div>
                    <dt>Admission Status</dt>
                    <dd style={{ color: '#34d399', fontWeight: '700' }}>Paid in Cash (Rs. 2,500) • 30 Days Active</dd>
                  </div>
                </dl>

                <div className="modal-actions" style={{ marginTop: '20px' }}>
                  <button type="button" className="button button-outline" onClick={copyCredentials}>
                    <Icon name={copied ? 'check' : 'copy'} />
                    <span>{copied ? 'Copied to Clipboard!' : 'Copy Credentials'}</span>
                  </button>
                  <button type="button" className="button button-primary" onClick={resetWalkInModal}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </dialog>
    </section>
  )
}
