// A deterministic simulation. No API, microphone, or WhatsApp session is used.
const inbox = ['WhatsApp inbox', 'The connected device receives a direct message. The server matches the sender to a member and checks consent.']
const queue = ['Supervisor', 'A unique message ID keeps redeliveries from creating duplicate jobs. The worker checks which agents are running.']
const flows = [
  ['Voice note', '▶  0:04   ·   Tamil voice note\n“Nalaiki gym open panratha?”',
    [inbox, queue,
      ['Voice agent', 'The worker checks the audio format, size and duration. Whisper transcribes the question about tomorrow.'],
      ['Concierge', 'In this example it is Saturday in Sri Lanka. The concierge resolves tomorrow to Sunday and checks the club schedule.'],
      ['Reply in Tamil', 'The worker sends the opening hours in the member’s language.']],
    'நாளை ஞாயிற்றுக்கிழமை. ஜிம் மூடியிருக்கும்.\n\nதிங்கட்கிழமை காலை 5–10 மணி, மாலை 4–10 மணி வரை திறந்திருக்கும்.'],
  ['Receipt', '📎  Admission receipt.pdf',
    [inbox, queue,
      ['Receipt review', 'The system links the upload to the payment and checks for duplicates. When enabled, AI extracts the amount and reference for comparison.'],
      ['Administrator', 'The payment waits for a person to check the deposit against the bank statement and enter the verified reference. This example assumes approval.'],
      ['Billing and group onboarding', 'Billing records coverage. The group worker checks eligibility and existing participation before adding the member or sending an invitation.']],
    'Payment confirmed! Your admission is approved. You can check your membership dates in My profile.'],
  ['Fitness tips', 'What is a low-cost protein option for lunch?',
    [inbox, queue,
      ['Membership check', 'The server checks approved admission and current paid coverage for this sender. Staff access alone does not qualify.'],
      ['Fitness coaching', 'With AI enabled and budget available, the model uses the question and recent context to suggest affordable local foods.'],
      ['Delivery', 'The worker checks eligibility again before sending the answer.']],
    'Try rice with dhal, a boiled egg and seasonal greens. For a plant-based option, use chickpeas or soya meat.'],
  ['Staff login', 'Admin action · Assign walk-in access',
    [['Administrator', 'The administrator checks the phone number and authenticates. Existing member sessions are revoked on promotion.'],
      ['Account recovery agent', 'The server creates a 15-minute invitation. The queue holds its ID. The delivery worker derives the code only when needed.'],
      ['WhatsApp welcome', 'The staff member receives a one-time code and signs in with their phone number. The code is consumed at login.'],
      ['Password setup', 'Only the setup screen is available. The staff member chooses a private password and signs in again to open the front desk.']],
    'Welcome to the team!\n\nOne-time code · [hidden]\nUse it within 15 minutes. Never share this code.'],
]
const el = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
let active = 0, step = 0, timer
const buttons = flows.map(([name], index) => {
  const button = document.createElement('button')
  button.textContent = name
  button.onclick = () => { active = index; step = 0; show(!reduced) }
  document.querySelector('nav').append(button)
  return button
})
function show(playing) {
  clearTimeout(timer)
  const [, question, steps, reply] = flows[active]
  const done = step === steps.length - 1
  buttons.forEach((button, i) => button.setAttribute('aria-pressed', i === active))
  el('question').textContent = question
  const answered = done || (active === 3 && step >= 2)
  el('waiting').hidden = answered
  el('reply').hidden = !answered
  el('reply').textContent = reply
  document.querySelector('ol').replaceChildren(...steps.map(([title, text], i) => {
    const item = document.createElement('li')
    item.textContent = title
    if (i < step) item.className = 'done'
    if (step === i) {
      item.setAttribute('aria-current', 'step')
      const detail = document.createElement('p')
      detail.textContent = text
      item.append(detail)
    }
    return item
  }))
  el('count').textContent = (step + 1) + ' / ' + steps.length
  el('back').disabled = !step
  el('next').disabled = done
  el('play').textContent = done ? 'Replay' : playing ? 'Pause' : 'Play'
  timer = playing && !done ? setTimeout(() => { step++; show(true) }, 5200) : null
}
el('play').onclick = () => {
  if (step === flows[active][2].length - 1) step = 0
  show(!timer)
}
el('back').onclick = () => { step--; show(false) }
el('next').onclick = () => { step++; show(false) }
show(!reduced)
