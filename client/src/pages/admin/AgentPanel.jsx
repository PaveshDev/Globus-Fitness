import WhatsAppPanel from './WhatsAppPanel.jsx'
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
      setMessage(action === 'test' ? 'Test queued. Refresh to check delivery.' : 'Saved.')
      if (!['test', 'greeting'].includes(action)) refresh()
    } catch (e) {
      setMessage(e.message)
    } finally {
      setBusy(false)
    }
  }
  const { agents, reviewCount, jobs } = data
  return (
    <section className="agent-panel" aria-busy={busy}>
      <header>
        <h2>AI agent management</h2>
        <p>
          {data.sandbox ? 'Test payments' : 'Live payments'} · Workers{' '}
          {data.workers ? (data.healthy ? 'running' : 'no recent heartbeat') : 'off'} · Groq{' '}
          {data.ai ? 'on' : 'off'} · WhatsApp {data.mode}
        </p>
      </header>
      {data.whatsapp && <WhatsAppPanel data={data} run={run} busy={busy} />}
      {message && <p role="status">{message}</p>}
      <div className="agent-metrics">
        {[
          [data.expiring, 'Registrations near expiry'],
          [data.renewals, 'Upcoming renewals'],
          [data.overdue, 'Overdue plans'],
          [reviewCount, 'Payments for review'],
        ].map(([n, label]) => (
          <div key={label}>
            <strong>{n}</strong>
            {label}
          </div>
        ))}
      </div>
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
                disabled={busy || j.kind === 'send'}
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
              {a.paused ? 'Paused' : !data.workers ? 'Workers off' : a.id === 7 && !data.groupConfigured ? 'Group invite not configured' : 'Enabled'} · {a.counts.pending || 0}{' '}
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
