import { formatPrice } from '../../data/gym.js'

export default function PaymentTable({ payments, admin = false }) {
  if (!payments.length) return <p className="empty-state">No payment records yet.</p>
  return (
    <div className="table-scroll" role="region" aria-label="Payment records" tabIndex={0}>
      <table className="records-table">
        <caption className="sr-only">Payment records, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Payment</th>
            {admin && <th scope="col">Member</th>}
            <th scope="col">Date</th>
            <th scope="col">Amount</th>
            <th scope="col">Status</th>
            <th scope="col">Receipt / Slip</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={payment.id}>
              <td data-label="Payment">
                <strong>{payment.description}</strong>
                {payment.sandbox && <span className="test-label">Test payment</span>}
                <small>Order: {payment.id}</small>
                {payment.providerPaymentId && <small>PayHere: {payment.providerPaymentId}</small>}
              </td>
              {admin && <td data-label="Member">{payment.user?.name}<small>+{payment.user?.phone}</small></td>}
              <td data-label="Date">{new Date(payment.createdAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' })}</td>
              <td data-label="Amount" className="amount-cell">{formatPrice(payment.amountMinor / 100)}</td>
              <td data-label="Status">
                <span className={`payment-status status-${payment.status.toLowerCase()}`}>
                  {({ PENDING: 'Pending Verification', PAID: 'Paid', FAILED: 'Failed', CANCELLED: 'Cancelled', CHARGEDBACK: 'Charged back' })[payment.status] || payment.status}
                </span>
              </td>
              <td data-label="Receipt">
                {payment.billingAddress?.startsWith('http') || payment.billingAddress?.startsWith('/api/uploads') ? (
                  <a href={payment.billingAddress} target="_blank" rel="noopener noreferrer" className="slip-link-pill">
                    📄 View Slip
                  </a>
                ) : (
                  <span style={{ color: '#64748b', fontSize: '11px' }}>—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
