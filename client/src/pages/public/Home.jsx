import GymSlideshow from '../../components/home/GymSlideshow.jsx'
import WorkoutBackdrop from '../../components/home/WorkoutBackdrop.jsx'
import EquipmentSection from '../../components/home/EquipmentSection.jsx'
import MembershipSection from '../../components/home/MembershipSection.jsx'
import JerseySection from '../../components/home/JerseySection.jsx'
import ContactSection from '../../components/home/ContactSection.jsx'
import Icon from '../../components/common/Icon.jsx'

export default function Home() {
  return (
    <>

      <section id="gym" className="hero" aria-labelledby="home-title">
        <div className="container hero-copy">
          <a href="#contact" className="club-location"><Icon name="mapPin" /> Akkaraipattu, Sri Lanka</a>
          <h1 id="home-title">Stronger <span>Every day.</span></h1>
          <p className="hero-description">Free weights, strength machines and cardio at Globus Fitness Club. Your first 30 days are included with admission.</p>
          <div className="hero-actions">
            <a href="#membership" className="button button-primary">View memberships<Icon name="arrow" /></a>
            <a href="#equipment" className="tour-link">Explore the gym <Icon name="arrow" /></a>
          </div>
        </div>
        <GymSlideshow />
      </section>
      <EquipmentSection />
      <WorkoutBackdrop>
        <MembershipSection />
        <JerseySection />
        <ContactSection />
      </WorkoutBackdrop>
    </>
  )
}

