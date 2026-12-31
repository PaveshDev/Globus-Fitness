import { useEffect, useRef, useState } from 'react'
import { gymSlides, photoUrl } from '../../data/gym.js'
import { openingDays, closedDay, hours } from '../../data/clubInfo.js'
import GymImage from '../common/GymImage.jsx'
import Icon from '../common/Icon.jsx'

const count = gymSlides.length
const slideIntervalMs = 3000
const number = (value) => String(value).padStart(2, '0')

export default function GymSlideshow() {
  const [active, setActive] = useState(0)
  const [visible, setVisible] = useState(!document.hidden)
  const touch = useRef(null)

  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => setActive((active + 1) % count), slideIntervalMs)
    return () => window.clearTimeout(timer)
  }, [active, visible])

  function select(index) {
    setActive((index + count) % count)
  }

  return (
    <section className="gym-slideshow" aria-label="Globus Fitness gallery" aria-roledescription="carousel"
      style={{ '--slide-time': slideIntervalMs + 'ms' }} data-paused={!visible}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        select(active + (event.key === 'ArrowLeft' ? -1 : 1))
      }}
      onTouchStart={event => { touch.current = event.touches.length === 1 ? event.touches[0] : null }}
      onTouchEnd={event => {
        if (!touch.current) return
        const dx = event.changedTouches[0].clientX - touch.current.clientX
        const dy = event.changedTouches[0].clientY - touch.current.clientY
        touch.current = null
        if (Math.abs(dx) > Math.max(45, Math.abs(dy))) select(active + (dx < 0 ? 1 : -1))
      }}
    >
      <div className="slide-images">
        {gymSlides.map((slide, index) => (
          <div key={slide.src} className="slide" aria-hidden={index !== active}>
            {[active, (active + 1) % count, (active + count - 1) % count].includes(index) &&
              <GymImage src={photoUrl(slide.src, 1440)} alt={slide.alt}
              srcSet={`${photoUrl(slide.src, 800)} 800w, ${photoUrl(slide.src, 1440)} 1440w`}
              sizes="(max-width: 760px) 800px, 100vw"
              fetchPriority={index === active ? 'high' : 'low'} decoding="async" />}
          </div>
        ))}
      </div>
      <div className="container gallery-bar">
        <a href="#contact" className="hours-link">
          <Icon name="time" /><span>{openingDays} · {closedDay}<strong>{hours}</strong></span>
        </a>
        <span className="gallery-caption" aria-live="off">
          <span key={active}>{gymSlides[active].label}</span>
          {number(active + 1)} / {number(count)}
        </span>
        <div className="gallery-position">
          {gymSlides.map((slide, index) => (
            <button key={slide.src} aria-label={`Show photo ${index + 1}: ${slide.label}`}
              aria-pressed={index === active} onClick={() => select(index)}>
              <img src={photoUrl(slide.src, 160)} alt="" fetchPriority="low" />
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
