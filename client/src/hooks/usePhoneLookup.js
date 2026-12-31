import { useEffect, useState } from 'react'
import { api } from '../services/api.js'

export default function usePhoneLookup(phone, staff = false) {
  const [response, setResponse] = useState(null)
  const digits = phone.replace(/\D/g, '').replace(/^(?:94|0)/, '')
  const ready = digits.length >= (staff ? 4 : 6)
  const path = staff ? '/admin/staff/lookup' : '/admin/members/lookup'
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await api(path, { method: 'POST', body: { phone }, signal: controller.signal })
        if (!controller.signal.aborted) setResponse({ ...result, input: phone })
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ input: phone, error: error.message })
      }
    }, 260)
    return () => { clearTimeout(timer); controller.abort() }
  }, [phone, ready, path])
  const result = ready && response?.input === phone ? response : null
  return {
    pending: ready && !result,
    error: result?.error,
    matches: result?.matches,
    complete: result?.complete,
    selected: result?.complete ? result.matches[0] : null,
  }
}
