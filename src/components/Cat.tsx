/**
 * Four cat avatars, one per colour of Wada combination #299 (A Dictionary of
 * Color Combinations): Vinaceous Cinnamon #eea78c, Oil Green #819238,
 * Indian Lake #c53c69, Antwarp Blue #007190. Faces are drawn in the theme's
 * Black #111314 so they read on any of the four.
 */
export const CATS = [
  { name: 'Peach', color: '#eea78c' }, // Vinaceous Cinnamon
  { name: 'Moss', color: '#819238' }, // Oil Green
  { name: 'Berry', color: '#c53c69' }, // Indian Lake
  { name: 'Blue', color: '#007190' }, // Antwarp Blue
] as const

export const catColor = (i: number) => CATS[((i % CATS.length) + CATS.length) % CATS.length].color

const INK = '#111314'

export function Cat({ cat, size = 40 }: { cat: number; size?: number }) {
  const k = ((cat % CATS.length) + CATS.length) % CATS.length
  const c = CATS[k].color
  return (
    <svg className="cat" width={size} height={size} viewBox="0 0 48 48" aria-hidden focusable="false">
      {/* ears: pointy, round-tipped, folded, one up one down */}
      {k === 0 && <path d="M8 22 L10 4 L22 13 Z M40 22 L38 4 L26 13 Z" fill={c} stroke={c} strokeWidth="3" strokeLinejoin="round" />}
      {k === 1 && <path d="M7 24 Q6 6 12 5 Q16 5 22 13 Z M41 24 Q42 6 36 5 Q32 5 26 13 Z" fill={c} />}
      {k === 2 && <path d="M7 22 L9 9 L21 12 Z M41 22 L39 9 L27 12 Z" fill={c} stroke={c} strokeWidth="4" strokeLinejoin="round" />}
      {k === 3 && <path d="M8 22 L11 3 L22 13 Z M40 22 L45 11 L27 13 Z" fill={c} stroke={c} strokeWidth="3" strokeLinejoin="round" />}
      {/* inner ears */}
      {k !== 2 && <path d={k === 3 ? 'M12 17 L13 9 L18 13 Z M36 17 L41 13 L31 14 Z' : 'M12 17 L13 9 L18 13 Z M36 17 L35 9 L30 13 Z'} fill={INK} opacity="0.22" />}
      <ellipse cx="24" cy="28" rx="19" ry="16" fill={c} />
      {/* tabby stripes on Moss, a patch on Blue */}
      {k === 1 && <path d="M20 13.5 L21 18 M24 12.5 V18 M28 13.5 L27 18" stroke={INK} strokeWidth="1.8" strokeLinecap="round" opacity="0.35" />}
      {k === 3 && <ellipse cx="32.5" cy="25" rx="7" ry="6.5" fill="#fff" opacity="0.22" />}
      {/* eyes */}
      {k === 0 && (
        <>
          <circle cx="17" cy="26" r="3" fill={INK} />
          <circle cx="31" cy="26" r="3" fill={INK} />
          <circle cx="18" cy="25" r="1" fill="#fff" />
          <circle cx="32" cy="25" r="1" fill="#fff" />
        </>
      )}
      {k === 1 && <path d="M13.5 27 Q17 23 20.5 27 M27.5 27 Q31 23 34.5 27" stroke={INK} strokeWidth="2.2" strokeLinecap="round" fill="none" />}
      {k === 2 && (
        <>
          <ellipse cx="17" cy="26.5" rx="3.6" ry="4.2" fill={INK} />
          <ellipse cx="31" cy="26.5" rx="3.6" ry="4.2" fill={INK} />
          <circle cx="18.3" cy="25" r="1.4" fill="#fff" />
          <circle cx="32.3" cy="25" r="1.4" fill="#fff" />
        </>
      )}
      {k === 3 && (
        <>
          <circle cx="17" cy="26" r="3" fill={INK} />
          <circle cx="18" cy="25" r="1" fill="#fff" />
          <path d="M28 26.5 Q31 23.5 34 26.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" fill="none" />
        </>
      )}
      {/* blush */}
      <ellipse cx="12.5" cy="32" rx="3" ry="1.8" fill="#fff" opacity="0.28" />
      <ellipse cx="35.5" cy="32" rx="3" ry="1.8" fill="#fff" opacity="0.28" />
      {/* nose and mouth */}
      <path d="M22.4 31 h3.2 l-1.6 1.8 z" fill={INK} stroke={INK} strokeWidth="0.8" strokeLinejoin="round" />
      <path
        d={k === 2 ? 'M24 33 v1.2 M21.5 34.5 Q24 37.5 26.5 34.5' : 'M24 32.8 Q24 35.2 21.4 35.2 M24 32.8 Q24 35.2 26.6 35.2'}
        stroke={INK}
        strokeWidth="1.4"
        strokeLinecap="round"
        fill={k === 2 ? INK : 'none'}
      />
      {/* whiskers */}
      <path d="M4 29.5 L11 30.5 M4.5 34 L11 32.5 M44 29.5 L37 30.5 M43.5 34 L37 32.5" stroke={INK} strokeWidth="1.1" strokeLinecap="round" opacity="0.55" />
    </svg>
  )
}
