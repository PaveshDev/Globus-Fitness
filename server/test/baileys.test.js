import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'

const phone = '94770000000'
Object.assign(process.env, {
  DATABASE_URL: 'postgresql://localhost/unused',
  JWT_SECRET: randomUUID(),
  AI_ENABLED: 'false',
  WHATSAPP_PROVIDER: 'baileys',
  WHATSAPP_MODE: 'test',
  WHATSAPP_ENABLED: 'true',
  WHATSAPP_LIVE_SEND_ENABLED: 'false',
  BAILEYS_SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  BAILEYS_TEST_RECIPIENTS: '0770000000',
  BAILEYS_AUTO_RECONNECT: 'true',
  WHATSAPP_ACCESS_TOKEN: '',
  DIALOG360_API_KEY: '',
})
const { seal, unseal, authStore } = await import('../src/agents/providers/baileysSessionStore.js')
const { createManager } = await import('../src/agents/providers/baileysConnection.js')
const { baileysPayload, identify, incomingEvent, encodeMedia, retrieveMedia, sendText } = await import(
  '../src/agents/providers/baileysProvider.js'
)
const { outgoing } = await import('../src/agents/whatsapp.js')
const jid = phone + '@s.whatsapp.net'

test('Baileys encrypted state authenticates the session and binary keys, serializes overlapping changes', async () => {
  const writes = []
  const store = authStore({ creds: {}, records: {} }, async (data) => {
    await wait(2)
    writes.push(seal(data, 'test'))
  })
  const key = randomBytes(32)
  await Promise.all([
    store.state.keys.set({ session: { id: key } }),
    store.saveCreds({ registered: true, pairingCode: 'demo' }),
  ])
  const blob = writes.at(-1)
  assert.equal(blob.includes(key), false)
  const result = unseal(blob, 'test')
  assert.equal(result.creds.registered, true)
  assert.equal(result.creds.pairingCode, undefined)
  assert.deepEqual(Object.values(result.records)[0], key)
  assert.throws(() => unseal(blob, 'other'))
  blob[20] ^= 1
  assert.throws(() => unseal(blob, 'test'))
})
test('Baileys ignores inactive provider settings and refuses unknown recipients and opted-out members', () => {
  const p = { optedAt: new Date() }
  assert.deepEqual(outgoing(phone, p, 'welcome', 'message'), { phone, body: 'message' })
  assert.throws(() => baileysPayload('94771111111', p, 'private'), /recipient/)
  assert.throws(() => baileysPayload(phone, { ...p, stoppedAt: new Date() }, 'test'), /consent/)
  assert.throws(() => baileysPayload(phone, {}, 'test'), /consent/)
})
test('PN, LID and private sender validation reject conflicting mappings, groups, own and historical events', async () => {
  const sock = { signalRepository: { lidMapping: { getPNForLID: async () => jid } } }
  assert.equal(await identify(sock, { remoteJid: phone + ':3@s.whatsapp.net' }), phone)
  assert.equal(await identify(sock, { remoteJid: '123@lid' }), phone)
  assert.equal(await identify({}, { remoteJid: '123@lid' }), '')
  assert.equal(await identify(sock, { remoteJid: '123@lid', remoteJidAlt: '94771111111@s.whatsapp.net' }), '')
  for (const remoteJid of ['123@g.us', 'status@broadcast', '123@newsletter'])
    assert.equal(await identify(sock, { remoteJid }), '')
  const msg = {
    key: { remoteJid: jid, id: 'a', fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: 'Hi' },
  }
  assert.equal((await incomingEvent(sock, msg, Date.now())).from, phone)
  assert.equal(await incomingEvent(sock, msg, Date.now() + 5000), undefined)
  msg.key.fromMe = true
  assert.equal(await incomingEvent(sock, msg, Date.now()), undefined)
})
test('Baileys receipt streams validate PNG, JPEG, WebP and PDF, detect altered bytes and wrong recipients', async () => {
  const canvas = createCanvas(4, 4)
  for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']) {
    const bytes =
      mime === 'application/pdf' ? Buffer.from('%PDF-1.4\n1 0 obj\nendobj\n%%EOF') : canvas.toBuffer(mime)
    const descriptor = {
      directPath: '/v/mock',
      fileSha256: createHash('sha256').update(bytes).digest(),
      fileLength: bytes.length,
      mediaKey: randomBytes(32),
      mimetype: mime,
    }
    const envelope = encodeMedia({ documentMessage: descriptor }, phone)
    const file = await retrieveMedia(envelope, phone, () => Readable.from([bytes]))
    assert.deepEqual(file.bytes, bytes)
    await assert.rejects(retrieveMedia(envelope, phone, () => Readable.from([bytes, bytes])))
    await assert.rejects(retrieveMedia(envelope, '94771111111', () => Readable.from([bytes])))
    assert.equal(
      encodeMedia({ documentMessage: { ...descriptor, directPath: '//example.org' } }, phone),
      null,
    )
  }
})
function fake() {
  const sockets = [],
    releases = []
  let logout = false
  const store = {
    state: { creds: {} },
    renew: async () => {},
    flush: async () => {},
    saveCreds: async (data) => Object.assign(store.state.creds, data),
    release: async (...args) => releases.push(args),
  }
  const manager = createManager({
    claim: async () => store,
    factory: (options) => {
      const sock = {
        options,
        ev: new EventEmitter(),
        user: { id: jid, name: 'Mock' },
        requestPairingCode: async () => 'SYNTHETIC',
        end: async () => {},
        logout: async () => {
          logout = true
        },
      }
      sockets.push(sock)
      return sock
    },
  })
  return { manager, sockets, releases, store, loggedOut: () => logout }
}
test('QR visible only to initiator, cancellation disposes listeners, pairing clears on open and logout invalidates', async () => {
  const { manager, sockets, releases, loggedOut } = fake()
  await manager.action('connect', 'admin')
  sockets[0].ev.emit('connection.update', { qr: 'synthetic' })
  for (let i = 0; i < 100 && !manager.status('admin').qr; i++) await wait(10)
  assert.ok(manager.status('admin').qr?.startsWith('data:image/png'))
  assert.equal(sockets[0].options.qrTimeout, undefined)
  const first = manager.status('admin')
  assert.ok(first.remainingMs > 55000 && first.remainingMs <= 60000)
  assert.equal((await manager.action('connect', 'admin')).expires, first.expires)
  sockets[0].ev.emit('connection.update', { qr: 'synthetic,new-secret' })
  for (let i = 0; i < 100 && manager.status('admin').qr === first.qr; i++) await wait(10)
  assert.notEqual(manager.status('admin').qr, first.qr)
  assert.equal(manager.status('admin').expires, first.expires)
  sockets[0].ev.emit('connection.update', { qr: 'next,secret' })
  for (let i = 0; i < 100 && manager.status('admin').expires === first.expires; i++) await wait(10)
  assert.ok(manager.status('admin').remainingMs <= 20000)
  assert.equal(manager.status('other').qr, undefined)
  await manager.action('cancel', 'admin')
  assert.equal(sockets[0].ev.listenerCount('connection.update'), 0)
  assert.equal(manager.status('admin').qr, undefined)
  await manager.action('pair', 'admin', phone)
  sockets[1].ev.emit('connection.update', { qr: 'synthetic' })
  await wait(10)
  assert.ok(manager.status('admin').code)
  sockets[1].ev.emit('connection.update', { connection: 'open' })
  await wait(10)
  assert.equal(manager.status('admin').code, undefined)
  assert.ok(manager.connected())
  await manager.action('logout', 'admin')
  assert.ok(loggedOut())
  assert.deepEqual(releases.at(-1), [false, true])
})
test('restart required replaces one socket, terminal close stops and disconnected sends stay unsent', async () => {
  const { manager, sockets, store } = fake()
  store.state.creds.registered = true
  await manager.restore()
  const disconnect = (code) =>
    sockets.at(-1).ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: code } } },
    })
  disconnect(515)
  await wait(180)
  assert.equal(sockets.length, 2)
  assert.equal(sockets[0].ev.listenerCount('messages.upsert'), 0)
  disconnect(440)
  await wait(10)
  assert.equal(manager.status().state, 'replaced')
  await assert.rejects(sendText(manager, { phone, body: 'hello' }), /disconnected/)
  await manager.shutdown()
})

test('a late cancel after phone confirmation cannot erase the linked device', async () => {
  const { manager, sockets, releases } = fake()
  await manager.action('connect', 'admin')
  sockets[0].ev.emit('connection.update', { isNewLogin: true })
  await wait(10)
  await manager.action('cancel', 'admin')
  assert.equal(releases.length, 0)
  sockets[0].ev.emit('connection.update', { connection: 'open' })
  await wait(10)
  assert.ok(manager.connected())
  await manager.shutdown()
  assert.deepEqual(releases.at(-1), [true, false])
})

test('temporary outage preserves restore after fast retries, explicit disconnect stops it', async t => {
  const { cfg } = await import('../src/agents/config.js')
  const max = cfg.BAILEYS_MAX_RECONNECT_ATTEMPTS
  t.after(() => { cfg.BAILEYS_MAX_RECONNECT_ATTEMPTS = max })
  cfg.BAILEYS_MAX_RECONNECT_ATTEMPTS = 0
  const { manager, sockets, releases, store } = fake()
  store.state.creds.registered = true
  await manager.restore()
  sockets[0].ev.emit('connection.update', {connection:'close', lastDisconnect:{error:{output:{statusCode:408}}}})
  await wait(10)
  assert.equal(manager.status().state,'retry-wait')
  assert.deepEqual(releases.at(-1),[true,false])
  await manager.restore()
  assert.equal(sockets.length,2)
  await manager.action('disconnect','admin')
  assert.deepEqual(releases.at(-1),[false,false])
})
