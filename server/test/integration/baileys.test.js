import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID, randomInt } from 'node:crypto'
import { once } from 'node:events'

const local =
  process.env.NODE_ENV === 'test' &&
  process.env.DATABASE_URL &&
  new URL(process.env.DATABASE_URL).hostname === '127.0.0.1' &&
  new URL(process.env.DATABASE_URL).pathname === '/globus_agents_test'
test(
  'Baileys lease fencing, restoration, protected admin pairing, registration and delivery',
  { skip: !local },
  async (t) => {
    const phone = '9471' + randomInt(1000000, 9999999)
    const newStaff = '9472' + phone.slice(4), promote = '9473' + phone.slice(4)
    const cash = '9476' + phone.slice(4),
      unpaid = '9477' + phone.slice(4)
    const id = randomUUID()
    Object.assign(process.env, {
      WHATSAPP_GROUP_INVITE_URL: 'https://chat.whatsapp.com/SyntheticInviteCode012',
      WHATSAPP_PROVIDER: 'baileys',
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_MODE: 'test',
      WHATSAPP_LIVE_SEND_ENABLED: 'false',
      BAILEYS_SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      BAILEYS_SESSION_ID: id,
      BAILEYS_TEST_RECIPIENTS: [phone, cash, unpaid, newStaff, promote, '9475' + phone.slice(4)].join(','),
      BAILEYS_MAX_MESSAGES_PER_MINUTE: '30',
      ENABLE_BACKGROUND_WORKERS: 'false',
      AI_ENABLED: 'false',
      AI_PRIVACY_REVIEWED: 'true',
      PAYHERE_SANDBOX: 'true',
      BANK_NAME: 'Test bank',
      BANK_ACCOUNT_NAME: 'Test',
      BANK_ACCOUNT_NUMBER: '0000',
    })
    const { default: app } = await import('../../src/app.js')
    const { db } = await import('../../src/config/database.js')
    const { acquire, idleState } = await import('../../src/agents/providers/baileysSessionStore.js')
    const { connection } = await import('../../src/agents/providers/baileysConnection.js')
    const { receiveBatch, receipts, remoteId } = await import('../../src/agents/providers/baileysProvider.js')
    const { processOne } = await import('../../src/agents/worker.js')
    const { scope, enqueue } = await import('../../src/agents/supervisor.js')
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port + '/api'
    const post = (path, body, cookie = '') =>
      fetch(base + path, {
        method: 'POST',
        headers: { cookie, 'X-Requested-With': 'GlobusFitness', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const sent = []
    const adds = []
    const sock = {
      groupGetInviteInfo: async code => {
        assert.equal(code, 'SyntheticInviteCode012')
        return { id: '123@g.us' }
      },
      groupMetadata: async () => ({ participants: [] }),
      groupParticipantsUpdate: async (group, [jid], action) => {
        assert.equal(group, '123@g.us')
        assert.equal(action, 'add')
        adds.push(jid)
        return [{ status: jid.startsWith(cash) ? '403' : '200' }]
      },
      sendMessage: async (jid, content) => {
        sent.push({ jid, content })
        return { key: { id: 'out' + sent.length } }
      },
    }
    const { checkGroupAccess } = await import('../../src/agents/groupOnboarding.js')
    const self = { id: '123@lid', phoneNumber: phone + '@s.whatsapp.net' }
    const probe = {
      ...sock, user: { id: phone + ':1@s.whatsapp.net' },
      groupMetadata: async () => ({ participants: [self] }),
    }
    assert.equal(await checkGroupAccess(probe), 'admin-required')
    self.admin = 'admin'
    assert.equal(await checkGroupAccess(probe), 'can-add')
    const fallback = {
      ...probe,
      groupMetadata: async () => { throw Object.assign(Error(), { output: { statusCode: 500 } }) },
      groupFetchAllParticipating: async () => ({ '123@g.us': { participants: [self] } }),
    }
    assert.equal(await checkGroupAccess(fallback), 'can-add')
    fallback.groupFetchAllParticipating = async () => ({ 'other@g.us': { participants: [self] } })
    assert.equal(await checkGroupAccess(fallback), 'group-not-listed')
    const denied = async () => { throw Object.assign(Error('Access denied'), { output: { statusCode: 403 } }) }
    assert.equal(await checkGroupAccess({ ...probe, groupMetadata: denied }), 'metadata-403')
    assert.equal(await checkGroupAccess({ ...probe, groupGetInviteInfo: denied }), 'invite-403')
    assert.equal(adds.length, 0)
    assert.equal(sent.length, 0)
    let online = false
    t.mock.method(connection, 'connected', () => online)
    t.mock.method(connection, 'ready', async () => sock)
    const drain = async () => {
      for (let i = 0; i < 30; i++) if (!(await processOne())) return
    }
    try {
      assert.equal(await idleState(), 'pairing-required')
      const store = await acquire()
      assert.equal(await idleState(), 'waiting-for-owner')
      assert.equal(await acquire(), null)
      const bytes = randomBytes(32)
      await Promise.all([
        store.state.keys.set({ 'lid-mapping': { lid: 'secret-map' } }),
        store.state.keys.set({ session: { s: bytes } }),
        store.saveCreds({ me: { id: 'mock' } }, true),
      ])
      const row = await db.whatsAppSession.findUnique({ where: { id } })
      assert.ok(!Buffer.from(row.auth).includes('secret-map'))
      await store.release(true)
      const restored = await acquire(db, id, true)
      assert.equal(restored.state.creds.me.id, 'mock')
      assert.deepEqual((await restored.state.keys.get('session', ['s'])).s, bytes)
      assert.equal((await restored.state.keys.get('lid-mapping', ['lid'])).lid, 'secret-map')
      await assert.rejects(store.renew())
      await restored.release(false)
      assert.equal(await idleState(), 'standby')
      assert.equal(await acquire(db, id, true), null)
      const resumed = await acquire()
      await resumed.release(false, true)
      assert.equal(await idleState(), 'pairing-required')
      assert.equal((await db.whatsAppSession.findUnique({ where: { id } })).auth, null)
      const adminPassword = randomUUID() + 'Aa1'
      const register = async (number, whatsappConsent, password = randomUUID() + 'A7a') => {
        const r = await post('/auth/register', {
          name: 'Test Athlete',
          phone: number,
          nic: '99' + number.slice(1),
          password,
          whatsappConsent, groupConsent: true,
        })
        assert.equal(r.status, 201)
        return { ...(await r.json()).user, cookie: r.headers.get('set-cookie').split(';')[0] }
      }
      const user = await register(phone, true)
      const admin = await register('9470' + phone.slice(4), false, adminPassword)
      await db.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } })
      const get = (path, cookie) => fetch(base + path, { headers: { cookie } })
      assert.equal((await get('/admin/overview', user.cookie)).status, 403)
      const overview = await get('/admin/overview', admin.cookie)
      assert.equal(overview.status, 200)
      assert.equal((await overview.json()).members, await db.user.count({ where: { role: 'MEMBER' } }))
      const list = await (await get('/admin/members', admin.cookie)).json()
      assert.ok(list.members.every(member => member.id !== admin.id))
      assert.equal((await get('/payments/options', admin.cookie)).status, 403)
      assert.equal((await get('/payments/options', user.cookie)).status, 200)

      const path = '/admin/agents/connection'
      assert.equal((await fetch(base + path)).status, 401)
      assert.equal((await post(path + '/connect', {}, user.cookie)).status, 403)
      const response = await fetch(base + path, { headers: { cookie: admin.cookie } })
      assert.equal(response.status, 200)
      assert.match(response.headers.get('cache-control'), /no-store/)
      await drain()
      assert.equal(sent.length, 0)
      online = true
      await drain()
      assert.equal(sent.length, 1)
      assert.equal(sent[0].jid, phone + '@s.whatsapp.net')
      assert.match(sent[0].content.text, /Test bank/)
      assert.match(sent[0].content.text, /48 hours/)
      assert.match(sent[0].content.text, /WhatsApp chat/)
      assert.match(sent[0].content.text, /member dashboard/)
      assert.match(sent[0].content.text, /admin dashboard/)
      assert.doesNotMatch(sent[0].content.text, /soldier/)
      const outbound = () => db.agentJob.findUnique({ where: { remote: remoteId(phone, 'out1') } })
      assert.equal((await outbound()).delivery, 'accepted')
      const key = { id: 'out1', remoteJid: sent[0].jid, fromMe: true }
      for (const status of [2, 3, 4, 3]) await receipts(sock, [{ key, update: { status } }])
      await drain()
      assert.equal((await outbound()).delivery, 'read')
      const inbound = async (body, offset, sender = phone) =>
        receiveBatch(
          sock,
          {
            type: 'notify',
            messages: [
              {
                key: { ...key, remoteJid: sender + '@s.whatsapp.net', id: body, fromMe: false },
                messageTimestamp: Math.floor(Date.now() / 1000) + offset,
                message: { conversation: body },
              },
            ],
          },
          Date.now(),
        )
      const priorJobs = await db.agentJob.count()
      await inbound('What are the plans?', 1, unpaid)
      await inbound('START', 1, unpaid)
      await drain()
      assert.equal(await db.agentJob.count(), priorJobs)
      assert.equal(sent.length, 1)
      await inbound('STOP', 1)
      await inbound('STOP', 1)
      assert.equal(await db.agentJob.count({ where: { key: { startsWith: scope + 'incoming:' } } }), 1)
      assert.ok((await db.agentMembership.findFirst({ where: { userId: user.id } })).stoppedAt)
      await inbound('START', 2)
      assert.ok((await db.agentMembership.findFirst({ where: { userId: user.id } })).optedAt)
      await drain()
      const admit = (confirmed) =>
        post(
          '/admin/members/' + user.id + '/admit',
          { confirmed, method: 'transfer', reference: randomUUID() },
          admin.cookie,
        )
      assert.equal((await admit(false)).status, 400)
      assert.equal((await admit(true)).status, 200)
      await drain()
      assert.equal(sent.length, 2)
      assert.match(sent[1].content.text, /Payment confirmed/)
      assert.match(sent[1].content.text, /officially a soldier of Globus Fitness Club/)
      assert.match(sent[1].content.text, /one-time fee/)
      await enqueue(db, 1, 'send', 'late', user.id, { type: 'welcome' })
      await drain()
      assert.equal(sent.length, 2)
      const workouts = await db.agentJob.findMany({ where: { userId: user.id, key: { contains: ':send:workout:' } } })
      assert.equal(workouts.length, 1)
      assert.ok(+workouts[0].due - +workouts[0].created >= 9900)
      await db.agentJob.update({ where: { key: workouts[0].key }, data: { due: new Date() } })
      await drain()
      assert.equal(sent.length, 3)
      assert.match(sent[2].content.text, /FIRST MONTH WORKOUT PLAN/)
      assert.match(sent[2].content.text, /Friday — Cardio/)
      for (const number of [cash, unpaid]) {
        const registration = await post(
          '/admin/members/walk-in',
          {
            name: 'New member',
            phone: number,
            nic: '99' + number.slice(1),
            whatsappConsent: true, groupConsent: true,
            cashCollected: number === cash,
          },
          admin.cookie,
        )
        assert.equal(registration.status, 201)
        await drain()
        const only = sent.filter((m) => m.jid === number + '@s.whatsapp.net')
        assert.equal(only.length, number === cash ? 2 : 1)
        if (number === cash) {
          const temporary = only[0].content.text.match(/One-time password: (GF-[A-Za-z0-9_-]{16})/)?.[1]
          assert.ok(temporary)
          const login = () => post('/auth/login', { phone: number, password: temporary })
          assert.equal((await login()).status, 200)
          assert.equal((await login()).status, 401)
        }
        if (number === cash) assert.ok(only[1].content.text.includes(process.env.WHATSAPP_GROUP_INVITE_URL))
        assert.match(only[0].content.text, number === cash ? /Payment confirmed/ : /Test bank/)
      }
      assert.deepEqual(adds, [phone, cash].map(n => n + '@s.whatsapp.net'))
      assert.equal(await db.agentJob.count({ where: { agent: 7, kind: 'group', state: 'done' } }), 2)
      // The invite resolves, but the official phone cannot list the target group.
      const { onboard, inviteMember } = await import('../../src/agents/groupOnboarding.js')
      const groupJob = await db.agentJob.findFirst({ where: { userId: user.id, kind: 'group' } })
      const baseline = sent.length
      const originalMetadata = sock.groupMetadata
      const originalAdd = sock.groupParticipantsUpdate
      sock.groupMetadata = fallback.groupMetadata
      sock.groupFetchAllParticipating = async () => ({})
      assert.equal(await onboard(groupJob), 'invite-queued')
      assert.equal(await onboard(groupJob), 'invite-queued')
      assert.equal(adds.length, 2)
      sock.groupMetadata = originalMetadata
      sock.groupParticipantsUpdate = denied
      assert.equal(await onboard(groupJob), 'invite-queued')
      sock.groupParticipantsUpdate = async () => [{ status: '500' }]
      assert.equal(await onboard(groupJob), 'invite-queued')
      sock.groupMetadata = async () => ({ participants: [{ phoneNumber: phone + '@s.whatsapp.net' }] })
      assert.equal(await onboard(groupJob), 'already-joined')
      sock.groupMetadata = originalMetadata
      sock.groupParticipantsUpdate = originalAdd
      const invite = await db.agentJob.findFirst({ where: { userId: user.id, kind: 'send', agent: 7 } })
      assert.ok(!JSON.stringify(invite).includes('SyntheticInviteCode'))
      // Already present under an opaque WhatsApp ID, including a device suffix.
      sock.signalRepository = { lidMapping: {
        getLIDForPN: async jid => jid === phone + '@s.whatsapp.net' ? '54321:2@lid' : null,
      } }
      sock.groupMetadata = async () => ({ participants: [{ id: '54321@lid' }] })
      assert.equal(await onboard(groupJob), 'already-joined')
      assert.equal(await inviteMember(invite), null)
      sock.groupMetadata = async () => ({ participants: [{ id: phone + ':3@s.whatsapp.net' }] })
      assert.equal(await onboard(groupJob), 'already-joined')
      assert.equal(await inviteMember(invite), null)
      assert.equal(sent.length, baseline)
      assert.equal(adds.length, 2)
      sock.groupMetadata = originalMetadata
      delete sock.signalRepository
      const change = status => db.payment.update({ where: { id: groupJob.payload.paymentId }, data: { status } })
      await change('CHARGEDBACK')
      assert.equal(await inviteMember(invite), null)
      await change('PAID')
      await drain()
      assert.equal(sent.length, baseline + 1)
      assert.equal(sent.at(-1).jid, phone + '@s.whatsapp.net')
      assert.ok(sent.at(-1).content.text.includes(process.env.WHATSAPP_GROUP_INVITE_URL))
      const ask = async (sender, body) => {
        const before = sent.length
        await inbound(body, 4, sender)
        await drain()
        assert.equal(sent.length, before + 1, body)
        assert.equal(sent.at(-1).jid, sender + '@s.whatsapp.net')
        return sent.at(-1).content.text
      }
      assert.match(await ask(phone, 'What is my current plan?'), /Monthly membership/)
      assert.match(await ask(phone, 'When did I join?'), /Registered/)
      assert.match(await ask(phone, 'Show my payment history'), /Admission fee · LKR 2,500/)
      assert.match(await ask(phone, 'How much?'), /LKR 2,500/)
      assert.match(await ask(unpaid, 'Where are you and are you open now?'), /Akkaraipattu[\s\S]*(Open|Closed) now[\s\S]*Closed on Sundays/)
      assert.match(await ask(phone, 'ஞாயிறு திறக்குமா?'), /ஞாயிறு[\s\S]*விடுமுறை[\s\S]*திங்கள்[\s\S]*4 PM – 10 PM/)
      assert.match(await ask(phone, 'நாளை?'), /திறந்திருக்கும் நேரம்/)
      assert.match(await ask(phone, 'Can I contact the manager?'), /\+94 75 472 0246/)
      // Start the next simulated conversation outside this fixture's one-minute send window.
      await db.agentEvent.updateMany({
        where: { action: scope + 'attempt' },
        data: { created: new Date(Date.now() - 61000) },
      })
      const { ai } = await import('../../src/agents/provider.js')
      const coaching = []
      t.mock.method(ai, 'coach', async (question, language, preferences) => {
        coaching.push({ question, language, preferences })
        return { kind: 'advice', title: 'Meal ideas', breakfast: 'Green gram', lunch: 'Lentils', dinner: 'Quinoa and kale', swap: 'Choose seasonal greens.', followUp: 'Any preferences?' }
      })
      assert.match(await ask(unpaid, 'Give me a diet plan'), /payment verification/)
      assert.equal(coaching.length, 0)
      assert.match(await ask(phone, 'Give me a lean bulk diet plan for Rs. 600 per day'), /Meal ideas[\s\S]*Budget tip[\s\S]*seasonal greens/)
      assert.equal(coaching[0].preferences.budgetLkr, 600)
      assert.match(await ask(phone, 'Make it vegetarian'), /\*Lunch\*\nLentils[\s\S]*rice and local greens/)
      assert.equal(coaching[1].preferences.goal, 'lean bulk')
      assert.equal(coaching[1].preferences.food, 'vegetarian')
      assert.equal(coaching[1].language, 'en')
      assert.ok(!JSON.stringify(coaching).includes(phone))
      assert.match(await ask(phone, 'Diet plan for diabetes'), /healthcare professional/)
      assert.equal(coaching.length, 2)
      // The payment can be revoked after generation but before the sender runs.
      const admission = await db.payment.findFirst({ where: { userId: user.id, planId: 'admission', status: 'PAID' } })
      const queued = await enqueue(db, 1, 'send', 'stale-fitness', user.id, { type: 'reply', intent: 'fitness', body: 'Old coaching' })
      await db.payment.update({ where: { id: admission.id }, data: { status: 'CHARGEDBACK' } })
      const sentBefore = sent.length
      await drain()
      assert.equal(sent.length, sentBefore)
      assert.equal((await db.agentJob.findUnique({ where: { key: queued.key } })).state, 'suppressed')
      assert.match(await ask(phone, 'Bulking tips?'), /payment verification/)
      assert.equal(coaching.length, 2)
      await db.payment.update({ where: { id: admission.id }, data: { status: 'PAID' } })
      await ask(phone, 'Give me a simple meal plan')
      assert.equal(coaching.at(-1).preferences.mealPlan, true)
      await ask(phone, 'வொர்க் அவுட் பிளான் ஒண்டு தாங்கலன்')
      assert.equal(coaching.at(-1).preferences.mealPlan, false)
      assert.equal(coaching.at(-1).preferences.workoutPlan, true)
      assert.equal(coaching.at(-1).language, 'ta')
      await db.agentEvent.updateMany({ where: { action: scope + 'attempt' }, data: { created: new Date(Date.now() - 61000) } })
      assert.match(await ask(unpaid, 'Show recent payments'), /No confirmed payments/)
      assert.match(await ask(unpaid, 'How much do I owe?'), /Pay admission by/)
      assert.match(await ask(phone, 'When is my next payment?'), /Renewal price · LKR 3,000/)
      assert.match(await ask(unpaid, "Show my friend's payment history"), /contact the gym team/)
      assert.match(await ask(phone, 'What is my NIC?'), /contact the gym team/)
      const question = 'What are the available monthly plans?'
      const preview = await ask(unpaid, question)
      assert.match(preview, /Monthly membership · LKR 3,000/)
      assert.doesNotMatch(preview, /Reply with|Test bank/)
      const oldFees = { monthly: 3000, 'day-pass': 150 }
      const newFees = { monthly: 3450, 'day-pass': 225 }
      const update = (fees, previous = oldFees, session = admin.cookie, secret = adminPassword) =>
        post('/admin/fees', { fees, previous, adminPassword: secret }, session)
      assert.equal((await update(newFees, oldFees, user.cookie)).status, 403)
      assert.equal((await update(newFees, oldFees, admin.cookie, randomUUID())).status, 403)
      for (const value of [0, -1, 1.5, '150', 21474837]) {
        assert.equal((await update({ ...newFees, monthly: value })).status, 400)
      }
      assert.equal((await update({ ...newFees, admission: 100 })).status, 400)
      const paidProfile = await db.agentMembership.findFirst({ where: { userId: user.id, sandbox: true } })
      await enqueue(db, 1, 'send', 'check-fee', user.id, {
        type: 'renewal', plan: { id: 'monthly', amountMinor: 300000 }, coverage: 'Test coverage',
        expiry: paidProfile.expiry.toISOString(),
      })
      assert.equal((await update(newFees)).status, 200)
      try {
        assert.deepEqual(await (await get('/payments/fees', '')).json(), newFees)
        assert.equal((await update(oldFees)).status, 409)
        assert.equal((await post('/admin/members/cash', { planId: 'day-pass', confirmed: true,
          amountMinor: 15000, idempotencyKey: randomUUID() }, admin.cookie)).status, 409)
        assert.equal((await post('/payments/select-plan', { planId: 'monthly', amountMinor: 300000 }, user.cookie)).status, 409)
        await drain()
        assert.match(sent.at(-1).content.text, /3,450/)
        const quote = await ask(unpaid, 'What are the updated monthly plans?')
        assert.match(quote, /LKR 3,450/)
        assert.match(quote, /LKR 225/)
        assert.match(quote, /LKR 2,500/)
      } finally {
        assert.equal((await update(oldFees, newFees)).status, 200)
      }
      const pendingUser = await db.user.findUnique({ where: { phone: unpaid } })
      const { scheduleAdmissionReminders } = await import('../../src/agents/admissionReminders.js')
      const age = hours => db.user.update({
        where: { id: pendingUser.id }, data: { createdAt: new Date(Date.now() - hours * 3600000) },
      })
      const remind = () => scheduleAdmissionReminders(db, new Date())
      const prior = sent.length
      await age(23)
      await remind()
      await drain()
      assert.equal(sent.length, prior)
      await age(24)
      await remind()
      await remind()
      await drain()
      assert.equal(sent.length, prior + 1)
      assert.match(sent.at(-1).content.text, /Admission payment reminder/)
      assert.match(sent.at(-1).content.text, /WhatsApp chat/)
      await age(46)
      await remind()
      await remind()
      await drain()
      assert.equal(sent.length, prior + 2)
      assert.match(sent.at(-1).content.text, /Final admission reminder/)
      const reminder = await db.agentJob.findFirst({where: {userId: pendingUser.id, key:{contains:'send:admission46:'}}})
      const { dispatch } = await import('../../src/agents/concierge.js')
      await age(48)
      assert.equal(await dispatch(reminder), null)
      await age(46)
      await db.payment.create({
        data: {
          userId: pendingUser.id, planId: 'admission', amountMinor: 250000, sandbox: true,
          description: 'Test admission', provider: 'BANK_TRANSFER', status: 'PENDING',
          idempotencyKey: randomUUID(), billingName: 'Private', billingEmail: 'private@example.com',
          billingAddress: 'private-slip', billingCity: 'Private',
        },
      })
      assert.equal(await dispatch(reminder), null)
      await remind()
      await drain()
      assert.equal(sent.length, prior + 2)
      const pendingPlans = await ask(unpaid, question + ' ')
      assert.match(pendingPlans, /Day pass · LKR 150/)
      assert.match(pendingPlans, /reviewing your admission/)
      const details = await ask(unpaid, 'Details')
      assert.match(details, /No registration or admission fee/)
      assert.doesNotMatch(details, /Reply with|Test bank/)
      const walkIn = await ask(phone, 'How much is a day pass?')
      assert.match(walkIn, /Day pass · LKR 150/)
      assert.doesNotMatch(walkIn, /2,500|Reply 1|Monthly membership/)
      const pending = await ask(unpaid, 'Did you receive my slip?')
      assert.match(pending, /Waiting for admin verification/)
      assert.doesNotMatch(pending, /Payment confirmed|private|Pay admission by|Test bank/i)
      assert.match(await ask(phone, 'When was my last payment?'), /Admission fee · LKR 2,500/)
      assert.match(await ask(phone, 'எனது திட்டம் என்ன?'), /வணக்கம்.*\n\n.*உறுப்பினர்[\s\S]*ஒரு மாத/)
      assert.match(await ask(phone, 'මගේ සැලසුම කුමක්ද?'), /ආයුබෝවන්[\s\S]*මාසික/)
      assert.match(await ask(phone, 'Mage plan eka mokakda?'), /Ayubowan[\s\S]*Maasayaka/)
      assert.match(await ask(phone, 'When does my membership expire?'), /Hi .*\n\n\*Your membership\*/)
      const { cfg } = await import('../../src/agents/config.js')
      const { speech, downloadVoice } = await import('../../src/agents/voice.js')
      const sample = randomBytes(100)
      const audioMessage = {
        ptt: true, seconds: 5, fileLength: sample.length, mimetype: 'audio/ogg; codecs=opus',
        directPath: '/private-test-note', fileSha256: createHash('sha256').update(sample).digest(), mediaKey: randomBytes(32),
      }
      const note = (sender, id, changes = {}) => receiveBatch(sock, { type: 'notify', messages: [{
        key: { remoteJid: sender + '@s.whatsapp.net', id, fromMe: false },
        messageTimestamp: Math.floor(Date.now() / 1000) + 4,
        message: { audioMessage: { ...audioMessage, ...changes } },
      }] }, Date.now())
      let transcript = 'ஞாயிறு திறக்குமா?'
      const speechCalls = t.mock.method(speech, 'transcribe', async () => transcript)
      t.mock.method(speech, 'download', (envelope, sender) =>
        downloadVoice(envelope, sender, async (_, type) => {
          assert.equal(type, 'audio')
          return [sample]
        }))
      cfg.AI_ENABLED = true
      await db.agentEvent.updateMany({ where: { action: scope + 'attempt' }, data: { created: new Date(Date.now() - 61000) } })
      const beforeNotes = sent.length
      await note(phone, 'private', { viewOnce: true })
      await note(phone, 'song', { ptt: false })
      await note(phone, 'question')
      await note(phone, 'question')
      const voiceJobs = { userId: user.id, agent: 9, kind: 'incoming' }
      const notes = await db.agentJob.findMany({ where: voiceJobs })
      assert.equal(notes.length, 1)
      assert.ok(!JSON.stringify(notes).includes(audioMessage.directPath))
      await assert.rejects(downloadVoice(notes[0].payload.voice, unpaid, async () => [sample]))
      await assert.rejects(downloadVoice(notes[0].payload.voice, phone, async () => [randomBytes(100)]))
      await drain()
      assert.equal(sent.length, beforeNotes + 1)
      assert.match(sent.at(-1).content.text, /ஞாயிறு.*விடுமுறை[\s\S]*திங்கள்/)
      assert.equal(speechCalls.mock.callCount(), 1)
      assert.deepEqual((await db.agentJob.findFirst({ where: voiceJobs })).payload, {})
      assert.match(await ask(phone, 'நாளை? '), /திறந்திருக்கும் நேரம்/)
      transcript = '1'
      await note(phone, 'command')
      await drain()
      assert.match(sent.at(-1).content.text, /START/)
      assert.equal((await db.agentMembership.findFirst({ where: { userId: user.id } })).selected, null)
      transcript = 'Give me a diet plan'
      await note(unpaid, 'locked')
      await drain()
      assert.match(sent.at(-1).content.text, /payment verification/)
      assert.equal(coaching.length, 4)
      await note(phone, 'paid')
      await drain()
      assert.match(sent.at(-1).content.text, /Meal ideas/)
      await note(phone, 'long', { seconds: 61 })
      await drain()
      assert.match(sent.at(-1).content.text, /60/)
      await note(phone, 'limited')
      await note(phone, 'silent')
      await drain()
      assert.equal(speechCalls.mock.callCount(), 4)
      assert.equal(await db.agentJob.count({ where: voiceJobs }), 5)
      const cashMember = await db.user.findUnique({ where: { phone: cash } })
      const cashProfile = { userId_sandbox: { userId: cashMember.id, sandbox: true } }
      const beforePrivacy = sent.length
      await db.agentControl.upsert({ where: { agent: 9 }, create: { agent: 9, paused: true }, update: { paused: true } })
      await note(cash, 'paused')
      await db.agentControl.update({ where: { agent: 9 }, data: { paused: false } })
      speechCalls.mock.mockImplementationOnce(async () => {
        await db.user.update({ where: { id: cashMember.id }, data: { phone: '9478' + cash.slice(4) } })
        return 'What is my payment history?'
      })
      await note(cash, 'changed')
      await drain()
      await db.user.update({ where: { id: cashMember.id }, data: { phone: cash } })
      speechCalls.mock.mockImplementationOnce(async () => {
        await db.agentMembership.update({ where: cashProfile, data: { stoppedAt: new Date(), optedAt: null } })
        return 'What is my payment history?'
      })
      await note(cash, 'revoked')
      await drain()
      await note(cash, 'opted-out')
      await drain()
      assert.equal(sent.length, beforePrivacy)
      assert.equal(speechCalls.mock.callCount(), 6)
      assert.equal(await db.agentJob.count({ where: { ...voiceJobs, userId: cashMember.id } }), 2)
      cfg.AI_ENABLED = false
      assert.match(await ask(phone, 'திட்டங்கள்'), /பயிற்சி முறைகள்/)
      const chosen = await ask(phone, '1')
      assert.match(chosen, /நீங்கள் தேர்ந்தெடுத்த திட்டம்/)
      assert.match(chosen, /கணக்கு எண்/)
      assert.doesNotMatch(chosen, /Account number|Monthly membership/)
      const candidate = await register(promote, false)
      assert.equal((await post('/admin/members/' + candidate.id + '/admit', {
        method: 'cash', confirmed: true,
      }, admin.cookie)).status, 200)
      const lookup = '/admin/staff/lookup'
      const assign = '/admin/staff'
      const password = randomUUID() + 'Aa1'
      cfg.ENABLE_BACKGROUND_WORKERS = true
      const fields = { phone: promote, memberId: candidate.id, adminPassword, role: 'ADMIN' }
      async function activate(number) {
        await drain()
        const greeting = sent.find(m => m.jid === number + '@s.whatsapp.net' && m.content.text.includes('walk-in staff access'))
        const code = greeting?.content.text.match(/GF-[A-Za-z0-9_-]{16}/)?.[0]
        assert.ok(code)
        const signIn = () => post('/auth/login', { phone: number, password: code })
        const temp = await signIn()
        assert.equal(temp.status, 200)
        const session = temp.headers.get('set-cookie').split(';')[0]
        assert.equal((await temp.json()).user.firstLogin, true)
        assert.equal((await (await get('/auth/me', session)).json()).user.firstLogin, true)
        assert.equal((await signIn()).status, 401)
        assert.equal((await post('/admin/members/lookup', { phone }, session)).status, 403)
        assert.equal((await get('/payments/options', session)).status, 403)
        const setup = p => post('/auth/profile/password', { password: p, firstLogin: true }, session)
        assert.equal((await setup(code)).status, 400)
        assert.equal((await setup(password)).status, 204)
        assert.equal((await get('/auth/me', session)).status, 401)
      }
      assert.equal((await post(lookup, { phone: promote }, user.cookie)).status, 403)
      assert.equal((await post(assign, fields, user.cookie)).status, 403)
      const found = await (await post(lookup, { phone: '0' + promote.slice(2) }, admin.cookie)).json()
      assert.equal(found.matches[0].id, candidate.id)
      assert.equal(found.matches[0].passwordHash, undefined)
      assert.equal((await post(assign, { ...fields, adminPassword: password }, admin.cookie)).status, 403)
      assert.equal((await post(assign, { ...fields, memberId: admin.id, phone: admin.phone }, admin.cookie)).status, 409)
      const promoted = await post(assign, fields, admin.cookie)
      assert.equal(promoted.status, 200)
      assert.equal((await promoted.json()).user.role, 'WALK_IN')
      assert.equal((await get('/auth/me', candidate.cookie)).status, 401)
      assert.equal((await post(assign, fields, admin.cookie)).status, 409)
      await activate(promote)
      const staffLogin = await post('/auth/login', { phone: promote, password })
      assert.equal(staffLogin.status, 200)
      const staffCookie = staffLogin.headers.get('set-cookie').split(';')[0]
      assert.equal((await post(lookup, { phone: promote }, staffCookie)).status, 403)
      assert.equal((await post(assign, fields, staffCookie)).status, 403)
      const retained = await (await get('/payments/options', staffCookie)).json()
      assert.equal(retained.admission.status, 'APPROVED')
      assert.equal(retained.membership.start, candidate.createdAt)
      const roster = await (await get('/admin/members', admin.cookie)).json()
      assert.ok(roster.members.some(m => m.id === candidate.id && m.role === 'WALK_IN'))
      const match = await (await post('/admin/members/lookup', { phone: promote }, staffCookie)).json()
      assert.equal(match.matches[0].id, candidate.id)
      assert.equal((await get('/admin/overview', staffCookie)).status, 403)
      const ownCash = { planId: 'admission', confirmed: true, memberId: candidate.id,
        phone: promote, amountMinor: 250000, idempotencyKey: randomUUID() }
      assert.equal((await post('/admin/members/cash', ownCash, staffCookie)).status, 403)
      assert.equal((await post('/auth/profile/name', { name: 'Rename' }, staffCookie)).status, 403)
      const createdStaff = await post(assign, { ...fields, name: 'New staff', memberId: null, phone: newStaff }, admin.cookie)
      assert.equal(createdStaff.status, 201)
      const account = await createdStaff.json()
      assert.equal(account.queued, true)
      assert.equal(await db.payment.count({ where: { userId: account.user.id } }), 0)
      await drain()
      for (const number of [promote, newStaff]) {
        const greetings = sent.filter(m => m.jid === number + '@s.whatsapp.net' && m.content.text.includes('walk-in staff access'))
        assert.equal(greetings.length, 1)
        assert.ok(!greetings[0].content.text.includes(password))
      }
      const enrollment = { confirmed: true, enroll: true, phone: newStaff, memberId: account.user.id, adminPassword }
      await activate(newStaff)
      const login = await post('/auth/login', { phone: newStaff, password })
      const desk = login.headers.get('set-cookie').split(';')[0]
      assert.equal((await get('/payments/options', desk)).status, 403)
      assert.equal((await post(assign, enrollment, desk)).status, 403)
      assert.equal((await post(assign, enrollment, admin.cookie)).status, 200)
      assert.equal((await post(assign, enrollment, admin.cookie)).status, 409)
      const options = await (await get('/payments/options', desk)).json()
      assert.equal(options.admission.status, 'PAYMENT_REQUIRED')
      await db.user.update({ where: { id: account.user.id }, data: {
        staffMemberSince: new Date(Date.now() - 49 * 3600000),
      } })
      assert.equal((await (await get('/payments/options', desk)).json()).admission.overdue, true)
      await remind()
      await remind()
      await drain()
      assert.equal(sent.filter(m => m.jid === newStaff + '@s.whatsapp.net' && m.content.text.includes('gym membership is inactive')).length, 1)
      const approvalTime = Date.now()
      const forStaff = { ...ownCash, phone: newStaff, memberId: account.user.id }
      assert.equal((await post('/admin/members/cash', forStaff, staffCookie)).status, 201)
      const late = await (await get('/payments/options', desk)).json()
      assert.equal(late.admission.status, 'APPROVED')
      assert.ok(Date.parse(late.membership.start) >= approvalTime)
      assert.equal(Date.parse(late.membership.expiry) - Date.parse(late.membership.start), 30 * 86400000)
      assert.equal((await post('/admin/members/cash', { ...forStaff, planId: 'monthly', amountMinor: oldFees.monthly * 100, idempotencyKey: randomUUID() }, desk)).status, 403)
      const both = await post(assign, { ...fields, name: 'Both', memberId: null, phone: '9475' + phone.slice(4), coverage: 'complimentary' }, admin.cookie)
      assert.equal(both.status, 201)
      const dual = (await both.json()).user
      assert.ok(dual.staffMemberSince)
      const replacement = { memberId: dual.id, phone: dual.phone, adminPassword, resend: true }
      assert.equal((await post(assign, replacement, admin.cookie)).status, 429)
      await db.accountChallenge.updateMany({ where: { userId: dual.id }, data: { createdAt: new Date(0), expiresAt: new Date(0) } })
      assert.equal((await post(assign, replacement, admin.cookie)).status, 200)
      assert.equal(await db.payment.count({ where: { userId: dual.id } }), 0)
      await drain()
      assert.ok(sent.some(m => m.jid === dual.phone + '@s.whatsapp.net' && m.content.text.includes('complimentary staff membership')))
      assert.ok(!sent.some(m => m.jid === dual.phone + '@s.whatsapp.net' && m.content.text.includes('Awaiting payment')))
      assert.equal((await post('/admin/members/cash', { ...forStaff, phone: dual.phone, memberId: dual.id,
        idempotencyKey: randomUUID() }, desk)).status, 409)
      let attempts = 0
      sock.sendMessage = async () => {
        attempts++
        throw Error('Synthetic network loss')
      }
      const uncertain = await enqueue(db, 1, 'send', 'failure', user.id, {
        type: 'reply',
        body: 'Synthetic test',
      })
      await drain()
      await drain()
      assert.equal(attempts, 1)
      assert.equal((await db.agentJob.findUnique({ where: { key: uncertain.key } })).state, 'uncertain')
      const foreign = await db.agentJob.create({
        data: {
          key: 'legacy:' + id,
          agent: 1,
          kind: 'send',
          userId: user.id,
          payload: { type: 'reply', body: 'Old provider' },
          sandbox: true,
        },
      })
      await drain()
      assert.equal((await db.agentJob.findUnique({ where: { key: foreign.key } })).state, 'pending')
    } finally {
      server.close()
      await db.$disconnect()
    }
  },
)
