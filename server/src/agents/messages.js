import { bank, bankText } from './config.js'
import { dateText, scope } from './supervisor.js'

// Editable freeform copy only. Provider-approved templates are separate.
export const greetingKey = scope + 'registration-greeting'
export const greetingDefault = 'Hi {memberName} 👋 Your registration is complete.'
export async function getGreeting(client) {
  const row = await client.agentJob.findUnique({ where: { key: greetingKey }, select: { payload: true } })
  return row?.payload?.text || greetingDefault
}
export const messages = {
  welcome:
    '🏋️ *Welcome to {gymName}!*\n\n{greeting}\n\n{reminder}\n\n📍 Akkaraipattu, Sri Lanka\n*Show up. Get stronger.*\nReply STOP to unsubscribe.',
  reminder:
    'Your one-time admission fee of {amount} includes your first 30 days. Pay by deposit or bank transfer.\n\n{bankDetails}\n\nUpload your receipt on your dashboard or send it to the gym on WhatsApp{adminPhone}. Our team will verify the payment before activation.',
  approval:
    '✅ *Payment confirmed!*\n\nHi {memberName} 👋 Welcome to {gymName}! We verified your {amount} admission payment.\n\nMembership starts on {startDate} and expires on {expiryDate}.\nYour first 30 days are active.\n\n*Show up. Get stronger.*',
  rejected: 'We could not verify your payment. Please contact the gym before resubmitting.',
  ack: '📄 *Payment receipt received*\nHi {memberName}, our team will check your receipt and confirm membership after verification. Thank you for your patience.',
  selection: 'Selected {body}. {bankDetails} Please send the receipt.',
  activation: 'Membership confirmed. {body}',
  renewal: '{body}',
  upcoming: 'Hi {memberName}, your {membershipPlan} expires on {expiryDate} in {remainingDays} days.',
  expired: 'Your membership expired on {expiryDate}. Contact the gym to renew.',
  expiry: 'Your registration window has expired. You may register again anytime.',
  overdue: 'Your selected plan payment is overdue. Please contact the gym.',
  admin: 'Gym team follow-up needed. {body}',
  test: 'Hi {memberName}, this is a WhatsApp test from {gymName}.',
}
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
export function renderMessage(type, member, body, plan, greeting = greetingDefault) {
  const data = {
    gymName: 'Globus Fitness Club',
    memberName: member.user?.name?.trim().split(/\s+/)[0] || 'there',
    membershipPlan: plan?.title || member.currentPlan,
    amount: plan && 'Rs. ' + (plan.amountMinor / 100).toLocaleString('en-US'),
    bankName: bank?.bankName,
    accountHolder: bank?.accountName,
    accountNumber: bank?.accountNumber,
    bankDetails: bankText,
    adminPhone: process.env.ADMIN_WHATSAPP_NUMBER ? ' (' + process.env.ADMIN_WHATSAPP_NUMBER + ')' : '',
    startDate: member.start && dateText(member.start),
    expiryDate: member.expiry && dateText(member.expiry),
    remainingDays: member.expiry && Math.max(0, Math.ceil((member.expiry - Date.now()) / 86400000)),
    body,
  }
  data.greeting = fill(greeting, data)
  data.reminder = fill(messages.reminder, data)
  if (type === 'test' && body) return body
  return messages[type] ? fill(messages[type], data) : body
}
