import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api.js'

export default function useFees(enabled = true) {
  const [fees, setFees] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let pending = false
    async function load() {
      if (pending || document.hidden) return
      pending = true
      try {
        const data = await api('/payments/fees', { cache: 'no-store', background: true, signal: controller.signal })
        if (controller.signal.aborted) return
        if (![data.monthly, data['day-pass']].every(n => Number.isSafeInteger(n) && n > 0)) throw Error()
        setFees(data)
        setError('')
      } catch {
        if (!controller.signal.aborted) {
          setFees(null)
          setError('Current fees unavailable.')
        }
      } finally { pending = false }
    }
    load()
    const timer = setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('focus', load)
    }
  }, [enabled, revision])
  return { fees, error, refresh }
}
