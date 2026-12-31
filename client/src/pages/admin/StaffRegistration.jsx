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
  const [includeMembership, setIncludeMembership] = useState(false)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const lookup = usePhoneLookup(phone, true)
  const member = lookup.selected
  const enrollOnly = member?.role === 'WALK_IN' && !member.staffMemberSince
  const allowed = lookup.complete && (creating ? !member : member?.role === 'MEMBER' || enrollOnly)

  function changeMode(next) {
    if (next !== creating) setIncludeMembership(false)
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
        enroll: enrollOnly || fields.has('enroll'), memberId: member?.id ?? null, phone, name: fields.get('name'), password: fields.get('password'),
        adminPassword: fields.get('adminPassword'), confirmed: fields.has('confirmed'),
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
    <p role="status">{result.user.name} can now open My membership with the same staff login. Refresh the staff dashboard to see the switch. Admission is unpaid.</p>
    <button type="button" className="button button-primary" onClick={close}>Done</button>
  </div>
  if (result) return <div className="walkin-modal-form">
    <p role="status">{result.user.name} now has walk-in staff access. {result.queued
      ? 'The WhatsApp welcome is queued.' : 'WhatsApp is unavailable. The welcome was not queued.'}</p>
    {result.user.staffMemberSince && <p>Use My membership to manage personal payments with the same login.</p>}
    <p>Share the new staff password privately. It isn’t included in the welcome message.</p>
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
    {!creating && <p className="modal-description">Find a member to add staff access, or find a staff account to add gym membership.</p>}
    <PhoneLookup staff creating={creating} lookup={lookup} value={phone} disabled={busy} onChange={value => { setPhone(value); setIncludeMembership(false); setError('') }} />
    {creating && (member?.role === 'MEMBER' || enrollOnly) && <button type="button" className="button button-outline" onClick={() => changeMode(false)}>
      {enrollOnly ? 'Add gym membership' : 'Use this existing member'}
    </button>}
    {!creating && lookup.complete && !member && <button type="button" className="button button-outline" onClick={() => changeMode(true)}>
      Register as new staff
    </button>}
    {(creating ? !member : allowed) && <div className="walkin-modal-form" key={member?.id ?? 'new'}>
      {creating ? <label className="field-group">Full name
          <input name="name" required minLength={2} maxLength={120} disabled={busy} autoComplete="off" />
        </label> : !enrollOnly && <p className="modal-description">Membership and payment history stay intact. All devices will sign out. The new password opens both areas.</p>}
      {creating && <label className="walkin-option"><input type="checkbox" name="enroll" checked={includeMembership} onChange={e => setIncludeMembership(e.target.checked)} disabled={busy} />
        Also register as a gym member. The first 30 days start today. Rs. 2,500 admission is payable separately.</label>}
      {enrollOnly && <p className="modal-description">Keep the same login. The first 30 days start today. Rs. 2,500 admission is payable separately.</p>}
      {!enrollOnly && <label className="field-group">New staff password
        <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy} />
        <small>Use at least 8 characters with uppercase, lowercase and a number.</small>
      </label>}
      <label className="field-group">Your administrator password
        <input name="adminPassword" type="password" autoComplete="current-password" maxLength={128} required disabled={busy} />
      </label>
      <label className="walkin-option"><input key={phone + includeMembership} type="checkbox" required name="confirmed" disabled={!allowed || busy} />
        I verified this number. {enrollOnly ? 'Register membership' : includeMembership ? 'Assign staff access and register membership' : 'Assign walk-in access'} and send a WhatsApp welcome.</label>
    </div>}
    {error && <p role="alert" className="form-status error">{error}</p>}
    <button type="submit" className="button button-primary" disabled={!allowed || busy}>
      {busy ? 'Assigning…' : enrollOnly ? 'Add gym membership' : creating ? 'Register and assign staff' : 'Assign walk-in role'}
    </button>
  </form>
}
