import type { Mode } from './types'

/** Each mode's tooltip, word for word as pranjal wrote them. */
export const MODES: Record<Mode, { name: string; tip: string }> = {
  classic: { name: 'Classic', tip: 'Guess the most popular song out of the top 10 in that year' },
  cult: {
    name: 'Cult classic',
    tip: 'Guess the most popular cult classic out of the top 10 in that year. None of the songs will be in the top 10 by popularity',
  },
  h2h: { name: 'Head to head', tip: 'Two songs from the same year. Guess which one has more views' },
}
