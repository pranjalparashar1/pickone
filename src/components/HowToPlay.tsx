import { useEffect } from 'react'

export const HOW_TO_PLAY_STEPS = [
  '10 songs from the year autoplay one by one, or tap Next to skip ahead.',
  'Pick the one you think was the most popular in that year.',
  'Tap any card to replay it, then lock in your pick.',
] as const

export function HowToPlayList({ compact = false }: { compact?: boolean }) {
  return (
    <ol className={'intro-steps' + (compact ? ' compact' : '')}>
      {HOW_TO_PLAY_STEPS.map((step, i) => (
        <li key={i}>
          <span className="intro-num" aria-hidden="true">
            {i + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  )
}

export function HowToPlayModal({
  onPlay,
  dismissible = false,
}: {
  onPlay: () => void
  dismissible?: boolean
}) {
  useEffect(() => {
    if (!dismissible) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onPlay()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [dismissible, onPlay])

  return (
    <div
      className="intro-veil"
      role="dialog"
      aria-modal="true"
      aria-label="How to play"
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) onPlay()
      }}
    >
      <div className="card-panel intro-card">
        <HowToPlayList />
        <button type="button" className="btn primary big" onClick={onPlay} autoFocus>
          Play
        </button>
      </div>
    </div>
  )
}
