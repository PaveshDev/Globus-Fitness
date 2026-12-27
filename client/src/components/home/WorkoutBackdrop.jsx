import { useEffect, useRef } from 'react'
import { workoutVideo } from '../../data/gym.js'

export default function WorkoutBackdrop({ children }) {
  const video = useRef(null)

  useEffect(() => {
    const player = video.current
    let inView = false
    let disposed = false
    function update() {
      document.removeEventListener('click', update)
      if (!inView || document.hidden) {
        player.pause()
        return
      }
      player.muted = true
      player.play().catch(error => {
        // Some browsers require a user gesture even for muted playback.
        if (!disposed && inView && error.name === 'NotAllowedError') {
          document.addEventListener('click', update, { once: true })
        }
      })
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      update()
    })
    observer.observe(player)
    document.addEventListener('visibilitychange', update)
    return () => {
      disposed = true
      observer.disconnect()
      document.removeEventListener('click', update)
      document.removeEventListener('visibilitychange', update)
      player.pause()
    }
  }, [])

  return (
    <div className="workout-area">
      <div className="workout-stage" aria-hidden="true">
        <video ref={video} muted loop playsInline preload="metadata">
          <source src={workoutVideo.mp4} type="video/mp4" />
          <source src={workoutVideo.webm} type="video/webm" />
        </video>
      </div>
      {children}
    </div>
  )
}
