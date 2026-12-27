import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useAuth } from '../../context/AuthContext.js'
import useApi from '../../hooks/useApi.js'
import { api } from '../../services/api.js'
import { formatPrice } from '../../data/gym.js'
import PaymentTable from '../../components/common/PaymentTable.jsx'
import Pagination from '../../components/common/Pagination.jsx'
import AdmissionProgress from '../../components/common/AdmissionProgress.jsx'
import SlipUploader from '../../components/common/SlipUploader.jsx'
import Icon from '../../components/common/Icon.jsx'
import { createWhatsAppUrl } from '../../utils/whatsapp.js'

const SAMPLE_BANK = {
  bankName: 'Commercial Bank of Ceylon',
  accountName: 'Globus Fitness (Pvt) Ltd',
  accountNumber: '8009 1234 5678 9012',
  rawAccountNumber: '8009123456789012',
  branch: 'Colombo Main Branch (Code: 001)',
  accountType: 'Current Account',
  amount: 'Rs. 2,500',
}

export default function PaymentHistory() {
  const { user } = useAuth()
  const [search] = useSearchParams()
  const options = useApi('/payments/options')
  const [page, setPage] = useState(1)
  const history = useApi(`/payments?page=${page}`)
  const [form, setForm] = useState({ planId: 'monthly', billingName: user.name, billingEmail: '', billingAddress: '', billingCity: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const key = useRef(null)
  const order = search.get('order')
  const returnedPayment = history.data?.payments.find((payment) => payment.id === order)
  const returnedStatus = returnedPayment?.status
  const reloadHistory = history.reload
  const reloadOptions = options.reload
  const admissionState = options.data?.admission.status
  const slipUrl = options.data?.admission?.slipUrl

  function refreshPayments() { 
    reloadHistory()
    reloadOptions() 
  }

  useEffect(() => {
    if (!order || (returnedStatus && returnedStatus !== 'PENDING')) return
    let checks = 0
    const timer = setInterval(() => { reloadHistory(); reloadOptions(); if (++checks >= 12) clearInterval(timer) }, 5000)
    return () => clearInterval(timer)
  }, [order, returnedStatus, reloadHistory, reloadOptions])

  useEffect(() => {
    const onFocus = () => reloadOptions()
    window.addEventListener('focus', onFocus)
    const isWaiting = admissionState === 'AWAITING_ADMIN' || admissionState === 'AWAITING_VERIFICATION'
    const timer = isWaiting ? setInterval(() => { if (!document.hidden) reloadOptions() }, 15_000) : null
    return () => { window.removeEventListener('focus', onFocus); if (timer) clearInterval(timer) }
  }, [admissionState, reloadOptions])

  function copyAccount() {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(SAMPLE_BANK.rawAccountNumber)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleSlipUpload(selectedPlanId, data) {
    setBusy(true)
    setError('')
    try {
      await api('/payments/bank-transfer', {
        method: 'POST',
        body: {
          planId: selectedPlanId,
          fileData: data.fileData,
          fileName: data.fileName,
          reference: data.reference,
        },
      })
      refreshPayments()
    } catch (err) {
      setError(err.message)
      throw err
    } finally {
      setBusy(false)
    }
  }

  function update(event) {
    key.current = null
    setForm({ ...form, [event.target.name]: event.target.value })
    setError('')
  }

  async function checkout(event) {
    event.preventDefault()
    if (busy || !options.data?.gateway.ready || !plan || admissionState !== 'APPROVED') return
    setBusy(true)
    setError('')
    if (key.current?.planId !== plan.id) key.current = { planId: plan.id, value: crypto.randomUUID() }
    try {
      const result = await api('/payments/checkout', { method: 'POST', body: { ...form, planId: plan.id, idempotencyKey: key.current.value } })
      if (!['https://sandbox.payhere.lk/pay/checkout', 'https://www.payhere.lk/pay/checkout'].includes(result.action)) throw new Error('Checkout is unavailable. Please try again.')
      const redirect = document.createElement('form')
      redirect.method = 'POST'
      redirect.action = result.action
      for (const [name, value] of Object.entries(result.fields)) {
        const input = document.createElement('input')
        input.type = 'hidden'
        input.name = name
        input.value = value
        redirect.appendChild(input)
      }
      document.body.appendChild(redirect)
      redirect.submit()
      redirect.remove()
      reloadHistory()
    } catch (error) { setError(error.message); setBusy(false); if (error.status === 403 || error.status === 409) reloadOptions() }
  }

  const plan = options.data?.plans.find((p) => p.id === form.planId) || options.data?.plans[0]
  const admissionWhatsAppMessage = `Hi Globus Fitness, I have completed the admission fee payment (Rs. 2,500) and uploaded my payment slip for verification.\n\nName: ${user.name}\nPhone: +${user.phone}`
  const admissionWhatsAppUrl = createWhatsAppUrl(import.meta.env.VITE_ADMIN_WHATSAPP_NUMBER, admissionWhatsAppMessage)

  return (
    <section className="account-content" aria-labelledby="payments-title">
      <h1 id="payments-title">Payments &amp; Membership</h1>
      <p className="account-intro">
        Start with your one-time admission fee. After making your bank transfer or deposit, upload your proof slip below. Once the admin verifies your slip, your membership is unlocked and your initial 30 days begin!
      </p>

      {options.data?.admission && !options.error && <AdmissionProgress admission={options.data.admission} />}

      {order && (
        <div className="account-notice" role="status">
          {returnedPayment?.status === 'PAID' 
            ? 'Payment confirmed. Your receipt details are saved below.' 
            : returnedPayment && returnedPayment.status !== 'PENDING' 
            ? 'Checkout finished. See the confirmed payment status below.' 
            : search.get('checkout') === 'cancelled' 
            ? 'Checkout was closed. Payment confirmation may still be pending; check your history before trying again.' 
            : 'Waiting for payment confirmation. This page checks for updates automatically for one minute.'}
        </div>
      )}

      <div className="payment-layout">
        <section className="payment-panel" aria-labelledby="make-payment-title">
          <h2 id="make-payment-title">
            {admissionState === 'APPROVED' 
              ? 'Select Membership Plan' 
              : admissionState === 'AWAITING_VERIFICATION' || admissionState === 'AWAITING_ADMIN'
              ? 'Admission Slip Under Review' 
              : 'Pay Admission Fee'}
          </h2>

          {options.loading ? (
            <p role="status">Loading payment details…</p>
          ) : options.error ? (
            <div>
              <p className="form-status error" role="alert">{options.error}</p>
              <button className="button button-outline" onClick={options.reload}>Retry</button>
            </div>
          ) : (
            <>
              {/* State 1: Slip Submitted - Awaiting Admin Verification */}
              {admissionState === 'AWAITING_VERIFICATION' || admissionState === 'AWAITING_ADMIN' ? (
                <div className="admission-waiting">
                  <div className="account-notice" role="status">
                    <strong>One-Time Admission Slip Under Review</strong>
                    <p style={{ marginTop: '6px' }}>
                      Your one-time admission payment slip has been submitted and is currently being verified by the gym administration.
                      Once approved, you will never need to pay admission again, and you can manage your ongoing monthly plans here.
                    </p>
                  </div>

                  {slipUrl && (
                    <div style={{ marginBlock: '16px' }}>
                      <a href={slipUrl} target="_blank" rel="noopener noreferrer" className="button button-outline button-small">
                        📄 View Uploaded Payment Proof
                      </a>
                    </div>
                  )}

                  <p className="payment-note">Admission is a one-time fee. You do not need to submit admission payment again.</p>

                  <div className="bank-actions" style={{ marginTop: '18px' }}>
                    {admissionWhatsAppUrl && (
                      <a className="button-whatsapp-bank" href={admissionWhatsAppUrl} target="_blank" rel="noopener noreferrer">
                        <Icon name="chat" />
                        Notify Admin on WhatsApp
                      </a>
                    )}
                    <button className="button button-outline" onClick={refreshPayments}>
                      Check Verification Status
                    </button>
                  </div>
                </div>
              ) : admissionState === 'APPROVED' ? (
                /* State 2: Admission Confirmed - Member Can Select Plan */
                <div>
                  <div className="account-notice" role="status" style={{ borderLeftColor: '#10b981', background: 'rgba(16, 185, 129, 0.12)', color: '#ffffff' }}>
                    <strong style={{ color: '#34d399', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Icon name="check" /> One-Time Admission Completed &amp; Verified
                    </strong>
                    <p style={{ marginTop: '6px', color: '#cbd5e1', fontSize: '13px' }}>
                      Your admission fee is paid for lifetime—you will <strong>never need to pay admission again</strong>. 
                      Moving forward, your only commitment is paying your chosen monthly membership fee.
                    </p>
                  </div>

                  <div className="bank-details-wrapper">
                    <div className="field-group">
                      <label htmlFor="planId">Select Ongoing Monthly Plan</label>
                      <select id="planId" name="planId" value={plan?.id || ''} onChange={update} required>
                        {options.data.plans.map((p) => (
                          <option key={p.id} value={p.id}>{p.title} — {formatPrice(p.amountMinor / 100)}</option>
                        ))}
                      </select>
                    </div>

                    <p className="payment-total">
                      <span>Total Amount (LKR)</span>
                      <strong>{plan ? formatPrice(plan.amountMinor / 100) : '—'}</strong>
                    </p>

                    <div className="bank-card">
                      <div className="bank-card-header">
                        <Icon name="bank" />
                        <span className="bank-title">{SAMPLE_BANK.bankName}</span>
                        <span className="bank-type">{SAMPLE_BANK.accountType}</span>
                      </div>
                      <dl className="bank-data-list">
                        <div className="bank-data-row"><dt>Account Name</dt><dd>{SAMPLE_BANK.accountName}</dd></div>
                        <div className="bank-data-row">
                          <dt>Account Number</dt>
                          <dd>
                            <div className="account-number-pill">
                              <span>{SAMPLE_BANK.accountNumber}</span>
                              <button type="button" className={`copy-pill-button ${copied ? 'copied' : ''}`} onClick={copyAccount}>
                                <Icon name={copied ? 'check' : 'copy'} />
                                <span>{copied ? 'Copied' : 'Copy'}</span>
                              </button>
                            </div>
                          </dd>
                        </div>
                        <div className="bank-data-row"><dt>Branch</dt><dd>{SAMPLE_BANK.branch}</dd></div>
                        <div className="bank-data-row"><dt>Amount Due</dt><dd className="bank-amount-highlight">{plan ? formatPrice(plan.amountMinor / 100) : '—'}</dd></div>
                        <div className="bank-data-row"><dt>Reference</dt><dd>{user.name} ({plan?.title})</dd></div>
                      </dl>
                    </div>

                    {/* Upload Slip for Membership Plan */}
                    <SlipUploader 
                      onUpload={(data) => handleSlipUpload(plan?.id, data)} 
                      busy={busy}
                      title={`Upload ${plan?.title || 'Monthly'} Payment Proof`}
                    />

                    {error && <p className="form-status error" role="alert">{error}</p>}
                  </div>
                </div>
              ) : (
                /* State 3: Payment Required - Initial Admission Flow */
                <div className="bank-details-wrapper">
                  <div className="account-notice" role="status" style={{ borderLeftColor: '#38bdf8' }}>
                    <strong style={{ color: '#38bdf8' }}>Strictly One-Time Admission Fee</strong>
                    <p style={{ marginTop: '4px', fontSize: '13px' }}>
                      Every new newcomer pays the one-time admission fee of <strong>Rs. 2,500</strong> once upon joining. 
                      You will <strong>never be charged admission again</strong>. All future renewals are for your monthly membership only.
                    </p>
                  </div>

                  <div className="bank-card">
                    <div className="bank-card-header">
                      <Icon name="bank" />
                      <span className="bank-title">{SAMPLE_BANK.bankName}</span>
                      <span className="bank-type">{SAMPLE_BANK.accountType}</span>
                    </div>
                    <dl className="bank-data-list">
                      <div className="bank-data-row">
                        <dt>Account Name</dt>
                        <dd>{SAMPLE_BANK.accountName}</dd>
                      </div>
                      <div className="bank-data-row">
                        <dt>Account Number</dt>
                        <dd>
                          <div className="account-number-pill">
                            <span>{SAMPLE_BANK.accountNumber}</span>
                            <button
                              type="button"
                              className={`copy-pill-button ${copied ? 'copied' : ''}`}
                              onClick={copyAccount}
                              title="Copy account number"
                              aria-label="Copy account number"
                            >
                              <Icon name={copied ? 'check' : 'copy'} />
                              <span>{copied ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        </dd>
                      </div>
                      <div className="bank-data-row">
                        <dt>Branch</dt>
                        <dd>{SAMPLE_BANK.branch}</dd>
                      </div>
                      <div className="bank-data-row">
                        <dt>Admission Fee</dt>
                        <dd className="bank-amount-highlight">{SAMPLE_BANK.amount}</dd>
                      </div>
                      <div className="bank-data-row">
                        <dt>Payment Remarks</dt>
                        <dd>{user.name} (+{user.phone})</dd>
                      </div>
                    </dl>
                  </div>

                  <div className="bank-instructions">
                    <h4>How to complete your admission:</h4>
                    <ol>
                      <li>Transfer <strong>Rs. 2,500</strong> using your mobile banking app, online banking, or ATM/CDM cash deposit.</li>
                      <li>Include your <strong>name or phone number</strong> in the remarks/reference.</li>
                      <li>Upload a screenshot or photo of your receipt below.</li>
                      <li>Our admin will verify your slip and activate your 30-day membership!</li>
                    </ol>
                  </div>

                  {/* Dedicated Slip Uploader */}
                  <SlipUploader 
                    onUpload={(data) => handleSlipUpload('admission', data)} 
                    busy={busy}
                    title="Attach &amp; Upload Admission Receipt"
                  />

                  {error && <p className="form-status error" role="alert">{error}</p>}
                </div>
              )}
            </>
          )}
        </section>

        {/* Payment History Table */}
        <section className="payment-history" aria-labelledby="history-title">
          <div className="section-toolbar">
            <h2 id="history-title">Payment history</h2>
            <button className="button button-outline button-small" disabled={history.loading || options.loading} onClick={refreshPayments}>
              Refresh
            </button>
          </div>
          {history.loading ? (
            <p role="status">Loading payment history…</p>
          ) : history.error ? (
            <p className="form-status error" role="alert">{history.error}</p>
          ) : (
            <>
              <PaymentTable payments={history.data.payments} />
              <Pagination page={page} totalPages={history.data.totalPages} onChange={setPage} />
            </>
          )}
        </section>
      </div>
    </section>
  )
}
