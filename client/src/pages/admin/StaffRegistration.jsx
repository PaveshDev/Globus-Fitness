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
    }}>+ Add walk-in staff</button>
    <dialog ref={dialog} aria-labelledby="staff-title" className="walkin-modal-backdrop"
      onCancel={event => { event.preventDefault(); close() }}>
      <div className="walkin-modal-card">
        <div className="walkin-modal-header">
          <h2 id="staff-title">Add walk-in staff</h2>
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
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const lookup = usePhoneLookup(phone, true)
  const member = lookup.selected
  const allowed = lookup.complete && (creating ? !member : member?.role === 'MEMBER')

  function changeMode(next) {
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
        memberId: member?.id ?? null, phone, name: fields.get('name'), password: fields.get('password'),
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

  if (result) return <div className="walkin-modal-form">
    <p role="status">{result.user.name} now has walk-in staff access. {result.queued
      ? 'The WhatsApp welcome is queued.' : 'WhatsApp is unavailable. The welcome was not queued.'}</p>
    <p>Share the new staff password privately. It isn’t included in the welcome message.</p>
    <button type="button" className="button button-primary" onClick={close}>Done</button>
  </div>

  return <form className="walkin-modal-form" onSubmit={submit}>
    <p className="modal-description">Walk-in staff can register members and record cash payments. They cannot view receipts or manage staff.</p>
    <div className="staff-mode" role="group" aria-label="Staff registration method">
      {[true, false].map(next => <button key={String(next)} type="button" disabled={busy}
        aria-pressed={creating === next} onClick={() => changeMode(next)}
        className={`button button-small ${creating === next ? 'button-primary' : 'button-outline'}`}>
        {next ? 'New staff' : 'Existing member'}
      </button>)}
    </div>
    <PhoneLookup staff creating={creating} lookup={lookup} value={phone} disabled={busy} onChange={value => { setPhone(value); setError('') }} />
    {creating && member?.role === 'MEMBER' && <button type="button" className="button button-outline" onClick={() => changeMode(false)}>
      Use this existing member
    </button>}
    {!creating && lookup.complete && !member && <button type="button" className="button button-outline" onClick={() => changeMode(true)}>
      Register as new staff
    </button>}
    {(creating ? !member : allowed) && <div className="walkin-modal-form" key={member?.id ?? 'new'}>
      {creating ? <label className="field-group">Full name
          <input name="name" required minLength={2} maxLength={120} disabled={busy} autoComplete="off" />
        </label> : <p className="modal-description">This replaces member access and signs out all devices. Payment history is preserved.</p>}
      <label className="field-group">New staff password
        <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy} />
        <small>Use at least 8 characters with uppercase, lowercase and a number.</small>
      </label>
      <label className="field-group">Your administrator password
        <input name="adminPassword" type="password" autoComplete="current-password" maxLength={128} required disabled={busy} />
      </label>
      <label className="walkin-option"><input key={phone} type="checkbox" required name="confirmed" disabled={!allowed || busy} />
        I verified this number. Assign walk-in access and send a WhatsApp welcome.</label>
    </div>}
    {error && <p role="alert" className="form-status error">{error}</p>}
    <button type="submit" className="button button-primary" disabled={!allowed || busy}>
      {busy ? 'Assigning…' : creating ? 'Register and assign staff' : 'Assign walk-in role'}
    </button>
  </form>
}
