import { randomUUID, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { BufferJSON, initAuthCreds, proto } from 'baileys'
import { db } from '../../config/database.js'
import { cfg } from '../config.js'

const key = () => Buffer.from(process.env.BAILEYS_SESSION_ENCRYPTION_KEY || '', 'base64')
export function seal(value, context) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(Buffer.from(context))
  const encrypted = cipher.update(JSON.stringify(value, BufferJSON.replacer), 'utf8')
  return Buffer.concat([iv, encrypted, cipher.final(), cipher.getAuthTag()])
}

export function unseal(bytes, context) {
  const raw = Buffer.from(bytes)
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(raw.subarray(-16))
  return JSON.parse(
    Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString(),
    BufferJSON.reviver,
  )
}

// Read only metadata when automatic restoration cannot claim the session.
export async function idleState(client = db, id = cfg.BAILEYS_SESSION_ID) {
  const [row] = await client.$queryRaw`SELECT "auth" IS NOT NULL AS saved,
    "owner" IS NOT NULL AND "leaseUntil" > clock_timestamp() AS busy
    FROM "WhatsAppSession" WHERE "id"=${id}`
  if (row?.busy) return 'waiting-for-owner'
  return row?.saved ? 'standby' : 'pairing-required'
}

// A fresh owner token fences each socket generation, including callbacks from an old socket.
export async function acquire(client = db, id = cfg.BAILEYS_SESSION_ID, restoreOnly = false) {
  const owner = randomUUID()
  if (!restoreOnly) await client.whatsAppSession.upsert({ where: { id }, create: { id }, update: {} })
  const [row] = await client.$queryRaw`UPDATE "WhatsAppSession" SET "owner"=${owner},
    "leaseUntil"=clock_timestamp()+interval '60 seconds'
    WHERE "id"=${id} AND ("owner" IS NULL OR "leaseUntil" <= clock_timestamp())
    AND (NOT ${restoreOnly} OR "restore") RETURNING "auth","connectedAt","restore"`
  if (!row) return null
  const release = async (restore, forget = false) => {
    await client.whatsAppSession.updateMany({
      where: { id, owner },
      data: {
        owner: null,
        leaseUntil: null,
        restore,
        ...(forget && { auth: null, connectedAt: null }),
      },
    })
  }
  const renew = async () => {
    const count =
      await client.$executeRaw`UPDATE "WhatsAppSession" SET "leaseUntil"=clock_timestamp()+interval '60 seconds'
      WHERE "id"=${id} AND "owner"=${owner} AND "leaseUntil">clock_timestamp()`
    if (count !== 1) throw Error('Lease lost')
  }
  const persist = async (blob, connected) => {
    const count = await client.$executeRaw`UPDATE "WhatsAppSession" SET "auth"=${blob},
      "connectedAt"=CASE WHEN ${connected} THEN clock_timestamp() ELSE "connectedAt" END,
      "restore"=("restore" OR ${connected})
      WHERE "id"=${id} AND "owner"=${owner} AND "leaseUntil">clock_timestamp()`
    if (count !== 1) throw Error('Lease lost')
  }
  try {
    const state = row.auth ? unseal(row.auth, 'auth:' + id) : { creds: initAuthCreds(), records: {} }
    return {
      ...authStore(state, (snapshot, connected) => persist(seal(snapshot, 'auth:' + id), connected)),
      release,
      renew,
      connectedAt: row.connectedAt,
      restore: row.restore,
    }
  } catch {
    await release(row.restore)
    throw Error('Session unavailable')
  }
}

export function authStore({ creds, records }, write) {
  let tail = Promise.resolve()
  const save = (mutate, connected = false) => {
    const next = tail.then(async () => {
      mutate?.()
      // Include every Signal key category, including device-list, tctoken and LID mappings.
      await write({ creds: { ...creds, pairingCode: undefined }, records }, connected)
    })
    tail = next
    return next
  }
  const decode = (type, value) =>
    type === 'app-state-sync-key' && value ? proto.Message.AppStateSyncKeyData.fromObject(value) : value
  const keys = {
    async get(type, ids) {
      await tail
      const result = Object.create(null)
      for (const id of ids) {
        const v = records[JSON.stringify([type, id])]
        if (v != null) result[id] = decode(type, v)
      }
      return result
    },
    set: (data) =>
      save(() => {
        for (const [type, items] of Object.entries(data))
          for (const [id, value] of Object.entries(items)) {
            const k = JSON.stringify([type, id])
            if (value == null) delete records[k]
            else records[k] = value
          }
      }),
    clear: () =>
      save(() => {
        records = {}
      }),
    async *list(type) {
      await tail
      for (const [k, v] of Object.entries(records)) {
        const [category, id] = JSON.parse(k)
        if (category === type) yield [id, decode(type, v)]
      }
    },
  }
  return {
    state: { creds, keys },
    flush: () => tail,
    saveCreds: (update = {}, connected = false) => save(() => Object.assign(creds, update), connected),
  }
}
