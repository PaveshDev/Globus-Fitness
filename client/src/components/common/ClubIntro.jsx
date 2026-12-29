import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { gymImages, gymSlides, introVideo, photoUrl } from '../../data/gym.js'
import './clubIntro.css'

const messages = {
  missing: ['404 · Page not found', 'Lost your way?', 'This page doesn’t exist. Let’s get you back to training.'],
  offline: ['No internet connection', 'You’re offline.', 'Check your connection. We’ll reconnect when you’re back online.'],
  service: ['Service unavailable', 'Every champion needs a break.', 'We’re having trouble connecting to the gym. Try again in a moment.'],
  welcome: ['Registration complete', 'Welcome to the family', 'Your fitness journey starts today. Show up. Get stronger.'],
}

export default function ClubIntro({ mode, name, onRetry, onHome, busy }) {
  const [play, setPlay] = useState(false)
  const heading = useRef(null)
  const navigate = useNavigate()
  const welcome = mode === 'welcome'
  const [label, title, description] = messages[mode]

  useEffect(() => {
    const previous = document.title
    document.title = label + ' | Globus Fitness'
    heading.current.focus()
    return () => { document.title = previous }
  }, [label])

  useEffect(() => {
    if (!welcome) return
    const timer = setTimeout(() => navigate('/member', { replace: true }), 3000)
    return () => clearTimeout(timer)
  }, [navigate, welcome])

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setPlay(!motion.matches && !navigator.connection?.saveData)
    const start = requestAnimationFrame(update)
    motion.addEventListener('change', update)
    return () => {
      cancelAnimationFrame(start)
      motion.removeEventListener('change', update)
    }
  }, [])

  return (
    <main className="club-intro">
      <img className="intro-film" src={photoUrl(gymSlides[0].src, 1280)} fetchPriority="high" alt="" />
      {play && <video className="intro-film" muted autoPlay loop playsInline aria-hidden="true"
        src={introVideo} onError={() => setPlay(false)} onPlaying={event => event.currentTarget.classList.add('playing')} />}
      <div className="intro-sign">
        <img src={photoUrl(gymImages.logo, 112)} width="56" height="56" alt="" />
        <div>Globus Fitness Club<small>Akkaraipattu, Sri Lanka</small></div>
      </div>
      <div className="intro-copy">
        <p className="intro-label">{label}</p>
        <h1 ref={heading} tabIndex={-1}>{title}{welcome && <>, <span>{name.trim().split(/\s+/)[0]}!</span></>}</h1>
        <div className="intro-pane">
          <p role="status">{busy ? 'Checking your connection…' : description}</p>
          <div className="intro-actions">
            {onRetry && <button type="button" disabled={busy} onClick={onRetry}>Try again</button>}
            {welcome
              ? <Link to="/member" replace>Open my dashboard →</Link>
              : <Link to="/" onClick={onHome}>Back to home</Link>}
          </div>
          {welcome && <div className="intro-track" aria-hidden="true" />}
        </div>
      </div>
    </main>
  )
}
