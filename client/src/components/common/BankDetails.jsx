import { useState } from 'react'
import Icon from './Icon.jsx'

export default function BankDetails({ bank, amount, reference }) {
  const [status, setStatus] = useState('')
  if (!bank) return <p className="payment-note">Contact the gym for verified transfer details before paying.</p>

  async function copyAccount() {
    try {
      await navigator.clipboard.writeText(bank.accountNumber)
      setStatus('Copied')
    } catch {
      setStatus('Select the account number to copy it manually.')
    }
  }

  return (
    <div className="bank-card">
      <div className="bank-card-header">
        <Icon name="bank" />
        <span className="bank-title">{bank.bankName}</span>
        {bank.accountType && <span className="bank-type">{bank.accountType}</span>}
      </div>
      <dl className="bank-data-list">
        <div className="bank-data-row">
          <dt>Account holder</dt>
          <dd>{bank.accountName}</dd>
        </div>
        <div className="bank-data-row">
          <dt>Account number</dt>
          <dd>
            <div className="account-number-pill">
              <span>{bank.accountNumber}</span>
              <button
                type="button"
                className="copy-pill-button"
                onClick={copyAccount}
                aria-label="Copy account number"
              >
                <Icon name={status === 'Copied' ? 'check' : 'copy'} />
                {status === 'Copied' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <span role="status" className={status === 'Copied' ? 'sr-only' : 'payment-note'}>
              {status}
            </span>
          </dd>
        </div>
        {bank.branch && (
          <div className="bank-data-row">
            <dt>Branch</dt>
            <dd>{bank.branch}</dd>
          </div>
        )}
        {amount && (
          <div className="bank-data-row">
            <dt>Amount due</dt>
            <dd className="bank-amount-highlight">{amount}</dd>
          </div>
        )}
        {reference && (
          <div className="bank-data-row">
            <dt>Reference</dt>
            <dd>{reference}</dd>
          </div>
        )}
      </dl>
    </div>
  )
}
