import { useEffect, useState } from 'react'
import { gymImages, gymSlides, introVideo, photoUrl } from '../../data/gym.js'
import './clubIntro.css'

export default function ClubIntro({ onBrowse }) {
  const [slow, setSlow] = useState(false)
  const [play, setPlay] = useState(false)
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setPlay(!motion.matches && !navigator.connection?.saveData)
    const start = setTimeout(update, 600)
    const wait = setTimeout(() => setSlow(true), 8000)
    motion.addEventListener('change', update)
    return () => {
      clearTimeout(start)
      clearTimeout(wait)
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
        <h1>One more rep<span>.</span></h1>
        <div className="intro-pane">
          <div role="status">{slow ? 'Still connecting to the club…' : 'Opening Globus Fitness…'}</div>
          <div className="intro-track" aria-hidden="true" />
          {slow && <button type="button" onClick={onBrowse}>Browse while we connect</button>}
        </div>
      </div>
    </main>
  )
}
