/** Stroke/fill icons drawn on a 24px grid, so they sit at the exact centre of any button. */
type Name = 'minus' | 'plus' | 'play' | 'pause'

export function Icon({ name, size = 20 }: { name: Name; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      {name === 'play' ? (
        // Optically centred: the triangle's centroid sits on the grid centre.
        <path d="M8.5 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L10 4.64a1 1 0 0 0-1.5.86z" fill="currentColor" transform="translate(-1.6 0)" />
      ) : name === 'pause' ? (
        <path d="M7 5h3.2v14H7zM13.8 5H17v14h-3.2z" fill="currentColor" />
      ) : (
        <path d={name === 'plus' ? 'M5 12h14M12 5v14' : 'M5 12h14'} stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      )}
    </svg>
  )
}
