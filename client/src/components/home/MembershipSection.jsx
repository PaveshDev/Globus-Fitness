import { Link } from 'react-router'
import { admissionFee, formatPrice, membershipPlans } from '../../data/gym.js'
import Icon from '../common/Icon.jsx'

export default function MembershipSection() {
  return (
    <section id="membership" className="section membership-section" aria-labelledby="membership-title">
      <div className="container">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Membership</p>
            <h2 id="membership-title">Join Globus Fitness</h2>
          </div>
        </div>
        <div className="club-admission">
          <div>
            <h3>One-time admission <span>{formatPrice(admissionFee)}</span></h3>
            <p>Your first 30 days start at registration. Pay and submit your receipt within 48 hours. Gym equipment and lockers are included. You only pay admission once, even if you take a break.</p>
          </div>
          <Link to="/register" className="button button-primary">Register &amp; pay admission<Icon name="arrow" /></Link>
        </div>
        <h3 className="renewal-title">Renew after your first 30 days</h3>
        <div className="plans-grid">
          {membershipPlans.map((plan) => (
            <article className="plan-card" key={plan.id}>
              <h4>{plan.period}</h4>
              <p className="plan-price">{formatPrice(plan.price)}</p>
              <p>Avg. {formatPrice(Math.round(plan.price / parseInt(plan.period, 10)))} / month</p>
              <Link to="/register" className="button button-outline" aria-label={`Register for ${plan.period}`}>Register<Icon name="arrow" /></Link>
            </article>
          ))}
        </div>
        <p className="membership-note">
          Have a question about admission, dates, or payment options? <a href="#contact">Get in touch with our gym staff directly.</a>
        </p>
      </div>
    </section>
  )
}
