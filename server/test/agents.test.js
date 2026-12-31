import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
process.env.DATABASE_URL = 'postgresql://localhost/unused'
process.env.JWT_SECRET = randomUUID()
Object.assign(process.env, {
  AI_ENABLED: 'false',
  WHATSAPP_ENABLED: 'false',
  WHATSAPP_PROVIDER: 'meta', WHATSAPP_MODE: 'test',
  WHATSAPP_TEST_RECIPIENTS: '94770000000,94770000001',
})
const { period, day, registered, manualAdmission } = await import('../src/agents/supervisor.js')
const { validateFile, validateExtraction, render, readReceipt } = await import('../src/agents/receipts.js')
const { fallback, reply, admissionMessageAllowed, dispatch } = await import('../src/agents/concierge.js')
const { dueForRenewal } = await import('../src/agents/worker.js')
const { cfg, models } = await import('../src/agents/config.js')
const { provider, receiptSchema } = await import('../src/agents/provider.js')
const { outgoing, send } = await import('../src/agents/whatsapp.js')

function registrationFixture() {
  const jobs = []
  const member = { phase: 'REGISTERED_UNPAID' }
  let payment, verifiedRef
  const tx = {
    agentControl: { count: () => 0 },
    agentMembership: {
      create: ({ data }) => Object.assign(member, data),
      findUnique: () => member,
      update: ({ data }) => Object.assign(member, data),
    },
    agentEvent: { create: () => {} },
    agentJob: { upsert: ({ create }) => jobs.push(create) },
    payment: {
      findFirst: () => payment?.admissionApproval ? payment : null,
      create: ({ data }) => {
        payment = { ...data, id: 'p1', currency: 'LKR', user: { createdAt: new Date(Date.now() - day) }, plan: { amountMinor: 250000 },
          receipt: data.receipt ? { ...data.receipt.create, warnings: [] } : null }
        return payment
      },
      findUnique: () => payment,
      update: ({ data }) => Object.assign(payment, data),
    },
    receipt: { update: ({ data }) => { verifiedRef = data.verifiedRef } },
    admissionApproval: { create: ({ data }) => { payment.admissionApproval = data; return data } },
    plan: { findMany: () => [], findUnique: () => ({ currency: 'LKR', amountMinor: 250000 }) },
  }
  return { tx, jobs, member, get payment() { return payment }, get verifiedRef() { return verifiedRef } }
}

test('registration messages use each saved phone and cash admission sends only the paid welcome', async t => {
  const sent = []
  const original = { ...cfg }
  t.after(() => Object.assign(cfg, original))
  cfg.WHATSAPP_ENABLED = true
  cfg.WHATSAPP_TEMPLATES_ENABLED = true
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent.push(JSON.parse(options.body))
    return Response.json({ messages: [{ id: 'mock' }] })
  })
  for (const [id, name, phone, cashier] of [
    ['online', 'Sam', '94770000000', null],
    ['walk-in', 'Alex', '94770000001', 'admin'],
  ]) {
    const { tx, jobs, member } = registrationFixture()
    member.user = { id, name, phone }
    await registered(tx, member.user, true, cashier)
    assert.equal(jobs.length, 1)
    assert.equal(jobs[0].userId, id)
    assert.ok(jobs[0].created >= member.optedAt)
    assert.equal(await dispatch(jobs[0], tx), 'mock')
    const message = sent.at(-1)
    assert.equal(message.to, phone)
    assert.equal(message.template.name, cashier ? 'globus_approval' : 'globus_welcome')
    assert.ok(message.template.components[0].parameters[0].text.includes(name))
  }
  assert.equal(sent.length, 2)
})

test('registration reminder requires consent and a WhatsApp transfer needs admin verification before welcome', async () => {
  const fixture = registrationFixture()
  const { tx, jobs, member } = fixture
  await registered(tx, { id: 'no-consent' }, false)
  assert.equal(jobs.length, 0)
  await registered(tx, { id: 'member' }, true)
  assert.equal(jobs.length, 1)
  const unpaid = { status: 'PAYMENT_REQUIRED' }
  assert.ok(admissionMessageAllowed(jobs[0], member, unpaid))
  assert.equal(admissionMessageAllowed(jobs[0], member, { status: 'AWAITING_VERIFICATION' }), false)
  await manualAdmission(tx, { id: 'member', name: 'Sam' }, 'admin', 'ABC123', 'transfer')
  const { payment, verifiedRef } = fixture
  assert.equal(payment.provider, 'BANK_TRANSFER')
  assert.equal(payment.status, 'PAID')
  assert.equal(verifiedRef, 'ABC123')
  assert.equal(jobs.length, 2)
  const approved = { status: 'APPROVED', paymentId: 'p1' }
  assert.equal(admissionMessageAllowed(jobs[0], member, approved), false)
  assert.equal(admissionMessageAllowed(jobs[1], member, unpaid), false)
  assert.equal(admissionMessageAllowed(jobs[1], member, { ...approved, paymentId: 'other' }), false)
  assert.ok(admissionMessageAllowed(jobs[1], member, approved))
})
test('30 days and early renewal retain paid time, calendar months clamp in Colombo', () => {
  const date = new Date('2026-01-31T01:00:00Z')
  const first = period(date, null, 1)
  assert.equal(+first.expiry, +date + 30 * day)
  assert.equal(+first.remind, +date + 27 * day)
  const next = period(date, first.expiry, 1)
  assert.equal(+next.expiry, +date + 60 * day)
  assert.equal(period(date, null, 3, 'calendar').expiry.toISOString(), '2026-04-30T01:00:00.000Z')
  assert.equal(period(date, null, 12, 'fixed').expiry - date, 365 * day)
  assert.equal(dueForRenewal(first.expiry, new Date(+first.remind + 5399999)), false)
  assert.ok(dueForRenewal(first.expiry, new Date(+first.remind + 5400000)))
})
for (const [text, language, intent] of [
  ['When do you open?', 'en', 'hours'],
  ['கண்டி ஜிம் ஓப்பன் பண்ணுறதா?', 'ta', 'hours'],
  ['கண்வி, ஜிமோப்பன் பனுரதா.', 'ta', 'hours'],
  ['විවෘත වේලාව', 'si', 'hours'],
  ['சேர்க்கைக் கட்டணம்', 'ta', 'admission'],
  ['fee eka kiyada', 'singlish', 'admission'],
]) {
  test('Local language fallback ' + language, () => {
    const result = fallback(text)
    assert.equal(result.language, language)
    assert.equal(result.intent, intent)
    assert.match(reply(result), intent === 'hours' ? /5 AM – 10 AM/ : /2,500/)
  })
}
test('Colombo dates resolve spoken follow-ups across Sunday, midnight and New Year', async () => {
  const { visitDate, hoursReply } = await import('../src/agents/clubHours.js')
  const saturday = new Date('2026-12-26T18:29:59Z')
  const sunday = new Date('2026-12-26T18:30:00Z')
  for (const question of ['nalaiki gym open panratha', 'நாளைக்கு ஜிம் ஓப்பனா?', 'What time does the gym open on Sunday?', 'நீம் Sunday open பன்றுதா.', 'ஜிம் சண்டே open பண்றதா']) {
    assert.equal(fallback(question).intent, 'hours')
    assert.equal(visitDate(question, saturday), '2026-12-27')
  }
  assert.equal(fallback('nalaiki gym open panratha').language, 'ta')
  assert.equal(fallback('nalaiki?', { intent: 'hours', language: 'ta' }).intent, 'hours')
  assert.equal(visitDate('today', sunday), '2026-12-27')
  assert.equal(visitDate('හෙට', sunday), '2026-12-28')
  assert.equal(visitDate('tomorrow', new Date('2026-12-31T12:00Z')), '2027-01-01')
  assert.match(hoursReply('en', false, saturday, '2026-12-27'), /Sunday.*Closed[\s\S]*Monday[\s\S]*5 AM/)
  assert.match(hoursReply('ta', false, sunday, '2026-12-28'), /திறந்திருக்கும்[\s\S]*4 PM/)
  assert.equal(fallback('அன்னா weight loss பண்ண்ண, budget friendly, டயட் பிளான் சொல்லுங்கள்.').intent, 'fitness')
})
test('Colombo session boundaries, midday break and Sunday closure', async () => {
  const { hoursReply } = await import('../src/agents/clubHours.js')
  for (const [time, open] of [['04:59',false],['05:00',true],['10:00',false],['16:00',true],['21:59',true],['22:00',false]]) {
    const message = hoursReply('en', true, new Date('2026-12-26T' + time + ':00+05:30'))
    assert.ok(message.includes(open ? 'Open now' : 'Closed now'))
    assert.match(message, /Monday – Saturday[\s\S]*5 AM – 10 AM[\s\S]*4 PM – 10 PM[\s\S]*Closed on Sundays/)
  }
  assert.match(hoursReply('en', true, new Date('2026-12-27T09:00:00+05:30')), /Closed now/)
})
test('language and recent context resolve short follow-ups without guessing private data', () => {
  assert.equal(fallback('Gym eppo open?').language, 'ta')
  assert.equal(fallback('Irida wahala da?').intent, 'hours')
  assert.equal(fallback('Tomorrow?', { language: 'ta', intent: 'hours' }).language, 'ta')
  assert.equal(fallback('How much?', { language: 'en', intent: 'history' }).intent, 'lastPaid')
  assert.equal(fallback('How much?', { language: 'en', intent: 'membership' }).intent, 'renewal')
  assert.match(reply(fallback('Where is the gym?')), /Akkaraipattu/)
})
test('public admin contact is available in all supported chat languages', () => {
  for (const question of ['Can I have the admin contact details?', 'Manager phone number?', 'Admin ge number eka?', 'நிர்வாகியின் தொடர்பு எண்?', 'ඇඩ්මින් අංකය']) {
    const answer = fallback(question)
    assert.equal(answer.intent, 'adminContact')
    assert.match(reply(answer), /\+94 75 472 0246\nWhatsApp · https:\/\/wa.me\/94754720246/)
  }
})
function mock(answer) {
  const calls = [],
    logs = []
  const client = {
    models: { list: async () => ({ data: Object.values(models).map((id) => ({ id })) }) },
    chat: {
      completions: {
        create: async (input) => {
          calls.push(input)
          if (answer instanceof Error) throw answer
          return { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { total_tokens: 90 } }
        },
      },
    },
  }
  return {
    calls,
    logs,
    api: provider({
      client,
      enabled: true,
      book: async () => ({ id: 'ticket' }),
      record: async (_, data) => logs.push(data),
      sleep: async () => {},
    }),
  }
}
test('spoken Tamil workout requests switch a previous diet conversation to training', () => {
  for (const question of ['workout plan ondu thaangalan', 'வொர்க்அவுட் பிளான் ஒண்டு தாங்கலன்',
    'வொர்க் அவுட் ப்ளான் ஒன்று தாங்க', 'ஒர்க் அவுட் பிளான்', 'வொர்க்கவுட் பிளான்']) {
    const result = fallback(question, { intent: 'fitness', language: 'ta', preferences: { mealPlan: true } })
    assert.equal(result.intent, 'fitness', question)
    assert.equal(result.language, 'ta')
  }
})
test('fitness questions are distinct from club plans, prices and equipment', () => {
  for (const query of ['diet plan', 'lean bulking tips', 'weight loss tips', 'leg day workout', 'I want to build muscle',
    'உணவு திட்டம்', 'බර අඩු කරගන්නේ කොහොමද?', 'bara adu karanna', 'How many reps for squats?']) {
    assert.equal(fallback(query).intent, 'fitness', query)
  }
  assert.equal(fallback('Monthly plans?').intent, 'plans')
  assert.equal(fallback('What cardio equipment is there?').intent, 'equipment')
})
test('coaching needs active coverage and verified admission and never accepts account details', async () => {
  const { coachingAllowed, coachingReply } = await import('../src/agents/fitness.js')
  const { sandbox } = await import('../src/agents/config.js')
  const member = { sandbox, userId: 'test', user: { name: 'Test Athlete' }, optedAt: new Date(), expiry: new Date(Date.now() + day) }
  const client = { agentMembership: { findUnique: async () => null }, payment: { findFirst: async ({ where }) => where.admissionApproval ? { id: 'verified', admissionApproval: {} } : null } }
  assert.ok(await coachingAllowed(client, member))
  for (const change of [{ expiry: new Date(0) }, { expiry: null }, { stoppedAt: new Date() }, { phase: 'SUSPICIOUS_REVIEW' }, { sandbox: !sandbox }])
    assert.equal(await coachingAllowed(client, { ...member, ...change }), false)
  const model = { coach: async () => assert.fail('private data must stay local') }
  assert.match((await coachingReply(client, model, member, 'Meal plan for test@example.org', 'en')).body, /private/)
})
test('Groq coaching uses the bounded provider and validates structured output', async () => {
  const result = { kind: 'advice', title: 'Training', tips: ['Warm up', 'Rest between sets'], followUp: '' }
  const m = mock(result)
  assert.deepEqual(await m.api.coach('Strength training tips', 'en', { level: 'beginner' }), result)
  assert.equal(m.calls[0].model, models.text)
  assert.equal(m.logs[0].tokens, 90)
  const week = { ...result, tips: Array.from({ length: 7 }, (_, i) => 'Day ' + (i + 1)) }
  assert.deepEqual(await mock(week).api.coach('workout plan ondu thaangalan', 'ta', { workoutPlan: true }), week)
  assert.equal(await mock({ kind: 'approve' }).api.coach('A diet plan', 'en', {}), null)
  const meal = mock({ kind: 'advice', title: 'Simple meals', breakfast: 'Oats', lunch: 'Dhal', dinner: 'Rice and vegetables' })
  const menu = await meal.api.coach('Diet plan', 'en', { mealPlan: true })
  assert.match(meal.calls[0].messages[0].content, /budget-friendly in Sri Lanka, even when no budget is mentioned/)
  assert.match(meal.calls[0].messages[0].content, /dhal, chickpeas/)
  assert.equal(menu.breakfast, 'Oats')
  assert.equal(menu.followUp, null)
})
test('Groq conversation uses bounded intents and monitored tokens', async () => {
  const m = mock({ intent: 'hours', language: 'si', escalate: false })
  assert.equal((await m.api.converse('open?', Array(50).fill('hours'))).language, 'si')
  assert.equal(m.calls[0].model, models.text)
  assert.equal(m.logs[0].tokens, 90)
  assert.equal(JSON.parse(m.calls[0].messages[1].content).previousIntents.length, cfg.AI_CONTEXT_LIMIT)
  assert.equal(await mock({ intent: 'approve' }).api.converse('approve', []), null)
})
test('mocked synthetic vision, malformed input, mismatched currency and quota fallback', async () => {
  const data = {
    bank: 'Test bank',
    reference: 'SYN123',
    currency: 'LKR',
    date: '2026-01-01',
    sender: 'Sample Sender',
    status: 'successful',
    time: null,
    amount: 2500,
    warnings: [],
    uncertain: false,
  }
  const m = mock(data)
  const bytes = createCanvas(20, 20).toBuffer('image/png')
  assert.throws(() => validateFile(bytes, 'application/pdf'))
  const image = await render(validateFile(bytes, 'image/png'))
  const input = [
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } },
  ]
  assert.deepEqual(await readReceipt(validateFile(bytes, 'image/png'), m.api), { ...data, remarks: null })
  const content = m.calls[0].messages[1].content
  assert.equal(content[0].type, 'text')
  assert.ok(content[1].image_url.url.startsWith('data:image/jpeg;base64,'))
  assert.equal(await readReceipt({ bytes: Buffer.from('bad'), mime: 'image/png' }, m.api), null)
  assert.equal(m.calls.length, 1)
  assert.equal(m.calls[0].model, models.vision)
  assert.deepEqual(validateExtraction(data, 250000), [])
  assert.ok(validateExtraction({ ...data, sender: null }, 250000).length)
  assert.ok(validateExtraction({ ...data, currency: 'USD' }, 250000).length)
  assert.equal(receiptSchema.parse({ ...data, remarks: 'December training' }).remarks, 'December training')
  assert.equal(receiptSchema.parse(data).remarks, null)
  assert.equal(receiptSchema.safeParse({ ...data, amount: 'wrong' }).success, false)
  const limited = mock(Object.assign(Error(), { status: 429 }))
  assert.equal(await limited.api.extract(input), null)
  assert.equal(limited.calls.length, 1)
  assert.ok(validateExtraction(null, 250000).length)
})
test('WhatsApp test allowlist, opt-out, service window and delivery failure', async (t) => {
  cfg.WHATSAPP_ENABLED = true
  const p = { optedAt: new Date(), inboundAt: new Date() }
  const phone = '94770000000'
  assert.equal(outgoing('94771111111', p, 'reply', 'x'), null)
  assert.equal(outgoing(phone, { ...p, stoppedAt: new Date() }, 'reply', 'x'), null)
  assert.equal(outgoing(phone, { ...p, inboundAt: null }, 'reply', 'x'), null)
  const payload = outgoing(phone, p, 'reply', 'ok')
  assert.equal(payload.type, 'text')
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }))
  await assert.rejects(send(payload))
})
test('single-page PDF renders locally, damaged PDF fails closed', async () => {
  const header = '%PDF-1.4\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]
  let pdf = header,
    xref = 'xref\n0 5\n0000000000 65535 f \n'
  for (const [i, obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  }
  pdf += xref + 'trailer\n<< /Root 1 0 R /Size 5 >>\nstartxref\n' + pdf.length + '\n%%EOF'
  const jpeg = await render(validateFile(Buffer.from(pdf), 'application/pdf'))
  assert.ok(jpeg?.length)
  assert.equal(await render({ mime: 'application/pdf', bytes: Buffer.from(header) }), null)
})

test('December registration, January reminder and expiry use exact 30-day periods', () => {
  const first = period(new Date('2026-12-20T02:30:00Z'), null, 1)
  assert.equal(first.expiry.toISOString(), '2027-01-19T02:30:00.000Z')
  assert.equal(first.remind.toISOString(), '2027-01-16T02:30:00.000Z')
  assert.equal(dueForRenewal(first.expiry, first.remind), true)
  assert.equal(dueForRenewal(first.expiry, first.expiry), false)
})

test('payment welcome uses registration dates and names without asking for another admission', async () => {
  const { renderMessage } = await import('../src/agents/messages.js')
  const start = new Date('2026-12-20T02:30:00Z')
  const member = { user: { name: 'Sam Silva', createdAt: start }, ...period(start, null, 1) }
  const text = renderMessage('approval', member, null, { amountMinor: 250000 })
  assert.match(text, /Sam Silva/)
  assert.match(text, /soldier of Globus Fitness Club/)
  assert.match(text, /20\/12\/2026/)
  assert.match(text, /19\/01\/2027/)
  assert.doesNotMatch(text, /\{\w+\}/)
})

test('member questions and replies use verified dates and respect manual approval', async () => {
  const { memberReply } = await import('../src/agents/concierge.js')
  const member = {user:{name:'Test Person'}, expiry:new Date('2027-01-19T09:00Z')}
  const now = Date.parse('2027-01-16T09:00Z')
  assert.equal(fallback('how many days left?').intent, 'membership')
  assert.equal(fallback('did you receive my payment?').intent, 'payment')
  assert.match(memberReply('en',member,'APPROVED','PAID',now), /Days left · 3/)
  assert.match(memberReply('en',member,'AWAITING_ADMIN','PAID',now), /Waiting for admin/)
  assert.doesNotMatch(memberReply('en',member,'AWAITING_ADMIN','PAID',now), /confirmed|19\/01/)
  assert.match(memberReply('en',member,'APPROVED','PENDING',now), /Waiting for admin/)
  for (const lang of ['ta','si','singlish'])
    assert.match(memberReply(lang,member,'APPROVED',undefined,now), /19\/01\/2027/)
})
test('production Groq check requires privacy and free plan gates and a validated answer', async () => {
  const {verifyProductionAI} = await import('../src/agents/productionAI.js')
  const client = {agentEvent:{create: async ({data})=>assert.match(data.action,/^groq\.production\./)}}
  const settings = {AI_ENABLED:true,AI_PRIVACY_REVIEWED:true,GROQ_FREE_PLAN_CONFIRMED:true}
  const mock = {converse: async () => ({intent:'hours',escalate:false})}
  assert.equal(await verifyProductionAI(client,mock,settings),'verified')
  assert.equal(await verifyProductionAI(client,{converse:async()=>null},settings),'unavailable')
  assert.equal(await verifyProductionAI(client,{}, {...settings,AI_PRIVACY_REVIEWED:false}),'blocked')
  assert.equal(await verifyProductionAI(client,{}, {...settings,GROQ_FREE_PLAN_CONFIRMED:false}),'blocked')
})

test('chat language follows the current message and formats localized notices', async () => {
  const { renderMessage } = await import('../src/agents/messages.js')
  const { languageOf } = await import('../src/agents/chatCopy.js')
  const member = {user:{name:'Sam Silva'},start:new Date('2027-01-01'),expiry:new Date('2027-01-31')}
  for (const [lang, text, hours, receipt] of [
    ['en','What time do you open?', 'Opening hours', 'Receipt received'],
    ['ta','எப்போது திறக்கும்?', 'திறந்திருக்கும் நேரம்', 'ரசீது கிடைத்தது'],
    ['si','විවෘත වේලාව', 'විවෘත වේලාවන්', 'රිසිට්පත ලැබුණා'],
    ['singlish','Gym eka arala thiyena welaawa?', 'Gym eka arala', 'Receipt eka labuna'],
  ]) {
    assert.equal(languageOf(text), lang)
    assert.ok(reply(fallback(text)).includes(hours))
    assert.ok(renderMessage('ack',member,null,null,undefined,lang).includes(receipt))
    const plan = {id:'monthly',title:'Monthly membership',amountMinor:300000}
    const reminder = renderMessage('renewal', member, null, null, undefined, lang, {
      plan, coverage: '31/01/2027 – 02/03/2027',
    })
    assert.match(reminder, /LKR 3,000/)
    assert.match(reminder, /31\/01\/2027 – 02\/03\/2027/)
    assert.doesNotMatch(reminder, /undefined|\{\w+\}/)
    if (lang !== 'en') assert.doesNotMatch(reminder, /Monthly membership|Account holder|Renewal reminder/)
  }
})

test('admission and renewal reminders use the correct windows and receipt routes', async () => {
  const { reminderWindow } = await import('../src/agents/admissionReminders.js')
  const { renderMessage } = await import('../src/agents/messages.js')
  const start = new Date('2026-12-20T04:30:00Z')
  const at = hours => +start + hours * 3600000
  for (const [hours,type] of [[24,'admission24'], [46,'admission46'], [48,null]]) {
    assert.equal(reminderWindow(start, at(hours)), type)
    assert.equal(reminderWindow(start, at(hours)-1), hours === 24 ? null : hours === 46 ? 'admission24' : 'admission46')
  }
  const member = { user:{createdAt:start,name:'Sam'},expiry:new Date(at(720)) }
  const plan = {id:'monthly', title:'Monthly membership',amountMinor:300000}
  for (const language of ['en','si','ta','singlish']) {
    for (const type of ['admission24','admission46']) {
      const text = renderMessage(type, member, null, { amountMinor: 250000 }, undefined, language)
      assert.match(text, /22 Dec 2026.*10:00/)
      assert.match(text, /WhatsApp/)
      assert.match(text, /2,500/)
      assert.doesNotMatch(text, /undefined|\{\w+\}/)
    }
  }
  const reminder = renderMessage('renewal',member,null,null,undefined,'en',{plan,coverage:'19/01/2027 – 18/02/2027'})
  assert.match(reminder, /select a renewal plan before sending your receipt/)
})
