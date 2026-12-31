import { useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { useAuth } from '../context/AuthContext.js'
import WorkoutBackdrop from '../components/home/WorkoutBackdrop.jsx'

export default function MemberLayout({ admin = false }) {
  const { user, loading, error, expired, logout } = useAuth()
  const { pathname } = useLocation()
  const [busy, setBusy] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  if (loading)
    return (
      <section className="container account-page" role="status">
        Loading your account…
      </section>
    )
  if (error) return null
  if (!user) return <Navigate to="/login" state={{ expired, requiresLogin: true }} replace />
  const staff = ['ADMIN', 'WALK_IN'].includes(user.role)
  const dual = user.role === 'WALK_IN' && !!user.staffMemberSince
  const setup = user.role === 'WALK_IN' && user.firstLogin
  if (setup && pathname !== '/member/edit') return <Navigate to="/member/edit" replace />
  if (!setup && !admin && staff && !dual) return <Navigate to="/admin" replace />
  if (admin && !staff) return <Navigate to="/member" replace />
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
              <p className="eyebrow">{setup ? 'Staff setup' : admin && user.role === 'WALK_IN' ? 'Front desk' : admin ? 'Club administrator' : 'Member area'}</p>
              <p className="account-name">{user.name}</p>
            </div>
          </div>
          <button className="button button-outline button-small" disabled={busy} onClick={signOut}>
            {busy ? 'Signing out…' : 'Log out'}
          </button>
        </div>
        {dual && !setup && <nav className="staff-mode account-switch" aria-label="Switch workspace">
          <NavLink className={'button button-small ' + (admin ? 'button-primary' : 'button-outline')} to="/admin">Front desk</NavLink>
          <NavLink className={'button button-small ' + (!admin ? 'button-primary' : 'button-outline')} to="/member">My membership</NavLink>
        </nav>}
        {!admin && !setup && <nav className="account-nav" aria-label="Account navigation">
          <NavLink to="/member" end>
            My profile
          </NavLink>
          <NavLink to="/member/payments">Payments</NavLink>
          <NavLink to="/member/edit">Edit profile</NavLink>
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
