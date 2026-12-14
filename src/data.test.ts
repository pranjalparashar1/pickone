import { describe, expect, it } from 'vitest'
import { modes, songsFor, yearsFor } from './data'
import { MODES } from './modes'

describe('cult classic data', () => {
  it('covers 1997-2014 with ten songs a year', () => {
    expect(modes).toEqual(['classic', 'cult'])
    const ys = yearsFor('cult')
    expect(ys[0]).toBe(1997)
    expect(ys[ys.length - 1]).toBe(2014)
    expect(ys).toHaveLength(18)
    for (const y of ys) expect(songsFor(y, 'cult')).toHaveLength(10)
  })

  it('never uses a song from the year\'s top 10', () => {
    for (const y of yearsFor('cult')) {
      const top = new Set(songsFor(y).map((s) => s.videoId))
      for (const s of songsFor(y, 'cult')) expect(top.has(s.videoId), `${y} ${s.title}`).toBe(false)
    }
  })

  it('has a playable clip for every song', () => {
    for (const y of yearsFor('cult')) for (const s of songsFor(y, 'cult')) expect(s.videoId && s.views > 0).toBeTruthy()
  })

  it('keeps the mode tooltips word for word', () => {
    expect(MODES.classic.tip).toBe('Guess the most popular song out of the top 10 in that year')
    expect(MODES.cult.tip).toBe(
      'Guess the most popular cult classic out of the top 10 in that year. None of the songs will be in the top 10 by popularity',
    )
  })
})
