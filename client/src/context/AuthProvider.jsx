import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import ClubIntro from '../components/common/ClubIntro.jsx'
import { AuthContext } from './AuthContext.js'
import { api } from '../services/api.js'

export default function AuthProvider({ children }) {
  const { pathname } = useLocation()
  const [user, saveUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [issue, setIssue] = useState(navigator.onLine ? '' : 'offline')
  const [retrying, setRetrying] = useState(false)
  const [expired, setExpired] = useState(false)
  const pending = useRef(null)
  const protectedPage = /^\/(admin|member)(\/|$)/.test(pathname)

  const setUser = useCallback(value => {
    pending.current?.abort()
    saveUser(value)
    setLoading(false)
    setRetrying(false)
    setError('')
    setExpired(false)
    setIssue('')
  }, [])

  const connect = useCallback(async (manual = false) => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    const timeout = setTimeout(() => controller.abort('timeout'), 15000)
    try {
      const options = { signal, cache: 'no-store', background: true }
      const ready = await api('/ready', options)
      if (ready.status !== 'ok' || ready.database !== 'connected') throw new Error('Unavailable')
      const session = await api('/auth/me', options).catch(err => {
        if (err.status === 401) return { user: null }
        throw err
      })
      if (signal.aborted) return
      if (!session.user && manual) setExpired(true)
      saveUser(session.user)
      setError('')
      if (manual) setIssue('')
    } catch {
      if (signal.aborted && signal.reason !== 'timeout') return
      setError('Unable to connect to the gym.')
      if (manual) setIssue(navigator.onLine ? 'service' : 'offline')
    } finally {
      clearTimeout(timeout)
      if (!signal.aborted || signal.reason === 'timeout') {
        setLoading(false)
        setRetrying(false)
      }
    }
  }, [])

  const retry = useCallback(() => {
    setError('')
    setRetrying(true)
    void connect(true)
  }, [connect])

  useEffect(() => {
    const offline = () => setIssue('offline')
    const unavailable = () => setIssue(navigator.onLine ? 'service' : 'offline')
    const online = retry
    const expire = () => {
      setUser(null)
      setExpired(true)
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    window.addEventListener('club:unavailable', unavailable)
    window.addEventListener('club:expired', expire)
    const warmup = setTimeout(() => {
      if (navigator.onLine) void connect()
    }, 0)
    return () => {
      clearTimeout(warmup)
      pending.current?.abort()
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
      window.removeEventListener('club:unavailable', unavailable)
      window.removeEventListener('club:expired', expire)
    }
  }, [connect, retry, setUser])

  // A sleeping instance may take several attempts. Keep public pages usable throughout.
  useEffect(() => {
    if (!error || issue) return
    let attempt = 0
    let timer
    let stopped = false
    async function warmup() {
      await connect()
      attempt++
      if (!stopped && attempt < 4) timer = setTimeout(warmup, 3000 * 2 ** attempt)
    }
    timer = setTimeout(warmup, 3000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [connect, error, issue])

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }) }
    catch (error) { if (error.status !== 401) throw error }
    setUser(null)
  }

  const recovery = issue || (protectedPage && (error || retrying) ? 'service' : '')
  return (
    <AuthContext.Provider value={{ user, setUser, loading, error, expired, logout }}>
      <div hidden={!!recovery} style={recovery ? undefined : { display: 'contents' }}>
        {recovery && protectedPage ? null : children}
      </div>
      {recovery && <ClubIntro mode={recovery} busy={retrying} onRetry={retry}
        onHome={() => { setIssue(''); setExpired(false) }} />}
    </AuthContext.Provider>
  )
}
