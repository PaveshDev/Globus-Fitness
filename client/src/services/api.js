export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api'

export async function api(path, { body, background = false, ...options } = {}) {
  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options, credentials: 'include',
      headers: { 'X-Requested-With': 'GlobusFitness', ...(body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    if (!background) window.dispatchEvent(new Event('club:unavailable'))
    throw new Error('Unable to reach the gym service. Check your connection and try again.', { cause: error })
  }
  if (!background && response.status >= 500) window.dispatchEvent(new Event('club:unavailable'))
  if (!background && response.status === 401 && (!path.startsWith('/auth/') || path.startsWith('/auth/profile/'))) {
    window.dispatchEvent(new Event('club:expired'))
  }
  if (response.status === 204) return null
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(data.message || 'Something went wrong. Please try again.'), {
    status: response.status, fields: data.fields, retryAfter: Number(response.headers.get('Retry-After') || data.fields?.retryAfter),
  })
  return data
}
