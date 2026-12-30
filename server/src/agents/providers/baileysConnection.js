import makeWASocket, { Browsers } from 'baileys'
import QRCode from 'qrcode'
import { acquire, idleState } from './baileysSessionStore.js'
import { receiveBatch, receipts, pn } from './baileysProvider.js'
import { cfg, baileys } from '../config.js'
import { Blocked } from './dialog360Provider.js'
import { httpError } from '../../utils/index.js'

const silent = {
  level: 'silent',
  child() {
    return this
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
}
const terminal = new Map([
  [401, 'logged-out'],
  [403, 'restricted'],
  [411, 'incompatible'],
  [440, 'replaced'],
  [500, 'invalid-session'],
])
const timeout = async (promise, ms) => {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timeout')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function createManager({ factory = makeWASocket, claim = acquire } = {}) {
  let state = 'disconnected',
    active,
    pending,
    retry,
    retryCount = 0,
    challenge,
    last,
    stopping = false
  let operations = Promise.resolve()
  const serial = (fn) => {
    const work = operations.then(fn)
    operations = work.catch(() => {})
    return work
  }
  const connected = () => state === 'connected' && !!active && Date.now() < active.until
  const status = (admin) => ({
    state: !cfg.WHATSAPP_ENABLED ? 'disabled' : state,
    phone: connected() ? pn(active.sock.user?.id) : '',
    name: connected() ? active.sock.user?.name || '' : '',
    last,
    attempts: retryCount,
    ...(admin && challenge?.admin === admin && challenge.expires > Date.now()
      ? { qr: challenge.qr, code: challenge.code, expires: challenge.expires, remainingMs: challenge.expires - Date.now() }
      : {}),
  })
  async function close(reason, restore = false, forget = false, logout = false) {
    clearTimeout(retry)
    retry = null
    challenge = null
    const current = active
    active = null
    state = reason
    if (!current) return
    clearTimeout(current.expiry)
    clearInterval(current.pulse)
    for (const [event, fn] of current.listeners) current.sock.ev.off(event, fn)
    let failed = false
    if (logout)
      try {
        await timeout(current.sock.logout(), 5000)
      } catch {
        failed = true
      }
    try {
      await timeout(Promise.resolve(current.sock.end(undefined)), 3000)
    } catch {
      failed = true
    }
    await current.store.flush().catch(() => {})
    try {
      await current.store.release(restore, forget)
    } catch (error) {
      if (restore) state = 'connection-error'
      throw error
    }
    if (failed && logout) state = 'unlink-on-phone'
  }
  function schedule(delay) {
    retry = setTimeout(
      () =>
        serial(() => start(pending, true)).catch(() => {
          state = 'connection-error'
        }),
      delay,
    )
    retry.unref()
  }
  async function disconnected(current, code) {
    if (current !== active) return
    console.warn('WhatsApp connection closed', Number.isInteger(code) ? code : 'unknown')
    if (terminal.has(code)) {
      pending = null
      return close(terminal.get(code), false, code === 401)
    }
    const restart = code === 515
    const allowed =
      !stopping && (restart || cfg.BAILEYS_AUTO_RECONNECT) && retryCount < cfg.BAILEYS_MAX_RECONNECT_ATTEMPTS
    const linked = !pending || restart
    if (restart || !allowed) pending = null
    // Slow retries use the database lease and must survive a process restart.
    const resume = linked && !stopping && (allowed || cfg.BAILEYS_AUTO_RECONNECT)
    await close(allowed ? 'reconnecting' : resume ? 'retry-wait' : 'disconnected', resume)
    if (allowed) {
      retryCount++
      schedule(restart ? 100 : Math.min(60000, 1000 * 2 ** (retryCount - 1)))
    }
  }
  async function start(pair, automatic = false) {
    if (!baileys || !cfg.WHATSAPP_ENABLED || stopping)
      throw httpError(409, 'Enable Baileys in the backend first.')
    if (active) throw httpError(409, 'A connection is already active.')
    clearTimeout(retry)
    challenge = null
    const store = await claim(undefined, undefined, automatic && !pair)
    if (!store) {
      if (automatic && !pair) {
        state = await idleState()
        return
      }
      throw httpError(409, 'Another instance owns this connection.')
    }
    last = store.connectedAt
    const linked = !!(store.state.creds.registered || (store.state.creds.me?.id && store.state.creds.account))
    if (!linked && store.state.creds.me) {
      // Interrupted phone-code pairing must not be treated as an authenticated login.
      delete store.state.creds.me
    }
    if (!linked && !pair) {
      await store.release(false)
      state = 'pairing-required'
      return
    }
    if (linked) pair = null
    pending = pair
    state = 'connecting'
    const since = Date.now()
    let sock
    try {
      sock = factory({
        auth: store.state,
        logger: silent,
        browser: Browsers.ubuntu('Chrome'),
        // Use Baileys' native 60s first QR and 20s renewal windows.
        connectTimeoutMs: cfg.BAILEYS_CONNECTION_TIMEOUT_MS,
        defaultQueryTimeoutMs: cfg.BAILEYS_MESSAGE_TIMEOUT_MS,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        shouldIgnoreJid: (jid) => !!jid && !jid.endsWith('@lid') && !jid.endsWith('@s.whatsapp.net'),
        generateHighQualityLinkPreview: false,
        emitOwnEvents: false,
      })
    } catch {
      state = 'connection-error'
      await store.release(linked && store.restore)
      throw httpError(503, 'Unable to initialize WhatsApp.')
    }
    const current = (active = { sock, store, since, listeners: [], until: Date.now() + 40000 })
    const fail = () =>
      serial(async () => {
        if (active !== current) return
        if (!pending && cfg.BAILEYS_AUTO_RECONNECT) return disconnected(current, 408)
        await close('session-error')
      }).catch(() => {})
    const on = (event, fn) => {
      const handler = (value) => {
        if (active !== current) return
        Promise.resolve()
          .then(() => active === current && fn(value))
          .catch(fail)
      }
      current.listeners.push([event, handler])
      sock.ev.on(event, handler)
    }
    current.pulse = setInterval(async () => {
      if (Date.now() >= current.until) return fail()
      const until = Date.now() + 40000
      try {
        await timeout(store.renew(), 8000)
        current.until = until
      } catch {
        fail()
      }
    }, 15000)
    current.pulse.unref()
    current.deadline = Date.now() + (pair ? 120000 : cfg.BAILEYS_CONNECTION_TIMEOUT_MS + 5000)
    current.expiry = setTimeout(
      () =>
        serial(
          () => current === active && (pending ? close('timed-out', false, true) : disconnected(current, 408)),
        ).catch(fail),
      current.deadline - Date.now(),
    )
    current.expiry.unref()
    on('creds.update', (update) => store.saveCreds(update))
    on('connection.update', (event) =>
      serial(async () => {
        if (active !== current) return
        if (event.connection === 'close')
          return disconnected(current, event.lastDisconnect?.error?.output?.statusCode)
        if (event.isNewLogin) {
          challenge = null
          pending = null
        }
        if (event.connection === 'open') {
          challenge = null
          pending = null
          clearTimeout(current.expiry)
          await store.saveCreds({}, true)
          state = 'connected'
          last = new Date()
          retryCount = 0
          return
        }
        if (!event.qr) return
        if (!pair) return close('pairing-required')
        if (!pending) return
        state = 'pairing'
        if (pair.phone) {
          if (current.requested) return
          current.requested = true
          const code = await timeout(sock.requestPairingCode(pair.phone), cfg.BAILEYS_MESSAGE_TIMEOUT_MS)
          challenge = { admin: pair.admin, code, expires: Date.now() + 60000 }
          clearTimeout(current.expiry)
          current.expiry = setTimeout(
            () => serial(() => current === active && close('timed-out', false, true)).catch(fail),
            60000,
          )
          current.expiry.unref()
        } else {
          // A registration refresh may replace the secret without extending the reference.
          const ref = event.qr.split(',', 1)[0]
          if (current.qrRef !== ref) {
            current.qrExpires = Math.min(current.deadline, Date.now() + (current.qrRef ? 20000 : 60000))
            current.qrRef = ref
          }
          const qr = await QRCode.toDataURL(event.qr, { margin: 4, width: 384 })
          challenge = { admin: pair.admin, qr, expires: current.qrExpires }
        }
      }),
    )
    let inbox = Promise.resolve()
    on('messages.upsert', (event) => {
      if (!connected()) return
      inbox = inbox
        .then(() => active === current && receiveBatch(sock, event, since))
        .catch(() => {
          console.warn('WhatsApp inbound processing failed')
        })
    })
    for (const event of ['messages.update', 'message-receipt.update'])
      on(event, (updates) =>
        receipts(sock, updates).catch(() => console.warn('WhatsApp receipt event unavailable')),
      )
  }
  return {
    connected,
    status,
    async ready() {
      const current = active
      if (!connected()) throw new Blocked('disconnected')
      try {
        await timeout(current.store.renew(), 5000)
      } catch {
        throw new Blocked('disconnected')
      }
      if (current !== active || !connected()) throw new Blocked('disconnected')
      return current.sock
    },
    action: (action, admin, phone) =>
      serial(async () => {
        if (!baileys || !cfg.WHATSAPP_ENABLED) throw httpError(409, 'Baileys is disabled.')
        if (action === 'cancel') {
          if (pending?.admin === admin) {
            pending = null
            await close('disconnected', false, true)
          }
        } else if (action === 'disconnect' || action === 'logout') {
          pending = null
          const logout = action === 'logout'
          if (!active) {
            const store = await claim()
            if (!store) throw httpError(409, 'Another instance owns this connection.')
            await store.release(false, logout)
            state = logout ? 'unlink-on-phone' : 'disconnected'
            clearTimeout(retry)
          } else await close(logout ? 'logged-out' : 'disconnected', false, logout, logout)
        } else if (['connect', 'pair', 'reconnect'].includes(action)) {
          if (action === 'connect' && active && pending?.admin === admin) return status(admin)
          retryCount = 0
          if (action === 'reconnect' && active) await close('disconnected')
          await start(action === 'reconnect' ? null : { admin, phone })
        } else throw httpError(400, 'Unknown connection action.')
        return status(admin)
      }),
    restore: () => serial(async () => {
      if (active || stopping || state === 'reconnecting') return
      try {
        await start(null, true)
      } catch (error) {
        state = 'connection-error'
        throw error
      }
    }),
    shutdown: () =>
      serial(async () => {
        stopping = true
        await close('disconnected', !pending, !!pending)
      }),
  }
}
export const connection = createManager()
