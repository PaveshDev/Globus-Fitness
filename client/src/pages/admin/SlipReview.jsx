import { useEffect, useRef, useState } from 'react'
import { api, API_BASE_URL } from '../../services/api.js'
import { formatPrice } from '../../data/gym.js'
import './slipReview.css'

const uploadDate = value => new Date(value).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo',
})

export function PaymentDecision({ payment, reference, busy, disabled, reject, onConfirm }) {
  const dialog = useRef(null)
  const action = reject ? 'Reject' : 'Approve'
  return <>
    <button type="button" className={'button button-small ' + (reject ? 'button-outline' : 'button-primary')}
      disabled={busy || disabled} onClick={() => dialog.current.showModal()}>{action}</button>
    <dialog ref={dialog} className="payment-decision" aria-label={action + ' payment'}>
      <p className="review-label">{payment.sandbox ? 'Test payment' : 'Payment verification'}</p>
      <h2>{action} payment?</h2>
      <strong>{payment.user.name} · {formatPrice(payment.amountMinor / 100)}</strong>
      {reference && !reject && <p>Bank reference · {reference}</p>}
      <p>{reject ? 'The member will need to resolve this payment with the club.' :
        'Confirm that the payer, amount and unique transaction ID match the funds received in the gym’s bank or gateway. Approval activates membership coverage.'}</p>
      {payment.olderFile && <p className="review-warning">This permanently removes the original file uploaded on {uploadDate(payment.createdAt)}. The payment record and review details stay in history.</p>}
      <div className="review-actions">
        <button className="button button-outline button-small" type="button" onClick={() => dialog.current.close()}>Cancel</button>
        <button className="button button-primary button-small" type="button" disabled={busy}
          onClick={() => { dialog.current.close(); onConfirm() }}>{payment.olderFile ? action + ' and remove file' : reject ? 'Reject receipt' : 'Confirm approval'}</button>
      </div>
    </dialog>
  </>
}

function Original({ payment }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const path = payment.billingAddress
  const src = path?.startsWith('/api/uploads/') ? API_BASE_URL + path.slice(4) : null
  const mime = payment.receipt?.mime
  useEffect(() => {
    if (!src || !mime) return
    const controller = new AbortController()
    let objectUrl
    async function load() {
      const response = await fetch(src, { credentials: 'include', signal: controller.signal, cache: 'no-store' })
      if (!response.ok) throw Error()
      const blob = await response.blob()
      if (controller.signal.aborted) return
      if (blob.type !== mime || !['image/png','image/jpeg','image/webp','application/pdf'].includes(mime)) throw Error()
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, mime])
  return <section>
    <h3>Original receipt</h3>
    {!src ? <p>No original attached.</p> : <>
      {failed || !mime ? <p>Preview unavailable. Download the original to check it.</p>
        : !url ? <p role="status">Loading receipt…</p>
        : mime === 'application/pdf' ? <iframe title="Payment receipt PDF" src={url} />
        : <img src={url} alt="Submitted bank receipt" onError={() => setFailed(true)} />}
      <a href={src} download>Download original receipt</a>
    </>}
  </section>
}

function ReviewItem({ payment, refresh }) {
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const receipt = payment.receipt
  const extracted = receipt?.extraction
  const warnings = [...new Set([...(receipt?.warnings || []), ...(extracted?.warnings || [])])]
  const valid = /^[a-z0-9 /._-]{3,100}$/i.test(reference.trim()) && reference.replace(/[^a-z0-9]/gi, '').length >= 3
  async function decide(action) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('/admin/agents/' + action, { method: 'POST', body: {
        id: payment.id, confirmed: true, removeFile: !!payment.olderFile, reference: action === 'approve' ? reference.trim() : undefined,
      } })
      refresh(payment.user.name + ' · ' + formatPrice(payment.amountMinor / 100) +
        (action === 'approve' ? ' payment approved.' : ' receipt rejected.') + (payment.olderFile ? ' Original file removed.' : ''))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return <article className="review-card" aria-busy={busy}>
    <header><div><h3>{payment.user.name}</h3><p>{payment.description}</p>
      {payment.createdAt && <p className="review-label">Uploaded {uploadDate(payment.createdAt)}</p>}</div>
      <strong>{formatPrice(payment.amountMinor / 100)}</strong></header>
    <div className="review-grid">
      <div><Original payment={payment} />
        {payment.olderFile && <p className="review-warning">Approving or rejecting this older receipt will remove its original file. Download a copy first if needed.</p>}
      </div>
      <section>
        <h3>{receipt ? 'AI receipt details' : 'Gateway payment'}</h3>
        {receipt?.reference && <p>Submitted reference · {receipt.reference}</p>}
        {warnings.length > 0 && <p className="review-warning">{warnings.join(' · ')}</p>}
        {extracted ? <dl>
          {Object.entries(extracted).filter(([key]) => key !== 'warnings').map(([key, value]) =>
            <div key={key}><dt>{key}</dt><dd>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value ?? 'Unreadable')}</dd></div>)}
        </dl> : <p>{receipt ? 'No AI reading available yet. Check the original manually.' : 'Check the transaction in the payment gateway.'}</p>}
        {receipt && <div className="field-group">
          <label htmlFor="verified-reference">Verified bank reference</label>
          <input id="verified-reference" placeholder="Enter bank transaction ID" value={reference} autoComplete="off" disabled={busy} maxLength={100}
            onChange={e => setReference(e.target.value)} aria-describedby="reference-help" />
          <small id="reference-help">Enter the unique transaction ID from the gym’s bank statement. Check the payer and amount independently. Never rely on the AI reading alone.</small>
          {reference && !valid && <p role="alert">Use at least 3 letters or digits. Spaces, dots, slashes, underscores and hyphens are allowed.</p>}
        </div>}
        {error && <p className="form-status error" role="alert">{error}</p>}
        <div className="review-actions">
          <PaymentDecision payment={payment} reference={reference} busy={busy}
            disabled={!!receipt && (!valid || warnings.includes('duplicate file'))} onConfirm={() => decide('approve')} />
          {receipt && <PaymentDecision payment={payment} busy={busy} reject onConfirm={() => decide('reject')} />}
        </div>
      </section>
    </div>
  </article>
}

export default function SlipReview({ data, initialId, refresh, olderOnly, onFilter }) {
  const [selected, setSelected] = useState(initialId)
  const payment = selected ? data.queue.find(p => p.id === selected) : data.queue[0]
  return <section className="slip-review">
    <p className="review-label">{data.sandbox ? 'Test payments' : 'Live payments'} · {data.total} awaiting review</p>
    <h2>Slip review</h2>
    {!initialId && <div className="record-filters" role="group" aria-label="Receipt age">
      <button type="button" className="button button-outline button-small" aria-pressed={!olderOnly}
        onClick={() => onFilter(false)}>All pending</button>
      <button type="button" className="button button-outline button-small" aria-pressed={olderOnly}
        onClick={() => onFilter(true)}>Older receipts ({data.olderCount ?? 0})</button>
    </div>}
    {!data.queue.length ? <p role="status">{olderOnly ? 'No receipts from earlier months need review.' : 'No payments awaiting review.'}</p> : <>
      <div className="field-group">
        <label htmlFor="review-choice">Payment to review</label>
        <select id="review-choice" value={payment?.id || ''} onChange={e => setSelected(e.target.value)}>
          {!payment && <option value="">Select another payment</option>}
          {data.queue.map(p => <option key={p.id} value={p.id}>{p.createdAt && uploadDate(p.createdAt) + ' · '}{p.user.name} · {p.description} · {formatPrice(p.amountMinor / 100)}</option>)}
        </select>
      </div>
      {payment ? <ReviewItem key={payment.id} payment={{ ...payment, sandbox: data.sandbox }} refresh={refresh} />
        : <p role="status">This payment is no longer in the current queue. Refresh to check its status.</p>}
    </>}
  </section>
}
