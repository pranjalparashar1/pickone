/** Stroke/fill icons drawn on a 24px grid, so they sit at the exact centre of any button. */
type Name = 'minus' | 'plus' | 'play' | 'pause' | 'volume' | 'mute' | 'home' | 'chevron' | 'check'

export function Icon({ name, size = 20 }: { name: Name; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      {name === 'check' ? (
        <path d="M5.5 12.5l4.2 4.2 8.8-9.2" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : name === 'chevron' ? (
        <path d="M6.5 9.5 12 15l5.5-5.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : name === 'home' ? (
        <path d="M4 11.2 12 4.5l8 6.7M6.5 9.5V19a1 1 0 0 0 1 1h3.2v-5.2h2.6V20h3.2a1 1 0 0 0 1-1V9.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : name === 'play' ? (
        // Optically centred: the triangle's centroid sits on the grid centre.
        <path d="M8.5 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L10 4.64a1 1 0 0 0-1.5.86z" fill="currentColor" transform="translate(-1.6 0)" />
      ) : name === 'volume' || name === 'mute' ? (
        <>
          <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
          {name === 'volume' ? (
            <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
          ) : (
            <path d="M15.5 9.5l5 5M20.5 9.5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
          )}
        </>
      ) : name === 'pause' ? (
        <path d="M7 5h3.2v14H7zM13.8 5H17v14h-3.2z" fill="currentColor" />
      ) : (
        <path d={name === 'plus' ? 'M5 12h14M12 5v14' : 'M5 12h14'} stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      )}
    </svg>
  )
}
