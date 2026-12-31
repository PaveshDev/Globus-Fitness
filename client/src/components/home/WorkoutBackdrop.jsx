import { useEffect, useRef } from 'react'
import { workoutVideo } from '../../data/gym.js'

export default function WorkoutBackdrop({ children, dashboard = false }) {
  const video = useRef(null)

  useEffect(() => {
    const player = video.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let inView = dashboard
    let disposed = false
    function update() {
      document.removeEventListener('click', update)
      if (!inView || document.hidden || reduced.matches) {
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
    }, { rootMargin: '160px 0px' })
    observer.observe(player)
    if (dashboard) update()
    reduced.addEventListener('change', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      disposed = true
      observer.disconnect()
      reduced.removeEventListener('change', update)
      document.removeEventListener('click', update)
      document.removeEventListener('visibilitychange', update)
      player.pause()
    }
  }, [dashboard])

  return (
    <div className={dashboard ? 'workout-area dashboard' : 'workout-area'}>
      <div className="workout-stage" aria-hidden="true">
        <video ref={video} muted loop playsInline preload={dashboard ? "auto" : "none"}
          onPlaying={e => e.currentTarget.classList.add("playing")}
          onError={e => e.currentTarget.classList.remove("playing")}>
          <source src={workoutVideo.mp4} type="video/mp4" />
          <source src={workoutVideo.webm} type="video/webm" />
        </video>
      </div>
      {children}
    </div>
  )
}
