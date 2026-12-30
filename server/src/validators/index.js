import { httpError } from '../utils/index.js'

const unsafeText = /[<>\p{Cc}\u202a-\u202e\u2066-\u2069]/u

export function normalizePhone(value) {
  if (typeof value !== 'string' || value.length > 25 || !/^\+?[\d ()-]{9,25}$/.test(value)) return ''
  let digits = value.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `94${digits.slice(1)}`
  else if (digits.length === 9) digits = `94${digits}`
  return /^94[1-9]\d{8}$/.test(digits) ? digits : ''
}

export function validName(name) {
  return typeof name === 'string' && name.length >= 2 && name.length <= 120 && !unsafeText.test(name) && /\p{L}/u.test(name)
}

export function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128 &&
    /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password)
}

export function registration(body = {}) {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const phone = normalizePhone(body.phone)
  const password = typeof body.password === 'string' ? body.password : ''
  const fields = {}
  if (!validName(name)) fields.name = 'Enter a valid name between 2 and 120 characters.'
  for (const key of ['whatsappConsent', 'groupConsent']) {
    if (body[key] !== undefined && typeof body[key] !== 'boolean') fields[key] = 'Expected a true or false value.'
  }
  if (!phone) fields.phone = 'Enter a valid Sri Lankan phone number.'
  if (!validPassword(password)) {
    fields.password = 'Use 8–128 characters with uppercase, lowercase, and a number.'
  }
  if (Object.keys(fields).length) throw httpError(400, 'Please check your registration details.', fields)
  return { name, phone, password }
}

export function checkoutInput(body = {}) {
  const fields = {}
  const limits = { planId: 50, billingName: 120, billingEmail: 254, billingAddress: 250, billingCity: 100 }
  const result = {}
  for (const [key, max] of Object.entries(limits)) {
    result[key] = typeof body[key] === 'string' ? body[key].trim() : ''
    if (!result[key] || result[key].length > max || unsafeText.test(result[key])) fields[key] = `Enter valid text up to ${max} characters.`
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.billingEmail)) fields.billingEmail = 'Enter a valid email address.'
  if (!isUuid(body.idempotencyKey)) fields.idempotencyKey = 'A valid checkout request ID is required.'
  if (Object.keys(fields).length) throw httpError(400, 'Please check your billing details.', fields)
  return { ...result, idempotencyKey: body.idempotencyKey }
}

export const isUuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

