// The full-screen loading screen: start-up, "Signing you in…" and "Signing you out…".
// Put this file AND LoadingScreen.css in src/components/.
//
// <LoadingScreen message="Signing you in…" delay leaving={false} />
//   message  the line under the progress bar
//   delay    fade in after a short moment, so a very fast action doesn't just flash the screen
//   leaving  fade out (App keeps it mounted for a moment while this is true)

import './LoadingScreen.css'

export default function LoadingScreen({ message = 'Loading…', delay = false, leaving = false }) {
  return (
    <div className={`ls ${delay ? 'ls--delay' : ''} ${leaving ? 'is-leaving' : ''}`} role="status" aria-live="polite">
      <div className="ls-card">
        <span className="ls-mark" aria-hidden="true">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 10 12 5 2 10l10 5 10-5Z" />
            <path d="M6 12v5c0 1.2 2.7 3 6 3s6-1.8 6-3v-5" />
            <path d="M22 10v6" />
          </svg>
        </span>
        <div className="ls-name">OJTracker</div>
        <div className="ls-bar" aria-hidden="true"><span /></div>
        <div className="ls-message">{message}</div>
      </div>
    </div>
  )
}
