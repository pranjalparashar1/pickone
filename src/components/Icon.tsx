/** Stroke/fill icons drawn on a 24px grid, so they sit at the exact centre of any button. */
type Name = 'minus' | 'plus' | 'play' | 'pause' | 'volume' | 'mute' | 'home' | 'chevron' | 'check' | 'star' | 'disc' | 'copy' | 'link' | 'share' | 'chat' | 'close'

export function Icon({ name, size = 20 }: { name: Name; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      {name === 'star' ? (
        // classic: the year's hits
        <path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.6l-5.1 2.7 1-5.7-4.1-4 5.7-.8z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      ) : name === 'disc' ? (
        // cult classic: a record off the shelf
        <>
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="2" fill="none" />
          <circle cx="12" cy="12" r="2.6" fill="currentColor" />
          <path d="M12 6.2a5.8 5.8 0 0 1 5.8 5.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity="0.6" />
        </>
      ) : name === 'copy' ? (
        <>
          <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" stroke="currentColor" strokeWidth="2" fill="none" />
          <path d="M15.5 5.6A1.8 1.8 0 0 0 13.8 4.5H6.3a1.8 1.8 0 0 0-1.8 1.8v7.5a1.8 1.8 0 0 0 1.1 1.7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        </>
      ) : name === 'link' ? (
        <path d="M10.5 13.5a4 4 0 0 0 5.66 0l2.34-2.34a4 4 0 0 0-5.66-5.66L11.5 6.84M13.5 10.5a4 4 0 0 0-5.66 0L5.5 12.84a4 4 0 1 0 5.66 5.66l1.34-1.34" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : name === 'chat' ? (
        <path d="M5 6.8A2.3 2.3 0 0 1 7.3 4.5h9.4A2.3 2.3 0 0 1 19 6.8v7.4a2.3 2.3 0 0 1-2.3 2.3H10l-4 3v-3a2.3 2.3 0 0 1-1-1.9V6.8z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="none" />
      ) : name === 'close' ? (
        <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      ) : name === 'share' ? (
        <path d="M12 14.5V4m0 0L8 8m4-4 4 4M6.5 11.5v6.8a1.7 1.7 0 0 0 1.7 1.7h7.6a1.7 1.7 0 0 0 1.7-1.7v-6.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : name === 'check' ? (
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
