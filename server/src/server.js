import { connection } from './agents/providers/baileysConnection.js'
import { cfg, baileys } from './agents/config.js'
import { startWorker } from './agents/worker.js'
import app from './app.js'
import { env } from './config/env.js'
import { db } from './config/database.js'

try {
  await db.$queryRaw`SELECT 1`
} catch (error) {
  console.error(`Database connection failed (${error.code || error.name}). Check server configuration.`)
  await db.$disconnect()
  process.exit(1)
}

const server = app.listen(env.port, () => {
  console.info(`Globus Fitness API: http://localhost:${env.port}`)
  if (!env.production) {
    console.info(`Globus Fitness Website: ${env.clientOrigin}`)
  }
})

server.on('error', (error) => {
  console.error(`Unable to start API (${error.code || 'unknown error'}).`)
  process.exit(1)
})

const stopWorker = startWorker()
let restoreTimer
if (baileys && cfg.WHATSAPP_ENABLED && cfg.BAILEYS_AUTO_RECONNECT) {
  const restore = () =>
    connection.restore().catch(() => console.warn('WhatsApp session unavailable. Check configuration.'))
  void restore()
  restoreTimer = setInterval(() => {
    if (['standby', 'waiting-for-owner', 'pairing-required'].includes(connection.status().state)) void restore()
  }, 30000)
  restoreTimer.unref()
}
async function shutdown() {
  clearInterval(restoreTimer)
  stopWorker()
  await connection.shutdown().catch(() => {})
  server.close(async () => {
    await db.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
