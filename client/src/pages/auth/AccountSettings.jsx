import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../../context/AuthContext.js'
import { api } from '../../services/api.js'

const actions = {
  name: 'Save name', phone: 'Send WhatsApp code', recovery: 'Send WhatsApp code',
  password: 'Change password', code: 'Verify code', reset: 'Save new password',
}

function Field({ name, label, ...props }) {
  return <div className="field-group">
    <label htmlFor={name}>{label}</label>
    <input id={name} name={name} required {...props} />
  </div>
}

function AccountForm({ mode }) {
  const { user, setUser } = useAuth()
  const [step, setStep] = useState(mode)
  const [request, setRequest] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [remaining, setRemaining] = useState(0)
  const [delivery, setDelivery] = useState('pending')
  const [offline, setOffline] = useState(false)
  const recovery = mode === 'recovery'
  const firstLogin = mode === 'password' && user?.firstLogin === true
  const path = recovery ? '/auth/recovery' : '/auth/profile/' + mode
  const post = (suffix, body) => api(path + suffix, { method: 'POST', body })

  useEffect(() => {
    if (!remaining) return
    const timer = setTimeout(() => setRemaining(remaining - 1), 1000)
    return () => clearTimeout(timer)
  }, [remaining])

  useEffect(() => {
    if (step !== 'code') return
    const controller = new AbortController()
    let timer
    let checks = 0
    async function check() {
      try {
        const { status } = await api('/auth/recovery/status', {
          method: 'POST', body: { requestId: request.requestId }, background: true, signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setDelivery(status)
        if (['failed', 'expired', 'delivered'].includes(status)) return
        if (++checks < 12) timer = setTimeout(check, 4000)
        else if (status === 'pending') setDelivery('delayed')
      } catch {
        if (!controller.signal.aborted) setDelivery('delayed')
      }
    }
    timer = setTimeout(check, 1500)
    return () => { clearTimeout(timer); controller.abort() }
  }, [step, request.requestId])

  function restart() {
    setError('')
    setRequest({})
    setStep(mode)
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    setOffline(false)
    try {
      if (step === 'recovery' || step === 'phone') {
        const { requestId } = await post('/request', fields)
        setRequest({ requestId, phone: fields.phone })
        setDelivery('pending')
        setRemaining(60)
        setStep('code')
        return
      }
      if (step === 'code') {
        const result = await post('/verify', { requestId: request.requestId, code: fields.code })
        if (recovery) {
          setRequest({ requestId: request.requestId, token: result.token })
          setStep('reset')
          return
        }
        setUser(result.user)
      } else if (step === 'name') {
        const result = await post('', fields)
        setUser(result.user)
      } else {
        if (fields.password !== fields.confirmPassword) throw Error('Passwords do not match.')
        await post(recovery ? '/reset' : '', {
          ...request, password: fields.password,
          ...(firstLogin ? { firstLogin: true } : { currentPassword: fields.currentPassword }),
        })
        if (firstLogin && user.role === 'WALK_IN') {
          window.location.replace('/login?setup=complete')
          return
        }
        if (firstLogin) setUser({ ...user, firstLogin: false })
        if (recovery && user) setUser(null)
      }
      setRequest({})
      setStep('done')
    } catch (err) {
      if (err.status === 429 && err.retryAfter > 0) setRemaining(err.retryAfter)
      if (err.status === 422 && recovery) setOffline(true)
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (step === 'done') return <div className="auth-form" role="status">
    <h2>{mode === 'phone' ? 'Phone number verified' : mode === 'name' ? 'Name updated' : 'Password changed'}</h2>
    <p>{recovery ? 'Sign in again with your new password.' : mode === 'phone' ? 'Use your new number the next time you sign in.' : 'Your changes have been saved.'}</p>
    <Link className="button button-primary" to={recovery ? '/login' : '/member'}>{recovery ? 'Sign in' : 'View profile'}</Link>
  </div>

  const coolingDown = remaining > 0 && step === mode
  return <form className="auth-form" key={step} onSubmit={submit} aria-busy={busy}>
    {step === 'name' && <Field name="name" label="Full name" autoComplete="name" minLength={2} maxLength={120} defaultValue={user.name} />}
    {(step === 'phone' || step === 'recovery') && <>
      {step === 'phone' && <p>Current number · +{user.phone}</p>}
      <Field name="phone" label={recovery ? 'Registered WhatsApp number' : 'New WhatsApp number'} type="tel" autoComplete="tel" maxLength={25} placeholder="0771234567" />
    </>}
    {firstLogin && <p>Your WhatsApp login is verified. Choose your own password within 15 minutes of signing in. You don’t need to enter the code again.</p>}
    {(step === 'phone' || (step === 'password' && !firstLogin)) && <Field name="currentPassword" label="Current password" type="password" autoComplete="current-password" maxLength={128} />}
    {step === 'code' && <>
      <p role="status">{{
        pending: 'Request received. Waiting for WhatsApp to send your code.',
        sent: 'Code sent. Check WhatsApp on ' + request.phone + '.',
        delivered: 'WhatsApp delivered your code to ' + request.phone + '.',
        delayed: 'Delivery is taking longer than expected. If no code arrives, request another one.',
        failed: 'WhatsApp could not confirm delivery. Check your number and request another code.',
        expired: 'This code has expired. Request another code.',
      }[delivery]}{!['expired', 'failed'].includes(delivery) && ' Codes expire 5 minutes after the request.'}</p>
      <Field name="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="000000" autoFocus />
    </>}
    {(step === 'password' || step === 'reset') && <>
      <Field name="password" label="New password" type="password" autoComplete="new-password" minLength={8} maxLength={128} pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}" aria-describedby="new-password-hint" />
      <span id="new-password-hint" className="field-hint">Use at least 8 characters with one uppercase letter, one lowercase letter and one number.</span>
      <Field name="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" minLength={8} maxLength={128} />
    </>}
    {error && <p className="form-status error" role="alert">{error}</p>}
    {offline && import.meta.env.DEV && <p className="auth-footer"><a href="https://globus-fitness.vercel.app/forgot-password">Reset on the live website</a></p>}
    <button type="submit" disabled={busy || coolingDown} className="button button-primary auth-submit">
      {busy ? 'Please wait…' : coolingDown ? 'Request a code in ' + remaining + 's' : firstLogin ? 'Set password' : actions[step]}
    </button>
    {(step === 'code' || step === 'reset') && <button className="account-restart" type="button" disabled={busy} onClick={restart}>
      {step === 'reset' ? 'Start again' : 'Change number or request another code'}
    </button>}
    {step === 'password' && <p className="auth-footer">
      <Link to="/forgot-password">Forgot password? Get a new WhatsApp code</Link>
    </p>}
    {recovery && <p className="auth-footer"><Link to="/login">Back to sign in</Link></p>}
  </form>
}

export function ForgotPassword() {
  return <section className="container auth-page">
    <div className="auth-shell">
      <div className="auth-copy">
        <p className="eyebrow">Member account</p>
        <h1>Reset password</h1>
        <p>Verify your WhatsApp number to choose a new password. Never share your code with anyone, including gym staff.</p>
      </div>
      <AccountForm mode="recovery" />
    </div>
  </section>
}

export function EditProfile() {
  const { user } = useAuth()
  const staff = user.role === 'WALK_IN'
  const [mode, setMode] = useState(staff || user.firstLogin ? 'password' : 'name')
  return <section className="profile-panel profile-editor">
    <h2>{user.firstLogin ? 'Set your password' : 'Edit profile'}</h2>
    {staff && !user.firstLogin && <p>This password is shared by your front desk and membership. Staff names and phone numbers are locked.</p>}
    {!staff && !user.firstLogin && <div className="profile-options" role="group" aria-label="Choose what to edit">
      {Object.entries({ name: 'Full name', phone: 'Phone number', password: 'Password' }).map(([key, title]) =>
        <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>{title}</button>)}
    </div>}
    <AccountForm key={mode} mode={mode} />
  </section>
}
