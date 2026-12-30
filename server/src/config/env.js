import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'

dotenv.config({
  path: fileURLToPath(new URL('../../.env', import.meta.url)),
  quiet: true,
})

const port = Number(process.env.PORT || 5000)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.')
}

export const env = {
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.RENDER === 'true',
  port,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  production: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET,
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  payhere: {
    merchantId: process.env.PAYHERE_MERCHANT_ID || '',
    merchantSecret: process.env.PAYHERE_MERCHANT_SECRET || '',
    sandbox: process.env.PAYHERE_SANDBOX !== 'false',
    publicApiUrl: process.env.PUBLIC_API_URL || '',
  },
}

if (!env.databaseUrl) throw new Error('Set DATABASE_URL in server/.env.')
if (env.production) {
  const origin = new URL(env.clientOrigin)
  if (origin.protocol !== 'https:' || origin.origin !== env.clientOrigin) {
    throw new Error('Set CLIENT_ORIGIN to the exact HTTPS site origin.')
  }
  if (env.payhere.publicApiUrl && new URL(env.payhere.publicApiUrl).protocol !== 'https:') {
    throw new Error('PUBLIC_API_URL must use HTTPS.')
  }
}
if (!env.jwtSecret || env.jwtSecret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.')

