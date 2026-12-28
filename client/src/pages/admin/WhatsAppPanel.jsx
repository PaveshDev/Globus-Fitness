import ConnectionManager from './ConnectionManager.jsx'
import { useState } from 'react'

const time = (value) =>
  value ? new Date(value).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' }) : 'None yet'

export default function WhatsAppPanel({ data, run, busy }) {
  const w = data.whatsapp
  const [greeting, setGreeting] = useState(w.greeting || '')
  const [body, setBody] = useState(w.preview)
  const [template, setTemplate] = useState('')
  const counts = (filter) => data.delivery.filter(filter).reduce((sum, row) => sum + row._count, 0)
  const metrics = {
    Pending: counts((row) => row.state === 'pending'),
    Processing: counts((row) => row.state === 'running'),
    Accepted: counts((row) => ['accepted', 'sent', 'delivered', 'read', 'failed'].includes(row.delivery)),
    Sent: counts((row) => ['sent', 'delivered', 'read'].includes(row.delivery)),
    Delivered: counts((row) => ['delivered', 'read'].includes(row.delivery)),
    Read: counts((row) => row.delivery === 'read'),
    Failed: counts((row) => row.delivery === 'failed' || row.state === 'failed'),
    Suppressed: counts((row) => row.state === 'suppressed'),
    Uncertain: counts((row) => row.state === 'uncertain'),
  }
  const fixed = template && template !== 'first_welcome_messsage'
  const preview = fixed ? template : body.trim()
  return (
    <section className="wa-report" aria-label="WhatsApp activity">
      <h3>
        WhatsApp · {w.provider === 'baileys' ? 'Baileys' : w.provider} / {w.mode}
      </h3>
      {w.connection ? (
        <ConnectionManager info={w} />
      ) : (
        <p>
          {w.configured ? 'Local settings present' : 'Setup incomplete'} · Webhook · {w.hook}
        </p>
      )}
      {w.used != null && (
        <div className="wa-usage">
          <strong>
            {w.exhausted ? 'Quota exhausted' : w.used + ' / ' + w.limit + ' requests counted locally'}
          </strong>
          <progress
            aria-label="Sandbox requests counted locally"
            max={w.limit}
            value={w.exhausted ? w.limit : w.used}
          />
        </div>
      )}
      <div className="wa-totals">
        {Object.entries(metrics).map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            {label}
          </div>
        ))}
      </div>
      <p>Last send accepted · {time(w.last)}</p>
      <details>
        <summary>Recent messages</summary>
        {!w.recent.length && <p>No messages yet.</p>}
        {w.recent.map((row, i) => (
          <div className="agent-row" key={i}>
            {time(row.created)}{' '}
            <strong>
              {row.state} {row.delivery}
            </strong>
          </div>
        ))}
      </details>
      {w.greeting && (
        <details>
          <summary>Registration greeting</summary>
          <label>
            Freeform greeting
            <textarea
              rows={3}
              maxLength={200}
              value={greeting}
              onChange={(e) => setGreeting(e.target.value)}
            />
          </label>
          <p>
            Use {'{memberName}'} or {'{gymName}'}. Payment instructions follow automatically. This edits the
            greeting only.
          </p>
          <blockquote>
            {greeting.replaceAll('{memberName}', 'Sam').replaceAll('{gymName}', 'Globus Fitness Club')}
          </blockquote>
          <button disabled={busy || !greeting.trim()} onClick={() => run('greeting', { body: greeting })}>
            Save greeting
          </button>
        </details>
      )}
      {w.mode !== 'live' && (
        <details>
          <summary>Preview a test message</summary>
          {w.templates && (
            <label>
              Message type
              <select value={template} onChange={(e) => setTemplate(e.target.value)}>
                <option value="">Freeform text</option>
                {['disclaimer', 'first_welcome_messsage', 'interactive_template_sandbox'].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          )}
          {!fixed && (
            <label>
              {template ? 'Template parameter' : 'Test wording'}
              <textarea rows={3} maxLength={600} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
          )}
          <p>{template ? 'Provider template · ' + template : 'Freeform preview'}</p>
          <blockquote>{preview}</blockquote>
          {!data.canTest && <p>Requires a worker and a consenting, registered test recipient.</p>}
          {!w.open && !template && <p>Message the test chat to open a service window.</p>}
          <button
            disabled={busy || !data.canTest || !preview || (!w.open && !template)}
            onClick={() =>
              run(
                'test',
                { body: preview, template },
                'Queue one test for the configured test member? This sends a real WhatsApp message.',
              )
            }
          >
            Send test message
          </button>
        </details>
      )}
    </section>
  )
}
