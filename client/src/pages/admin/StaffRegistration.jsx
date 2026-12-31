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
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const lookup = usePhoneLookup(phone, true)
  const member = lookup.selected
  const allowed = lookup.complete && (!member || member.role === 'MEMBER')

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
    <PhoneLookup staff lookup={lookup} value={phone} disabled={busy} onChange={value => { setPhone(value); setError('') }} />
    {allowed && <>
      {member ? <p className="modal-description">This replaces member access and signs out all devices. Payment history is preserved.</p>
        : <label className="field-group">Full name
          <input name="name" required minLength={2} maxLength={120} disabled={busy} autoComplete="off" />
        </label>}
      <label className="field-group">New staff password
        <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy} />
        <small>Use at least 8 characters with uppercase, lowercase and a number.</small>
      </label>
      <label className="field-group">Your administrator password
        <input name="adminPassword" type="password" autoComplete="current-password" maxLength={128} required disabled={busy} />
      </label>
      <label className="walkin-option"><input type="checkbox" required name="confirmed" disabled={busy} />
        I verified this number. Assign walk-in access and send a WhatsApp welcome.</label>
    </>}
    {error && <p role="alert" className="form-status error">{error}</p>}
    <button type="submit" className="button button-primary" disabled={!allowed || busy}>
      {busy ? 'Assigning…' : member ? 'Assign walk-in role' : 'Register and assign staff'}
    </button>
  </form>
}
