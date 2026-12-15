import { describe, expect, it } from 'vitest'
import { modes, songsFor, viewsAsOf, yearsFor } from './data'
import { MODES } from './modes'

describe('cult classic data', () => {
  it('covers 1997-2014 with ten songs a year', () => {
    expect(modes).toEqual(['classic', 'cult', 'h2h'])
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

describe('classic data', () => {
  const ys = yearsFor('classic')
  const all = ys.flatMap((y) => songsFor(y))

  it('covers 1981-2025 with ten songs a year', () => {
    expect(ys[0]).toBe(1981)
    expect(ys[ys.length - 1]).toBe(2025)
    expect(ys).toHaveLength(45)
    for (const y of ys) expect(songsFor(y), `${y}`).toHaveLength(10)
  })

  it('has a playable clip and one snapshot date for every song', () => {
    for (const s of all) {
      expect(s.videoId && s.views > 0, `${s.year} ${s.title}`).toBeTruthy()
      expect(s.viewsAsOf).toBe(viewsAsOf)
      expect(Number.isInteger(s.clipStart) && s.clipStart >= 0, `${s.year} ${s.title}`).toBe(true)
    }
  })

  it('never uses the same upload twice', () => {
    const ids = all.map((s) => s.videoId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('has a clear #1 every year (no exact view ties within a year)', () => {
    for (const y of ys) {
      const views = songsFor(y).map((s) => s.views)
      expect(new Set(views).size, `${y}`).toBe(views.length)
    }
  })
})

describe('both datasets together', () => {
  const classic = yearsFor('classic').flatMap((y) => songsFor(y))
  const cult = yearsFor('cult').flatMap((y) => songsFor(y, 'cult'))

  it('never shares an upload between classic and cult, in any year', () => {
    const ids = new Set(classic.map((s) => s.videoId))
    for (const s of cult) expect(ids.has(s.videoId), `${s.year} ${s.title}`).toBe(false)
    expect(new Set(cult.map((s) => s.videoId)).size).toBe(cult.length)
  })

  it('never has two songs with the same views, so a head to head pair is never a tie', () => {
    const views = [...classic, ...cult].map((s) => s.views)
    expect(new Set(views).size).toBe(views.length)
  })

  it('has no Wikipedia or template markup in singer names', () => {
    for (const s of [...classic, ...cult]) {
      for (const n of s.singers) {
        expect(n, `${s.year} ${s.title}`).not.toMatch(/\[\[|\]\]|\{\{|\}\}|[{}|]/)
        expect(n, `${s.year} ${s.title}`).toBe(n.trim())
        expect(n, `${s.year} ${s.title}`).not.toMatch(/^\d{1,2}:\d{2}$/)
      }
    }
  })
})

// The review files feed data/songs.json and data/cult/songs.json, so markup there would come back on the next snapshot.
const reviews = import.meta.glob<{ title: string; singers?: string[] }[]>('../data/review/*.json', { eager: true, import: 'default' })
it('has no Wikipedia link markup in the review files', () => {
  expect(Object.keys(reviews).length).toBeGreaterThan(0)
  for (const [file, list] of Object.entries(reviews)) {
    for (const e of list) for (const n of e.singers ?? []) expect(n, `${file} ${e.title}`).not.toContain('[[')
  }
})
