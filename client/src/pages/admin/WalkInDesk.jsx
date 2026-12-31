import { useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext.js'
import PhoneLookup from './PhoneLookup.jsx'
import usePhoneLookup from '../../hooks/usePhoneLookup.js'
import Icon from '../../components/common/Icon.jsx'
import { api } from '../../services/api.js'
import useFees from '../../hooks/useFees.js'
import { formatPrice } from '../../data/gym.js'

const emptyWalkIn = { name: '', phone: '', password: '', cashCollected: false, whatsappConsent: false, groupConsent: false }

export function RegisterWalkIn({ refresh }) {
  const walkInDialog = useRef(null)
  const [walkInForm, setWalkInForm] = useState(emptyWalkIn)
  const [walkInBusy, setWalkInBusy] = useState(false)
  const [walkInError, setWalkInError] = useState('')
  const [createdCredentials, setCreatedCredentials] = useState(null)
  const [copied, setCopied] = useState(false)

  async function handleWalkInSubmit(e) {
    e.preventDefault()
    setWalkInBusy(true)
    setWalkInError('')
    try {
      const res = await api('/admin/members/walk-in', {
        method: 'POST',
        body: walkInForm,
      })
      setCreatedCredentials({ ...res.credentials, cashCollected: res.cashCollected })
      refresh?.()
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
    setCopied(false)
    setWalkInForm(emptyWalkIn)
    setWalkInError('')
    setCreatedCredentials(null)
  }

  return (
    <>
        <button type="button" className="button button-primary button-small" onClick={()=>walkInDialog.current.showModal()}>+ Add walk-in member</button>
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
                  Enter the member’s own WhatsApp number. Admission stays pending until payment is verified.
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

                <div>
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
                </div>

                <div className="field-group">
                  <label htmlFor="walkin-password">Initial Password (Optional)</label>
                  <input
                    id="walkin-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    placeholder="Leave blank to generate"
                    value={walkInForm.password}
                    onChange={(e) => setWalkInForm({ ...walkInForm, password: e.target.value })}
                  />
                  <small style={{ color: '#94a3b8' }}>Use 8–128 characters with uppercase, lowercase and a number, or leave blank to generate a password.</small>
                </div>

                <label className="walkin-option">
                  <input type="checkbox" name="cashCollected" checked={walkInForm.cashCollected}
                    onChange={e => setWalkInForm({ ...walkInForm, cashCollected: e.target.checked })} />
                  I collected Rs. 2,500 in cash. Activate the first 30 days now.
                </label>
                <label className="walkin-option">
                  <input type="checkbox" name="whatsappConsent" checked={walkInForm.whatsappConsent}
                    onChange={e => setWalkInForm({ ...walkInForm, whatsappConsent: e.target.checked })} />
                  The member agreed to receive WhatsApp reminders and payment confirmations at the number above.
                </label>
                {walkInForm.whatsappConsent && <label className="agent-consent">
                  <input type="checkbox" checked={walkInForm.groupConsent}
                    onChange={e => setWalkInForm({ ...walkInForm, groupConsent: e.target.checked })} />
                  The member agrees to join the WhatsApp group or receive an invite and understands their number may be visible.
                </label>}

                {walkInError && <p className="form-status error" role="alert">{walkInError}</p>}

                <div className="modal-actions">
                  <button type="button" className="button button-outline" onClick={resetWalkInModal} disabled={walkInBusy}>
                    Cancel
                  </button>
                  <button type="submit" className="button button-primary" disabled={walkInBusy}>
                    {walkInBusy ? 'Registering…' : walkInForm.cashCollected ? 'Register & activate' : 'Register member'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="credentials-card">
                <div className="credentials-success-badge">
                  <span>✓ Member account created</span>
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
                    <dd>{createdCredentials.cashCollected ? 'Paid in cash • 30 days active' : 'Rs. 2,500 due • See dashboard for bank details'}</dd>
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
    </>
  )
}

const titles = { admission: 'First admission', monthly: 'Monthly renewal', 'day-pass': 'Day pass' }

export default function WalkInDesk() {
  const { user } = useAuth()
  const [plan, setPlan] = useState('day-pass')
  const [phone, setPhone] = useState('')
  const rates = useFees()
  const fees = { admission: 2500, ...rates.fees }
  const [confirmedAmount, setConfirmedAmount] = useState(null)
  const confirmed = !!fees[plan] && fees[plan] === confirmedAmount
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [existing, setExisting] = useState(false)
  const newMember = plan === 'admission' && !existing
  const needsMember = plan !== 'day-pass' && !newMember
  const lookup = usePhoneLookup(needsMember ? phone : '')
  const ownPayment = needsMember && lookup.selected?.id === user.id
  const ready = !ownPayment && !!fees[plan] && (!needsMember || !!lookup.selected)
  const request = useRef(null)
  function choose(value) {
    reset()
    setExisting(false)
    setPlan(value)
    if (value === 'day-pass') setPhone('')
  }
  function reset() {
    setConfirmedAmount(null)
    setError('')
    setMessage('')
    request.current = null
  }
  async function collect(event) {
    event.preventDefault()
    if (busy || !confirmed || !ready) return
    setBusy(true)
    setError('')
    const form = event.currentTarget
    try {
      request.current ??= crypto.randomUUID()
      if (newMember) {
        const fields = new FormData(form)
        await api('/admin/members/walk-in', { method: 'POST', body: {
          name: fields.get('name'), phone, password: fields.get('password'), cashCollected: true,
          whatsappConsent: true, groupConsent: true,
        } })
        form.elements.namedItem('name').value = ''
        form.elements.namedItem('password').value = ''
      } else await api('/admin/members/cash', { method: 'POST', body: {
        planId: plan, phone, memberId: lookup.selected?.id, confirmed, amountMinor: fees[plan] * 100, idempotencyKey: request.current,
      } })
      reset()
      setMessage(titles[plan] + (phone ? ' for ' + phone : '') + ' recorded. Cash received ' + formatPrice(fees[plan]) + '.' + (newMember ? ' Member activated. Check WhatsApp for the welcome and login details.' : ''))
      setPhone('')
    } catch (err) {
      if (err.fields?.feeChanged) {
        reset()
        rates.refresh()
      }
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="account-content admin-home">
      <div className="admin-title">
        <h1>Walk-in desk<span>.</span></h1>
        <button type="button" className="button button-primary button-small" disabled={busy} onClick={() => choose('admission')}>+ Add walk-in member</button>
      </div>
      <form className="payment-panel desk-cash" onSubmit={collect}>
        <h2>Record cash payment</h2>
        <label className="field-group">Payment type
          <select disabled={busy} value={plan} onChange={e => choose(e.target.value)}>
            {Object.keys(titles).map(key => <option key={key} value={key}>{titles[key]} — {fees[key] ? formatPrice(fees[key]) : rates.error ? 'Unavailable' : 'Loading…'}</option>)}
          </select>
        </label>
        {rates.error && <p role="alert">{rates.error} <button type="button" className="button button-outline" onClick={rates.refresh}>Retry</button></p>}
        {confirmedAmount && !confirmed && <p role="alert">Check the updated fee and confirm the amount again.</p>}
        {plan === 'admission' && <label className="field-group">Member
          <select disabled={busy} value={existing ? 'existing' : 'new'} onChange={e => { reset(); setExisting(e.target.value === 'existing') }}>
            <option value="new">New member</option>
            <option value="existing">Already registered online</option>
          </select>
        </label>}
        {newMember && <label className="field-group">Full name
          <input name="name" required minLength={2} maxLength={120} disabled={busy} autoComplete="off" onChange={reset} />
        </label>}
        {ownPayment && <p role="alert">Ask another cashier to record your payment or use My membership for a bank transfer.</p>}
        {needsMember && <PhoneLookup lookup={lookup} value={phone} disabled={busy}
          onChange={value => { reset(); setPhone(value) }} />}
        {newMember && <label className="field-group">WhatsApp number
          <input type="tel" required disabled={busy} maxLength={25} value={phone}
            onChange={e => { reset(); setPhone(e.target.value) }} />
        </label>}
        {newMember && <>
          <label className="field-group">Member password
            <input type="password" name="password" required minLength={8} maxLength={128}
              autoComplete="new-password" disabled={busy} onChange={reset} />
            <small>Use at least 8 characters with uppercase, lowercase and a number.</small>
          </label>
          <p>Confirm the WhatsApp number with the member. They’ll receive a welcome message, a one-time login password and group access. Other group members may see their number.</p>
        </>}
        <label className="walkin-option">
          <input type="checkbox" required disabled={busy || !ready} checked={confirmed}
            onChange={e => { setMessage(''); setConfirmedAmount(e.target.checked ? fees[plan] : null) }} />
          {fees[plan] ? 'I received ' + formatPrice(fees[plan]) + ' in cash.' : 'Waiting for the current fee.'}
        </label>
        {error && <p role="alert" className="form-status error">{error}</p>}
        {needsMember && lookup.complete && !lookup.selected && <button className="button button-outline" type="button" onClick={() => choose('admission')}>Register this number</button>}
        {message && <p role="status" className="account-notice">{message}</p>}
        <button className="button button-primary" disabled={busy || !ready || !confirmed}>{busy ? 'Recording…' : newMember ? 'Register and activate' : 'Record payment'}</button>
      </form>
    </section>
  )
}
