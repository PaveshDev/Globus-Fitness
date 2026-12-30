import { env } from '../config/env.js'
import { httpError } from '../utils/index.js'

export function transport(req, res, next) {
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (env.production) {
    if (!req.secure && req.path !== '/api/health') return res.status(403).json({ message: 'HTTPS required.' })
    res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://res.cloudinary.com; media-src 'self' https://res.cloudinary.com; frame-src 'self' blob: https://maps.google.com https://www.google.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests")
  }
  next()
}

export function security(req, res, next) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.path !== '/api/payments/payhere/notify') {
    // Fetch sends this header; cross-origin HTML forms cannot. CORS only allows our frontend.
    if (req.get('X-Requested-With') !== 'GlobusFitness' || (req.get('Origin') && req.get('Origin') !== env.clientOrigin)) {
      throw httpError(403, 'Request origin is not allowed.')
    }
  }
  next()
}

// Single-process limiter. Use a shared gateway/Redis limiter when scaling to multiple instances.
export function rateLimit(limit = 20, windowMs = 15 * 60_000, keyFor = req => req.ip) {
  const requests = new Map()
  const cleanup = setInterval(() => {
    for (const [key, entry] of requests) if (entry.reset <= Date.now()) requests.delete(key)
  }, windowMs)
  cleanup.unref()
  return (req, res, next) => {
    const key = keyFor(req)
    if (!key) return next()
    let entry = requests.get(key)
    if (!entry && requests.size >= 50_000) throw httpError(429, 'Too many requests. Try again later.')
    if (!entry || entry.reset <= Date.now()) {
      entry = { count: 0, reset: Date.now() + windowMs }
      requests.set(key, entry)
    }
    entry.count += 1
    if (entry.count > limit) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - Date.now()) / 1000))
      throw httpError(429, 'Too many attempts. Please try again later.')
    }
    next()
  }
}
