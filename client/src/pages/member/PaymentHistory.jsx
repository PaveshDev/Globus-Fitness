import BankDetails from '../../components/common/BankDetails.jsx'
import SendAdmissionSlip from '../../components/common/SendAdmissionSlip.jsx'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useAuth } from '../../context/AuthContext.js'
import useApi from '../../hooks/useApi.js'
import { api } from '../../services/api.js'
import useFees from '../../hooks/useFees.js'
import { formatPrice } from '../../data/gym.js'
import PaymentTable from '../../components/common/PaymentTable.jsx'
import Pagination from '../../components/common/Pagination.jsx'
import AdmissionProgress from '../../components/common/AdmissionProgress.jsx'
import SlipUploader from '../../components/common/SlipUploader.jsx'
import Icon from '../../components/common/Icon.jsx'
import { createWhatsAppUrl } from '../../utils/whatsapp.js'



export default function PaymentHistory() {
  const { user } = useAuth()
  const [search] = useSearchParams()
  const options = useApi('/payments/options')
  const bank=options.data?.bank
  const membership=options.data?.membership
  const [page, setPage] = useState(1)
  const history = useApi(`/payments?page=${page}`)
  const [form, setForm] = useState({ planId: '', billingName: user.name, billingEmail: '', billingAddress: '', billingCity: '' })
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  const order = search.get('order')
  const returnedPayment = history.data?.payments.find((payment) => payment.id === order)
  const returnedStatus = returnedPayment?.status
  const reloadHistory = history.reload
  const reloadOptions = options.reload
  const admissionState = options.data?.admission.status
  const overdue = options.data?.admission?.overdue
  const free = admissionState === 'COMPLIMENTARY'
  const rates = useFees(admissionState === 'APPROVED')
  const slipUrl = options.data?.admission?.slipUrl

  useEffect(() => {
    if (!submitted) return
    const timer = setTimeout(() => setSubmitted(false), 8000)
    return () => clearTimeout(timer)
  }, [submitted])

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
    // Returning from the native file picker fires focus. Reloading here unmounts the uploader.
    const isWaiting = admissionState === 'AWAITING_ADMIN' || admissionState === 'AWAITING_VERIFICATION'
    if (!isWaiting) return
    const onFocus = () => reloadOptions()
    window.addEventListener('focus', onFocus)
    const timer = setInterval(() => { if (!document.hidden) reloadOptions() }, 15_000)
    return () => { window.removeEventListener('focus', onFocus); if (timer) clearInterval(timer) }
  }, [admissionState, reloadOptions])



  async function handleSlipUpload(selectedPlanId, data) {
    setBusy(true)
    setSubmitted(false)
    setError('')
    try {
      await api('/payments/bank-transfer', {
        method: 'POST',
        body: {
          planId: selectedPlanId,
          amountMinor: plan?.amountMinor,
          fileData: data.fileData,
          fileName: data.fileName,
          reference: data.reference,
        },
      })
      setSubmitted(true)
      refreshPayments()
    } catch (err) {
      if (err.fields?.feeChanged) rates.refresh()
      throw err
    } finally {
      setBusy(false)
    }
  }

  function update(event) {

    setForm({ ...form, [event.target.name]: event.target.value })
    setError('')
  }

  async function confirmSelection(){
    setBusy(true)
    try {
      await api('/payments/select-plan', { method: 'POST', body: { planId: plan.id, amountMinor: plan.amountMinor } })
      reloadOptions()
    } catch (err) {
      if (err.fields?.feeChanged) rates.refresh()
      setError(err.message)
    } finally { setBusy(false) }
  }



  const plan = options.data?.plans.find((p) => p.id === (form.planId || membership?.selected)) || options.data?.plans[0]
  const changed = plan?.id === 'monthly' && rates.fees && rates.fees.monthly * 100 !== plan.amountMinor
  const admissionWhatsAppMessage = `Hi Globus Fitness, I have completed the admission fee payment (Rs. 2,500) and uploaded my payment slip for verification.\n\nName: ${user.name}\nPhone: +${user.phone}`
  const admissionWhatsAppUrl = createWhatsAppUrl(import.meta.env.VITE_ADMIN_WHATSAPP_NUMBER, admissionWhatsAppMessage)

  return (
    <section className="account-content" aria-labelledby="payments-title">
      <h1 id="payments-title">Payments<span>.</span></h1>
      <p className="account-intro">
        {free ? 'Your staff membership includes admission and monthly coverage.' : membership?.expiry ? 'Coverage ends ' + new Date(membership.expiry).toLocaleDateString('en-GB',{timeZone:'Asia/Colombo',dateStyle:'medium'}) + '.'
          : 'View your payment history and submit a bank transfer receipt for review.'}
      </p>

      {!free && !options.data?.admission?.overdue && options.data?.admission && !options.error && <AdmissionProgress admission={options.data.admission} />}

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

      {submitted && <p role="status" className="account-notice">Receipt submitted for admin review. Please don’t pay again while we verify it.</p>}
      <div className="payment-layout">
        <section className="payment-panel" aria-labelledby="make-payment-title">
          <h2 id="make-payment-title">
            {free ? 'Complimentary membership' : admissionState === 'APPROVED'
              ? 'Renew membership'
              : admissionState === 'AWAITING_VERIFICATION' || admissionState === 'AWAITING_ADMIN'
              ? 'Admission Slip Under Review' 
              : 'Pay Admission Fee'}
          </h2>

          {free ? <p>No payment is due.</p> : options.loading ? (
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
                      <Icon name="check" /> Admission verified
                    </strong>
                    <p style={{ marginTop: '6px', color: '#cbd5e1', fontSize: '13px' }}>
                      Renew every 30 days after your admission coverage ends.
                    </p>
                  </div>

                  {changed ? <div className="account-notice" role="alert">
                    <p>The monthly fee changed to {formatPrice(rates.fees.monthly)}. If you already paid, keep your receipt and contact the gym before paying again.</p>
                    <button className="button button-outline" onClick={() => { setError(''); reloadOptions() }}>Review new fee</button>
                  </div> : <div className="bank-details-wrapper">
                    <div className="field-group">
                      <label htmlFor="planId">Membership plan</label>
                      <select id="planId" name="planId" value={plan?.id || ''} onChange={update} required>
                        {options.data.plans.map((p) => (
                          <option key={p.id} value={p.id}>{p.title} — {formatPrice(p.amountMinor / 100)}</option>
                        ))}
                      </select>
                      {plan && <button type="button" className="button button-outline" disabled={busy||membership?.selected===plan.id} onClick={confirmSelection}>{membership?.selected===plan.id?'Plan selected':'Confirm plan selection'}</button>}
                    </div>

                    <p className="payment-total">
                      <span>Total Amount (LKR)</span>
                      <strong>{plan ? formatPrice(plan.amountMinor / 100) : '—'}</strong>
                    </p>

                    <BankDetails bank={bank} amount={plan && formatPrice(plan.amountMinor / 100)} reference={user.name + ' (' + plan?.title + ')'} />

                    {/* Upload Slip for Membership Plan */}
                    <SlipUploader 
                      onUpload={(data) => handleSlipUpload(plan?.id, data)} 
                      busy={busy}
                      title={`Upload ${plan?.title || 'Monthly'} Payment Proof`}
                    />

                    {error && <p className="form-status error" role="alert">{error}</p>}
                  </div>}
                </div>
              ) : (
                /* State 3: Payment Required - Initial Admission Flow */
                <div className="bank-details-wrapper">
                  <p className="account-notice">{overdue ? 'Your membership is inactive. Pay anytime to receive 30 days from approval.' : 'Pay within 48 hours. Admission covers your first 30 days from registration. You can renew without paying admission again.'}</p>

                  <BankDetails bank={bank} amount="Rs. 2,500" reference={user.name + ' (+' + user.phone + ')'} />

                  <div className="bank-instructions">
                    <h4>How to complete your admission:</h4>
                    <ol>
                      <li>Transfer <strong>Rs. 2,500</strong> using your mobile banking app, online banking, or ATM/CDM cash deposit.</li>
                      <li>Include your <strong>name or phone number</strong> in the remarks/reference.</li>
                      <li>Send your receipt on WhatsApp or upload it below.</li>
                      <li>{overdue ? 'Coverage starts when our team approves the payment.' : 'Your membership starts on your registration date once our team verifies your slip.'}</li>
                    </ol>
                  </div>

                  <SendAdmissionSlip user={user} />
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
