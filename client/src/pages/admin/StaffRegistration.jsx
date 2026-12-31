import { useRef, useState } from 'react'
import { api } from '../../services/api.js'
import Icon from '../../components/common/Icon.jsx'
import PhoneLookup from './PhoneLookup.jsx'
import usePhoneLookup from '../../hooks/usePhoneLookup.js'

export default function StaffRegistration({ refresh }) {
  const dialog = useRef(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  function close() {
    if (!busy) {
      dialog.current.close()
      setOpen(false)
    }
  }
  return <>
    <button type="button" className="button button-outline button-small" onClick={() => {
      setOpen(true)
      dialog.current.showModal()
    }}>Manage walk-in staff</button>
    <dialog ref={dialog} aria-labelledby="staff-title" className="walkin-modal-backdrop"
      onCancel={event => { event.preventDefault(); close() }}>
      <div className="walkin-modal-card">
        <div className="walkin-modal-header">
          <h2 id="staff-title">Manage walk-in staff</h2>
          <button type="button" className="icon-button" aria-label="Close staff registration" disabled={busy} onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {open && <StaffForm {...{ busy, setBusy, refresh, close }} />}
      </div>
    </dialog>
  </>
}

function StaffForm({ busy, setBusy, refresh, close }) {
  const [creating, setCreating] = useState(true)
  const [choice, setChoice] = useState(null)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const lookup = usePhoneLookup(phone, true)
  const member = lookup.selected
  const resend = !!member?.pendingSetup
  const managing = member?.role === 'WALK_IN' && !resend
  const previous = managing ? member.coverage : undefined
  const coverage = choice ?? previous ?? (creating ? 'staff' : 'regular')
  const allowed = lookup.complete && (creating ? !member : member?.role === 'MEMBER' || (managing && coverage !== previous) || resend)

  function changeMode(next) {
    if (next !== creating) setChoice(null)
    setCreating(next)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || !allowed) return
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const data = await api('/admin/staff', { method: 'POST', body: {
        ...(!resend && { coverage, previousCoverage: previous }), memberId: member?.id ?? null, phone, name: fields.get('name'), resend,
        adminPassword: fields.get('adminPassword'),
      } })
      setResult(data)
      refresh()
    } catch (err) {
      setError(err.fields?.password || err.fields?.name || err.message)
    } finally {
      setBusy(false)
    }
  }

  if (result?.enrolled) return <div className="walkin-modal-form">
    <p role="status">{result.user.name} can now open My membership with the same staff login. {result.complimentary ? 'Complimentary coverage is active.' : 'Regular fees apply. Check My membership for current payment status.'}</p>
    <button type="button" className="button button-primary" onClick={close}>Done</button>
  </div>
  if (result) return <div className="walkin-modal-form">
    <p role="status">{result.user.name} now has walk-in staff access. {result.queued
      ? 'The WhatsApp welcome is queued.' : 'WhatsApp is unavailable. The welcome was not queued.'}</p>
    {result.user.staffMemberSince && <p>Open My membership with the same login to check personal gym coverage.</p>}
    <p>After signing in with the WhatsApp code, staff set their own password. To resend, look up the number under Existing account.</p>
    <button type="button" className="button button-primary" onClick={close}>Done</button>
  </div>

  return <form className="walkin-modal-form" onSubmit={submit}>
    <p className="modal-description">Walk-in staff can register members and record cash payments. They cannot view receipts or manage staff.</p>
    <div className="staff-mode" role="group" aria-label="Staff registration method">
      {[true, false].map(next => <button key={String(next)} type="button" disabled={busy}
        aria-pressed={creating === next} onClick={() => changeMode(next)}
        className={`button button-small ${creating === next ? 'button-primary' : 'button-outline'}`}>
        {next ? 'New staff' : 'Existing account'}
      </button>)}
    </div>
    {!creating && <p className="modal-description">Search by phone to assign staff access or change a staff member’s gym coverage.</p>}
    <PhoneLookup staff creating={creating} lookup={lookup} value={phone} disabled={busy} onChange={value => { setPhone(value); setChoice(null); setError('') }} />
    {creating && (member?.role === 'MEMBER' || managing || resend) && <button type="button" className="button button-outline" onClick={() => changeMode(false)}>
      {resend ? 'Manage pending invitation' : managing ? 'Manage gym membership' : 'Use this existing member'}
    </button>}
    {!creating && lookup.complete && !member && <button type="button" className="button button-outline" onClick={() => changeMode(true)}>
      Register as new staff
    </button>}
    {(creating ? !member : allowed || managing) && <div className="walkin-modal-form" key={member?.id ?? 'new'}>
      {creating ? <label className="field-group">Full name
          <input name="name" required minLength={2} maxLength={120} disabled={busy} autoComplete="off" />
        </label> : !resend && !managing && <p className="modal-description">Membership and payment history stay intact. All devices will sign out. The new password opens both areas.</p>}
      {!resend && <label className="field-group">Gym membership
        <select value={coverage} disabled={busy} onChange={e => setChoice(e.target.value)}>
          {(creating || previous === 'staff') && <option value="staff">Staff only</option>}
          <option value="regular">Regular membership</option>
          <option value="complimentary">Complimentary membership</option>
        </select>
        <small>{coverage === 'staff' ? 'Front desk access only. No gym fees or reminders.'
          : coverage === 'complimentary' ? 'No admission or monthly fees until the main admin revokes this benefit.'
          : previous === 'complimentary' ? 'This revokes complimentary access. Existing payments and coverage dates stay unchanged.'
          : creating || previous === 'staff' ? 'Rs. 2,500 admission is payable separately. After 48 hours, coverage starts on approval.'
          : 'Keep existing payments and membership dates.'}</small>
      </label>}
      <label className="field-group">Your administrator password
        <input name="adminPassword" type="password" autoComplete="current-password" maxLength={128} required disabled={busy} />
      </label>
      {!managing && <p className="modal-description">Check the WhatsApp number before sending. The one-time code expires in 15 minutes. Staff choose their own password.</p>}
    </div>}
    {error && <p role="alert" className="form-status error">{error}</p>}
    <button type="submit" className="button button-primary" disabled={!allowed || busy}>
      {busy ? 'Saving…' : resend ? 'Resend one-time code' : managing ? previous === 'complimentary' && coverage === 'regular' ? 'Revoke complimentary access' : 'Update membership' : creating ? 'Register and assign staff' : 'Assign walk-in role'}
    </button>
  </form>
}
