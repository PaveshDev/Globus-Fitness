import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { api } from '../../services/api.js'
import { accountPath, useAuth } from '../../context/AuthContext.js'

export default function Login() {
  const { user, setUser } = useAuth()
  const { state, search } = useLocation()
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api('/auth/login', { method: 'POST', body: { phone, password } })
      setUser(result.user)
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  if (user) return <Navigate to={user.firstLogin ? '/member/edit' : accountPath(user)} replace />
  return (
    <section className="container auth-page">
      <div className="auth-shell">
        <div className="auth-copy"><p className="eyebrow">CLUB LOGIN</p><h1>Welcome back</h1><p>Sign in with your registered phone number to access your member profile or admin dashboard.</p></div>
        <form className="auth-form" onSubmit={submit}>
          {search === '?setup=complete' && !error && <p role="status">Password saved. Sign in with your new staff password.</p>}
          {state?.requiresLogin && !error && <p className="form-status" role="status">
            {state.expired ? 'Your session expired. Please sign in again.' : 'Please sign in to continue. Your session may have expired.'}
          </p>}
          <div className="field-group"><label htmlFor="login-phone">Phone number</label><input id="login-phone" type="tel" autoComplete="username" placeholder="0771234567" required maxLength={25} value={phone} onChange={(event) => setPhone(event.target.value)} /></div>
          <div className="field-group"><label htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></div>
          <p className="auth-footer"><Link to="/forgot-password">Forgot password?</Link></p>
          {error && <p className="form-status error" role="alert">{error}</p>}
          <button type="submit" className="button button-primary auth-submit" disabled={busy}>{busy ? 'Signing in…' : 'Login'}</button>
          <p className="auth-footer">New to Globus? <Link to="/register">Register now</Link></p>
        </form>
      </div>
    </section>
  )
}
