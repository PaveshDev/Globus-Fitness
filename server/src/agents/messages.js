import { chatNotice } from './chatNotices.js'
import { hoursReply } from './clubHours.js'
import { env } from '../config/env.js'
import { bank, bankText } from './config.js'
import { dateText, day, scope } from './supervisor.js'

// Editable freeform copy only. Provider-approved templates are separate.
export const greetingKey = scope + 'registration-greeting'
export const greetingDefault = 'Hi {memberName}! 👋\n\nCongratulations on taking the first step towards a stronger you! Your registration is complete.\n\nWe’re excited to welcome you to the Globus Fitness family. 💪'
export async function getGreeting(client) {
  const row = await client.agentJob.findUnique({ where: { key: greetingKey }, select: { payload: true } })
  return row?.payload?.text || greetingDefault
}
export const messages = {
  welcome: `🏋️ *WELCOME TO GLOBUS FITNESS CLUB!*

{greeting}

📋 *Membership details*
One-time admission fee — {amount}
Coverage — 30 days from registration
Status — Awaiting payment

{reminder}

📍 Akkaraipattu, Sri Lanka
${hoursReply()}

*SHOW UP. GET STRONGER.* 🔥
— Team Globus Fitness Club

Reply STOP to unsubscribe.`,
  reminder: `🏦 *Bank payment details*
Bank — {bankName}
Account holder — {accountHolder}
Account number — {accountNumber}

📌 *How to activate your membership*
1️⃣ Pay by bank deposit or transfer within 48 hours of registration{deadline}.
2️⃣ Send a receipt photo or PDF in this *WhatsApp chat*, or upload it through your *member dashboard*.
{dashboard}

3️⃣ Our system extracts the payment details and forwards them with your receipt to the admin dashboard. Our team verifies the payment before activating your membership.

If you’ve already submitted your receipt, please wait for verification. No additional payment is required.`,
  approval: `✅ *Payment confirmed!*

Hi {memberName}! 👋 We’ve verified your admission payment.

🎉 *You’re officially a soldier of Globus Fitness Club!*

Your fitness journey starts now. Let’s make every workout count! 💪

📋 *Your membership details*
Name — {fullName}
Amount paid — {amount}
Payment status — Verified
Membership status — Active
Start date — {startDate}
Expiry date — {expiryDate}
Duration — 30 days from registration

🔔 We’ll remind you three days before expiry. Admission is a one-time fee. To keep training, just renew your membership.

View your membership and payments at {dashboard}

📍 Akkaraipattu, Sri Lanka
${hoursReply()}

*YOUR GOALS. OUR COMMITMENT.*
*SHOW UP. GET STRONGER.* 🔥
— Team Globus Fitness Club

Reply STOP to unsubscribe.`,
  workout: `🏋️ *YOUR FIRST MONTH WORKOUT PLAN*

Hey {memberName}! 👋 Every champion starts somewhere. Here’s your beginner schedule to build strength, stamina and consistency.

📆 *WEEKLY SCHEDULE*

🔸 *Monday — Full Body A*
• Exercise bike — 5–10 min
• Leg press — 2 × 10
• Machine chest press — 2 × 10
• Lat pulldown — 2 × 10
• Dumbbell shoulder press — 2 × 10
• Plank — 2 × 15 seconds

🔸 *Tuesday — Cardio*
• Exercise bike — 15 min
• Brisk walking — 10 min
• Gentle stretching

🔸 *Wednesday — Rest & Recovery*

🔸 *Thursday — Full Body B*
• Exercise bike — 5–10 min
• Bodyweight squats — 2 × 10
• Seated cable rows — 2 × 10
• Dumbbell chest press — 2 × 10
• Dumbbell curls — 2 × 10
• Triceps pushdown — 2 × 10
• Glute bridges — 2 × 10

🔸 *Friday — Cardio & Core*
• Exercise bike — 15–20 min
• Bird dog — 2 × 8 each side
• Plank — 2 × 15 seconds

🔸 *Saturday — Active Recovery*
• Comfortable walking — 20 min
• Gentle stretching

🔸 *Sunday — Rest Day*

💡 *TRAIN SMART*
🏋️ Start with light to moderate weights you can control. One set per exercise is fine in week one.
⏱️ Rest 60–90 seconds between sets.
💧 Stay hydrated throughout your workout.
❤️ Keep cardio at a pace where you can still talk.
🧘 Warm up and cool down for 5–10 minutes.
📈 Increase weights gradually as your technique improves.

Ask our gym staff to demonstrate unfamiliar exercises. Stop if you experience pain or dizziness and seek medical advice if you have health concerns.

🪖 *Remember, soldier!*
Consistency builds strength. Take it one workout at a time.

*SHOW UP. GET STRONGER.* 🔥
— Team Globus Fitness Club

Reply STOP to unsubscribe.`,
  rejected: 'We could not verify your payment. Please contact the gym before resubmitting.',
  ack: '📄 *Payment receipt received*\nHi {memberName}, our team will check your receipt and confirm membership after verification. Thank you for your patience.',
  selection: 'Selected {body}. {bankDetails} Please send the receipt.',
  activation: 'Membership confirmed. {body}',
  renewal: '🔔 *Membership renewal reminder*\n\nHi {memberName}! Your membership expires on {expiryDate}. Admission is already paid.\n\n{body}\n\nRenew at {dashboard}\nReply STOP to unsubscribe.',
  upcoming: 'Hi {memberName}, your {membershipPlan} expires on {expiryDate} in {remainingDays} days.',
  expired: 'Your membership expired on {expiryDate}. Contact the gym to renew.',
  overdue: 'Your selected plan payment is overdue. Please contact the gym.',
  admin: 'Gym team follow-up needed. {body}',
  test: 'Hi {memberName}, this is a WhatsApp test from {gymName}.',
}
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
export function renderMessage(type, member, body, plan, greeting = greetingDefault, language = 'en', payload = {}) {
  const data = {
    due: member.user?.createdAt && new Date(+member.user.createdAt + 2 * day).toLocaleString('en-GB', {
      timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short',
    }) + ' (UTC+05:30)',
    gymName: 'Globus Fitness Club',
    fullName: member.user?.name?.trim() || 'Member',
    dashboard: env.clientOrigin.replace(/\/$/, '') + '/member',
    deadline: member.user?.createdAt
      ? ' (by ' + new Date(+member.user.createdAt + 2 * day).toLocaleString('en-GB', {
          timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short',
        }) + ' Sri Lanka time)'
      : '',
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
  if (!bank) data.reminder = 'Contact the gym for verified payment details within 48 hours of registration.'
  if (type === 'test' && body) return body
  const template = chatNotice(type, language, payload, body) || messages[type]
  return template ? fill(template, data) : body
}
