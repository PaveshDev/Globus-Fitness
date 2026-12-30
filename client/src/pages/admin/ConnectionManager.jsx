import { useEffect, useRef, useState } from 'react'
import Icon from '../../components/common/Icon.jsx'
import { api } from '../../services/api.js'

const path = '/admin/agents/connection'
const time = (value) =>
  value ? new Date(value).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' }) : 'No connection recorded'
const safeStatus = ({ state, name, phone, last, attempts }) => ({ state, name, phone, last, attempts })

function PairingTimer({ deadline, qr }) {
  const remaining = () => Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(remaining)
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 250)
    return () => clearInterval(timer)
  }, [deadline])
  return <span role="timer">{qr ? 'QR refreshes' : 'Code expires'} in {seconds}s</span>
}

export default function ConnectionManager({ info, compact = false }) {
  const modal = useRef(null)
  const pairing = useRef(false)
  const sequence = useRef(0)
  const [session, setSession] = useState(info.connection)
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [method, setMethod] = useState('connect')
  const online = session.state === 'connected'
  const disabled = session.state === 'disabled'
  const waiting = session.state === 'waiting-for-owner'
  const locked = disabled || busy || waiting
  const needsLink = ['pairing-required', 'logged-out', 'timed-out', 'unlink-on-phone', 'pairing'].includes(session.state)
  const restoring = ['connecting', 'reconnecting'].includes(session.state)
  const label = {
    'waiting-for-owner': 'Another server is using WhatsApp. Retrying automatically.',
    standby: 'Saved session available',
    'pairing-required': 'Link the gym phone',
    connected: session.name ? 'Connected · ' + session.name : 'Connected',
    disabled: 'Disabled on the server',
  }[session.state] || session.state.replaceAll('-', ' ')
  function update(data) {
    setSession(safeStatus(data))
    setError('')
    if (!pairing.current) return
    if (!['connecting', 'pairing', 'reconnecting'].includes(data.state)) {
      pairing.current = false
      setChallenge(null)
      modal.current?.close()
    } else if (data.state !== 'pairing' || !(data.qr || data.code)) {
      setChallenge(null)
    } else {
      // Keep one local deadline per code, even when the device clock differs from the server.
      const deadline = data.remainingMs == null ? data.expires : Date.now() + data.remainingMs
      setChallenge(old => old?.expires === data.expires && old?.qr === data.qr && old?.code === data.code
        ? old : { ...data, deadline })
    }
  }
  useEffect(() => {
    let disposed = false
    let timer
    async function poll() {
      const id = sequence.current
      try {
        const result = await api(path, { cache: 'no-store', background: pairing.current })
        if (!disposed && id === sequence.current) update(result)
      } catch (err) {
        if (!disposed && id === sequence.current) {
          if (err.status === 401 || err.status === 403) {
            setChallenge(null)
            pairing.current = false
            modal.current?.close()
          }
          setError('Unable to refresh WhatsApp status.')
        }
      }
      if (!disposed) timer = setTimeout(poll, pairing.current ? 2500 : 15000)
    }
    if (!busy && !disabled) timer = setTimeout(poll, pairing.current ? 1200 : 10000)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [busy, disabled])
  useEffect(() => {
    if (!challenge?.deadline) return
    const timer = setTimeout(() => setChallenge(null), Math.max(0, challenge.deadline - Date.now()))
    return () => clearTimeout(timer)
  }, [challenge])
  // Only an explicit cancellation should interrupt a phone being linked.
  async function act(command) {
    if (
      command === 'logout' &&
      !window.confirm('Unlink WhatsApp and erase this saved session? You will need to pair again.')
    )
      return
    const id = ++sequence.current
    if (command === 'cancel') {
      pairing.current = false
      setChallenge(null)
      modal.current?.close()
    } else if (['connect', 'pair'].includes(command)) {
      setMethod(command)
      pairing.current = true
      modal.current.showModal()
    }
    setError('')
    setBusy(true)
    try {
      const data =
        command === 'refresh'
          ? await api(path, { cache: 'no-store' })
          : await api(path + '/' + command, {
              method: 'POST',
              body: command === 'pair' ? { phone } : { confirmed: command === 'logout' },
            })
      if (id === sequence.current) update(data)
    } catch (e) {
      if (id === sequence.current) {
        setError(e.message)
        pairing.current = false
        setChallenge(null)
        modal.current?.close()
      }
    } finally {
      if (id === sequence.current) setBusy(false)
    }
  }
  return (
    <div className={compact ? 'wa-connection admin-link' : 'wa-connection'}>
      {compact ? <>
        <div>
          <h2>WhatsApp</h2>
          <p role="status">{label}</p>
        </div>
        {online ? <span>+{session.phone}</span> : !disabled && (
          <button
            type="button"
            className="button button-outline button-small"
            disabled={busy}
            onClick={() => act(waiting || restoring ? 'refresh' : needsLink ? 'connect' : 'reconnect')}
          >
            <Icon name="chat" />
            {busy ? 'Checking…' : waiting || restoring ? 'Refresh status' : needsLink ? 'Show QR code' : 'Reconnect'}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </> : <>
      <div className="wa-identity">
        <strong role="status">{label}</strong>
        {online && (
          <span>
            {session.name} {session.phone && '+' + session.phone}
          </span>
        )}
      </div>
      <p>Last connected · {time(session.last)}</p>
      {disabled && (
        <p>
          Enable Baileys on the server after applying the session migration and configuring the encryption key
          and recipients.
        </p>
      )}
      {session.state === 'unlink-on-phone' && (
        <p>Local session cleared. Remove the linked device in WhatsApp on the gym phone.</p>
      )}
      {needsLink && (
        <div className="wa-pairing-options">
          <button disabled={locked} onClick={() => act('connect')}>
            Connect WhatsApp
          </button>
          <details>
            <summary>Pair with a phone number</summary>
            <label>
              Gym WhatsApp number
              <input
                type="tel"
                autoComplete="off"
                maxLength={25}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <button disabled={locked || !phone.trim()} onClick={() => act('pair')}>
              Generate pairing code
            </button>
          </details>
        </div>
      )}
      <div className="wa-actions">
        <button disabled={busy} onClick={() => act('refresh')}>
          Refresh status
        </button>
        <button disabled={locked || restoring || online || needsLink} onClick={() => act('reconnect')}>
          Reconnect
        </button>
        <button disabled={locked} onClick={() => act('disconnect')}>
          Disconnect
        </button>
        <button disabled={locked} onClick={() => act('logout')}>
          Log out linked device
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Recent receipts</summary>
        {!info.receipts?.length && <p>No receipts recorded.</p>}
        {info.receipts?.map((r, i) => (
          <p key={i}>
            {time(r.created)} · {r.action === 'receipt.flagged' ? 'Flagged for review' : 'Received'}
          </p>
        ))}
      </details>
      </>}
      <dialog
        className="wa-dialog"
        ref={modal}
        aria-labelledby="wa-title"
        onCancel={(e) => {
          e.preventDefault()
          act('cancel')
        }}
      >
        <h3 id="wa-title">Link the gym phone</h3>
        <p>
          Open WhatsApp → Linked devices → Link a device.{' '}
          {method === 'pair'
            ? 'Choose Link with phone number instead and enter this code.'
            : 'Scan the QR code below.'}
        </p>
        <div className="wa-challenge" data-method={method} role="status">
          {challenge?.qr ? (
            <img src={challenge.qr} alt="Temporary WhatsApp linking QR code" />
          ) : challenge?.code ? (
            <strong>{challenge.code}</strong>
          ) : (
            <span>Waiting for WhatsApp…</span>
          )}
        </div>
        <div className="wa-countdown">
          {challenge && <PairingTimer key={challenge.deadline} deadline={challenge.deadline} qr={!!challenge.qr} />}
        </div>
        <p>Keep this screen private. Linking gives the server access to this account.</p>
        <button className="button button-outline button-small" onClick={() => act('cancel')}>Cancel linking</button>
      </dialog>
    </div>
  )
}
