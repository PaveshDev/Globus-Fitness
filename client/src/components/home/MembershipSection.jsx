import { whatsAppUrl } from '../../utils/whatsapp.js'
import { Link } from 'react-router'
import useFees from '../../hooks/useFees.js'
import { formatPrice } from '../../data/gym.js'
import Icon from '../common/Icon.jsx'
import { openingDays, closedDay, hours } from '../../data/clubInfo.js'

export default function MembershipSection() {
  const { fees, error, refresh } = useFees()
  const price = id => fees ? formatPrice(fees[id]) : error ? '—' : 'Loading…'
  return (
    <section id="membership" className="section membership-section" aria-labelledby="membership-title">
      <div className="container">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Membership</p>
            <h2 id="membership-title">Join Globus Fitness</h2>
          </div>
        </div>
        {error && <p role="alert">{error} <button className="button button-outline button-small" onClick={refresh}>Retry</button></p>}
        <div className="plans-grid">
          <article className="plan-card monthly-plan">
            <h3>Monthly membership</h3>
            <p className="plan-price">{price('monthly')} <span>/ 30 days</span></p>
            <p>Your one-time Rs. 2,500 admission fee covers your first 30 days from registration. Pay within 48 hours, then renew every 30 days.</p>
            <Link to="/register" className="button button-primary" aria-label="Register for monthly membership">
              Register<Icon name="arrow" />
            </Link>
          </article>
          <article className="plan-card">
            <h3>Day pass</h3>
            <p className="plan-price">{price('day-pass')} <span>/ day</span></p>
            <p>Walk in and pay the staff member in charge at the gym. No registration, admission fee or monthly commitment.</p>
            <p className="walk-in-hours"><Icon name="time" /><span>{openingDays}<br />{hours}<br />{closedDay}</span></p>
          </article>
        </div>
        <p className="membership-note">
          Have a question about admission, dates, or payment options? <a href={whatsAppUrl} target="_blank" rel="noopener noreferrer">Get in touch with our gym staff directly.</a>
        </p>
      </div>
    </section>
  )
}
