import { useCallback, useEffect, useState } from 'react'
import ClubIntro from '../components/common/ClubIntro.jsx'
import { AuthContext } from './AuthContext.js'
import { api } from '../services/api.js'

export default function AuthProvider({ children }) {
  const [starting, setStarting] = useState(true)
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try { setUser((await api('/auth/me')).user) }
    catch (error) {
      if (error.status === 401) setUser(null)
      else setError(error.message)
    } finally { setLoading(false) }
  }, [])
  useEffect(() => {
    let controller
    let disposed = false
    let retry
    const deadline = Date.now() + 75000
    async function connect() {
      controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 15000)
      const request = { signal: controller.signal, cache: 'no-store' }
      try {
        const ready = await api('/ready', request)
        if (ready.status !== 'ok' || ready.database !== 'connected') throw new Error('Service starting')
        const session = await api('/auth/me', request).catch(err => {
          if (err.status === 401) return { user: null }
          throw err
        })
        if (!disposed && session.user) setUser(current => current ?? session.user)
      } catch {
        if (disposed) return
        if (Date.now() < deadline) {
          retry = setTimeout(connect, 3000)
          return
        }
        setError('The gym service is unavailable. Please refresh to try again.')
      } finally {
        clearTimeout(timeout)
      }
      if (!disposed) {
        setLoading(false)
        setStarting(false)
      }
    }
    connect()
    return () => {
      disposed = true
      controller.abort()
      clearTimeout(retry)
    }
  }, [])
  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }) }
    catch (error) { if (error.status !== 401) throw error }
    setUser(null)
  }
  if (starting) return <ClubIntro onBrowse={() => setStarting(false)} />
  return <AuthContext.Provider value={{ user, setUser, loading, error, refresh, logout }}>{children}</AuthContext.Provider>
}
