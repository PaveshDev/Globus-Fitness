import { useState } from 'react'
import { api } from '../../services/api.js'
import './agents.css'

export default function AgentPanel({ data, refresh }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function run(action, fields = {}, question) {
    if (busy || (question && !window.confirm(question))) return
    setBusy(true)
    try {
      await api('/admin/agents/' + action, {
        method: 'POST',
        body: { ...fields, confirmed: Boolean(question) },
      })
      setMessage('Saved.')
      refresh()
    } catch (e) {
      setMessage(e.message)
    } finally {
      setBusy(false)
    }
  }
  const { agents, queue, delivery, jobs } = data
  return (
    <section className="agent-panel" aria-busy={busy}>
      <header>
        <h2>AI agent management</h2>
        <p>
          {data.sandbox ? 'Sandbox' : 'Production'} · Workers{' '}
          {data.workers ? (data.healthy ? 'running' : 'no recent heartbeat') : 'off'} · Groq{' '}
          {data.ai ? 'on' : 'off'} · WhatsApp {data.mode}
        </p>
        <button
          disabled={!data.canTest || busy}
          onClick={() => run('test', {}, 'Queue a test for the first allowlisted number?')}
        >
          Queue test message
        </button>
        {message && <p role="status">{message}</p>}
      </header>
      <div className="agent-metrics">
        {[
          [data.expiring, 'Registrations near expiry'],
          [data.renewals, 'Upcoming renewals'],
          [data.overdue, 'Overdue plans'],
          [queue.length, 'Payments for review'],
        ].map(([n, label]) => (
          <div key={label}>
            <strong>{n}</strong>
            {label}
          </div>
        ))}
      </div>
      <h3>Payment verification</h3>
      <p>Compare each original with the bank statement. Automated readings can be wrong.</p>
      {!queue.length && <p>No payments awaiting review.</p>}
      {queue.map((p) => (
        <form
          key={p.id}
          onSubmit={(e) => {
            e.preventDefault()
            run(
              'approve',
              { id: p.id, reference: e.currentTarget.elements.reference?.value },
              'Have you independently verified the payer, amount and unique reference in the bank or gateway?',
            )
          }}
        >
          <h4>
            {p.user.name} · LKR {p.amountMinor / 100}
          </h4>
          <p>{p.description}</p>
          {p.billingAddress.startsWith('/api/uploads/') && (
            <a href={p.billingAddress} download>
              Download original receipt
            </a>
          )}
          {p.receipt && (
            <>
              <p className="agent-alert">{p.receipt.warnings.join(' · ') || 'Manual verification required'}</p>
              {p.receipt.reference && <p>Submitted reference {p.receipt.reference}</p>}
              {p.receipt.extraction && (
                <dl>
                  {Object.entries(p.receipt.extraction).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{String(value ?? 'Unreadable')}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <label>
                Verified bank reference
                <input name="reference" required minLength={3} maxLength={100} />
              </label>
            </>
          )}
          <button disabled={busy || p.receipt?.warnings.includes('duplicate file')}>Approve</button>
          {p.description.includes('Bank Transfer') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run('reject', { id: p.id }, 'Reject this bank transfer proof?')}
            >
              Reject
            </button>
          )}
        </form>
      ))}
      <h3>Manager follow-up</h3>
      {!jobs.length && <p>No open cases.</p>}
      {jobs.map((j) => (
        <div className="agent-row" key={j.key}>
          <div>
            <strong>{j.reason || j.kind}</strong>
            <p>
              {j.phone} · {j.state}
            </p>
          </div>
          {j.kind === 'human' ? (
            <button disabled={busy} onClick={() => run('resolve', { key: j.key })}>
              Resolve
            </button>
          ) : (
            <div>
              <button disabled={busy} onClick={() => run('escalate', { key: j.key })}>
                Escalate
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  run(
                    'retry',
                    { key: j.key },
                    'Check delivery first. Retrying may duplicate a message. Continue?',
                  )
                }
              >
                Retry
              </button>
            </div>
          )}
        </div>
      ))}
      <h3>Agent activity</h3>
      {agents.map((a) => (
        <div key={a.id} className="agent-row">
          <div>
            <strong>{a.name}</strong>
            <p>
              {a.paused ? 'Paused' : !data.workers ? 'Workers off' : 'Enabled'} · {a.counts.pending || 0}{' '}
              pending · {(a.counts.failed || 0) + (a.counts.uncertain || 0)} failed or uncertain
            </p>
            <small>
              {a.last
                ? new Date(a.last).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })
                : 'No activity recorded'}
            </small>
          </div>
          <button disabled={busy} onClick={() => run(a.paused ? 'resume' : 'pause', { id: a.id })}>
            {a.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      ))}
      <h3>WhatsApp delivery</h3>
      <p>{delivery.map((d) => (d.delivery || 'Queued') + ' ' + d._count).join(' · ') || 'No messages'}</p>
      <h3>Groq usage · last 24 hours</h3>
      <p>{data.errors} failed or limited requests</p>
      {data.usage.map((u) => (
        <p key={u.model}>
          {u.model} · {u._count}/{data.limit} requests · {u._sum.tokens} tokens · {u._sum.reserved}/
          {data.budget} budgeted
        </p>
      ))}
    </section>
  )
}
