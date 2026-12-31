import { Link } from 'react-router'
import { useAuth } from '../../context/AuthContext.js'

import useApi from '../../hooks/useApi.js'
import Icon from '../../components/common/Icon.jsx'
import BankDetails from '../../components/common/BankDetails.jsx'
import SendAdmissionSlip from '../../components/common/SendAdmissionSlip.jsx'

function MembershipSummary() {
  const { user } = useAuth()
  const { data, loading, error, reload } = useApi('/payments/options')
  if (loading) return <p role="status">Checking membership…</p>
  if (error)
    return (
      <div>
        <p role="alert">{error}</p>
        <button className="button button-outline" onClick={reload}>
          Retry
        </button>
      </div>
    )
  const { admission, membership } = data
  const expiry = membership?.expiry && new Date(membership.expiry)
  const date = expiry?.toLocaleDateString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium' })
  if (admission.status === 'COMPLIMENTARY') return <div>
    <h1 id="profile-title">Complimentary membership</h1>
    <p className="account-intro">Your staff membership is active. No admission or monthly payment is due.</p>
    <Link className="button button-outline" to="/member/payments">View payment history</Link>
  </div>
  const approved = admission.status === 'APPROVED'
  const pending = ['AWAITING_ADMIN', 'AWAITING_VERIFICATION'].includes(admission.status)
  const reviewing = membership?.phase === 'SUSPICIOUS_REVIEW'
  const active = approved && expiry > new Date()
  if (admission.status === 'PAYMENT_REQUIRED' && !reviewing) {
    return (
      <div className="admission-start">
        <div>
          <h1 id="profile-title">{admission.overdue ? 'Membership inactive' : 'Admission due'}<span>.</span></h1>
          <p className="account-intro">{admission.overdue ? 'Your front desk access is unchanged. Pay the Rs. 2,500 admission fee anytime. Your first 30 days start when the payment is approved.' : 'Your first 30 days start on your registration date. Pay the one-time Rs. 2,500 admission fee and send your receipt within 48 hours to confirm your membership.'}</p>
          <BankDetails bank={data.bank} amount="Rs. 2,500" reference={user.phone} />
        </div>
        <div className="admission-next">
          <h2>Already paid?</h2>
          <SendAdmissionSlip user={user} />
          <Link to="/member/payments">Upload on the website instead</Link>
          <button type="button" className="button button-outline" onClick={reload}>Refresh payment status</button>
        </div>
      </div>
    )
  }
  const headline = reviewing
    ? 'Under review'
    : pending
      ? 'Receipt received'
      : !approved
        ? 'Admission due'
        : active
          ? 'Active member'
          : expiry
            ? 'Renewal due'
            : 'Admission approved'
  const description =
    reviewing || pending
      ? 'The gym team will confirm your payment after review.'
      : !approved
        ? 'Your one-time admission of Rs. 2,500 covers 30 days from registration.'
        : expiry
          ? (active ? 'Current coverage ends ' : 'Coverage ended ') + date + '.'
          : 'Choose a plan to continue training.'
  return (
    <>
      <h1 id="profile-title">
        {headline}
        <span>.</span>
      </h1>
      <p className="account-intro">{description}</p>
      {approved && membership?.phase === 'PLAN_PAYMENT_OVERDUE' && (
        <p className="agent-alert">Your selected plan payment is overdue.</p>
      )}
      <Link className="button button-primary" to="/member/payments">
        {pending || reviewing ? 'Check payment status' : approved ? 'Manage membership' : 'Pay admission'}{' '}
        <Icon name="arrow" />
      </Link>
    </>
  )
}

export default function MemberDashboard() {
  const { user } = useAuth()
  return (
    <section className="account-content" aria-label="My profile">
      <div className="member-overview">
        <MembershipSummary />
      </div>
      <div className="profile-panel">
        <h2 id="profile-heading">Personal details</h2>
        <dl className="profile-details">
          <div>
            <dt>Full name</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>Phone number</dt>
            <dd>+{user.phone}</dd>
          </div>
          <div>
            <dt>Registered on</dt>
            <dd>
              {new Date(user.staffMemberSince ?? user.createdAt).toLocaleDateString('en-LK', {
                timeZone: 'Asia/Colombo',
                dateStyle: 'medium',
              })}
            </dd>
          </div>
        </dl>
        <Link className="button button-outline button-small" to="/member/edit">Edit profile</Link>
      </div>
    </section>
  )
}
