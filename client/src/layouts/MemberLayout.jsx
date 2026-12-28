import { useState } from 'react'
import { Navigate, NavLink, Outlet } from 'react-router'
import { useAuth } from '../context/AuthContext.js'
import WorkoutBackdrop from '../components/home/WorkoutBackdrop.jsx'

export default function MemberLayout({ admin = false }) {
  const { user, loading, error, refresh, logout } = useAuth()
  const [busy, setBusy] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  if (loading)
    return (
      <section className="container account-page" role="status">
        Loading your account…
      </section>
    )
  if (error)
    return (
      <section className="container account-page">
        <p role="alert">{error}</p>
        <button className="button button-outline" onClick={refresh}>
          Try again
        </button>
      </section>
    )
  if (!user) return <Navigate to="/login" replace />
  if (!admin && user.role === 'ADMIN') return <Navigate to="/admin" replace />
  if (admin && user.role !== 'ADMIN') return <Navigate to="/member" replace />
  async function signOut() {
    setBusy(true)
    setLogoutError('')
    try {
      await logout()
    } catch (error) {
      setLogoutError(error.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <WorkoutBackdrop dashboard>
      <section className="container account-page">
        <div className="account-heading">
          <div className="account-identity">
            <span className="account-initial" aria-hidden="true">
              {user.name.trim().slice(0, 1)}
            </span>
            <div>
              <p className="eyebrow">{admin ? 'Club administrator' : 'Member area'}</p>
              <p className="account-name">{user.name}</p>
            </div>
          </div>
          <button className="button button-outline button-small" disabled={busy} onClick={signOut}>
            {busy ? 'Signing out…' : 'Log out'}
          </button>
        </div>
        {!admin && <nav className="account-nav" aria-label="Account navigation">
          <NavLink to="/member" end>
            My profile
          </NavLink>
          <NavLink to="/member/payments">Payments</NavLink>
        </nav>}
        {logoutError && (
          <p role="alert" className="form-status error">
            {logoutError}
          </p>
        )}
        <Outlet />
      </section>
    </WorkoutBackdrop>
  )
}
