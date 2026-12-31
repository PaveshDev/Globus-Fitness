import { useState } from 'react'
import { api } from '../../services/api.js'
import { formatPrice } from '../../data/gym.js'
import useApi from '../../hooks/useApi.js'

const labels = { monthly: 'Monthly renewal', 'day-pass': 'Day pass' }

function Editor() {
  const { data, loading, error, reload } = useApi('/payments/fees')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')
  const [draft, setDraft] = useState({})
  const values = { ...data, ...draft }
  const changed = Object.keys(labels).some(id => Number(values[id]) !== data?.[id])
  function refresh() {
    setProblem('')
    setSaved('')
    setDraft({})
    reload()
  }
  async function submit(event) {
    event.preventDefault()
    if (busy || !changed) return
    const passwordInput = event.currentTarget.elements.adminPassword
    const fees = { monthly: Number(values.monthly), 'day-pass': Number(values['day-pass']) }
    setBusy(true)
    setProblem('')
    try {
      await api('/admin/fees', { method: 'POST', body: {
        fees, previous: data, adminPassword: passwordInput.value,
      } })
      refresh()
      setSaved('Fees saved. Monthly renewal ' + formatPrice(fees.monthly) + ' · Day pass ' + formatPrice(fees['day-pass']))
    } catch (err) {
      setProblem(err.message)
    } finally {
      passwordInput.value = ''
      setBusy(false)
    }
  }
  if (loading) return <p role="status">Loading current fees…</p>
  if (error) return <p role="alert">{error} <button className="button button-outline" onClick={refresh}>Retry</button></p>
  return <form onSubmit={submit} className="fee-editor">
    <p>New prices apply to future payments. Existing payments and the Rs. 2,500 admission fee stay unchanged.</p>
    <div className="fee-inputs">
      {Object.entries(labels).map(([id, label]) => <label key={id} className="field-group">
        {label} (Rs.)
        <input required type="number" inputMode="numeric" min="1" step="1" max="21474836" disabled={busy}
          value={values[id]} onChange={event => {
            setDraft({ ...draft, [id]: event.target.value })
            setSaved('')
            setProblem('')
          }} />
        <small>Current · {formatPrice(data[id])}</small>
      </label>)}
    </div>
    {changed && <label className="field-group">Confirm with your administrator password
      <input type="password" name="adminPassword" required maxLength={128} autoComplete="current-password" disabled={busy} />
    </label>}
    {problem && <p className="form-status error" role="alert">{problem}</p>}
    {saved && <p className="account-notice" role="status">{saved}</p>}
    <div className="desk-actions">
      <button type="submit" disabled={busy || !changed} className="button button-primary button-small">{busy ? 'Saving…' : 'Save fees'}</button>
      <button type="button" disabled={busy} className="button button-outline button-small" onClick={refresh}>Reload current fees</button>
    </div>
  </form>
}

export default function FeeSettings() {
  const [open, setOpen] = useState(false)
  return <details className="admin-bank fee-settings" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Manage fees · Monthly renewal and day pass</summary>
    {open && <Editor />}
  </details>
}
