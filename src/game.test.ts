import { describe, expect, it } from 'vitest'
import { endStats, planYears, reduce, scores, shuffled, winnersOf } from './game'
import type { GameState } from './types'

describe('winnersOf', () => {
  it('picks the top song', () => expect(winnersOf([5, 100, 50])).toEqual([1]))
  it('has one winner when there is a clear #1, however close', () => expect(winnersOf([256_847_155, 255_919_587, 9])).toEqual([0]))
  it('shares a win only on an exact tie', () => expect(winnersOf([100, 100, 98])).toEqual([0, 1]))
})

describe('planYears', () => {
  const ys = [1980, 1981, 1982, 1983]
  it('plays on to the last year', () => expect(planYears(ys, 1981)).toEqual([1981, 1982, 1983]))
})

it('shuffled is a permutation', () => {
  expect([...shuffled(10)].sort((a, b) => a - b)).toEqual([...Array(10).keys()])
})

describe('a full game', () => {
  it('runs reveal, turn-by-turn picks, scoring and end', () => {
    const views = [10, 100, 50]
    let g = reduce(null, { type: 'start', players: ['A', 'B'], avatars: [2, 0], years: [1995, 1996], order: [2, 0, 1], dataVersion: 'x' })!
    expect(g.phase).toBe('reveal')
    expect(g.avatars).toEqual([2, 0])
    for (let i = 0; i < 5; i++) g = reduce(g, { type: 'reveal' })!
    expect(g.revealed).toBe(3)
    g = reduce(g, { type: 'startPredictions' })!
    expect(g).toMatchObject({ phase: 'pick', picker: 0 })
    g = reduce(g, { type: 'lock', song: 1, views })!
    expect(g).toMatchObject({ phase: 'pick', picker: 1 })
    g = reduce(g, { type: 'lock', song: 2, views })!
    expect(g.phase).toBe('answer')
    expect(scores(g)).toEqual([1, 0])
    g = reduce(g, { type: 'nextYear', order: [0, 1, 2] })!
    expect(g).toMatchObject({ phase: 'reveal', round: 1, revealed: 0 })
    g = reduce(g, { type: 'startPredictions' })!
    g = reduce(g, { type: 'lock', song: 0, views })!
    g = reduce(g, { type: 'lock', song: 0, views })!
    g = reduce(g, { type: 'nextYear', order: [] }) as GameState
    expect(g.phase).toBe('end')
    const st = endStats(g)
    expect(st.winners).toEqual(['A'])
    expect(st.hardest).toEqual({ year: 1996, correct: 0 })
    expect(st.range).toEqual([1995, 1996])
  })
})

import { shareLabels } from './components/Board'
it('share labels never show two different counts as the same number', () => {
  const t = 256_847_155 + 255_919_587 + 1_000_000_000
  const [a, b] = shareLabels([256_847_155 / t, 255_919_587 / t, 1e9 / t])
  expect(a).not.toBe(b)
  expect(shareLabels([0.34, 0.042, 0.008])).toEqual(['34%', '4.2%', '0.8%'])
})

import { H2H_MAX_RATIO, H2H_ROUNDS, pickPair } from './game'
import { songsFor } from './data'

/** Small seeded PRNG so the pair tests are repeatable. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const fair = (x: number, y: number) => x !== y && Math.max(x, y) <= H2H_MAX_RATIO * Math.min(x, y)
/** True when song a has at least one partner in the pool that meets the 2x rule. */
const hasFairPartner = (views: number[], a: number) => views.some((v, i) => i !== a && fair(views[a], v))

describe('head to head pairs', () => {
  it('keeps a pair within 2x whenever the first song has a partner within 2x', () => {
    // 10 has no partner within 2x; every other song does.
    const views = [1000, 900, 600, 300, 10]
    for (let k = 0; k < 500; k++) {
      const [a, b] = pickPair(views, seeded(k))
      expect(a).not.toBe(b)
      if (hasFairPartner(views, a)) expect(fair(views[a], views[b]), `${views[a]} vs ${views[b]}`).toBe(true)
    }
  })

  it('allows exactly 2x and nothing more', () => {
    const views = [100, 200, 201]
    for (let k = 0; k < 200; k++) {
      const [a, b] = pickPair(views, seeded(k))
      // 100 and 201 are more than 2x apart, so they are never paired: 100 only ever meets 200.
      expect([views[a], views[b]].sort((x, y) => x - y)).not.toEqual([100, 201])
    }
  })

  it('never pairs two songs with the same views', () => {
    const views = [500, 500, 700]
    for (let k = 0; k < 200; k++) {
      const [a, b] = pickPair(views, seeded(k))
      expect(views[a]).not.toBe(views[b])
    }
  })

  it('avoids songs already used while at least two fresh songs are left', () => {
    const views = [1000, 900, 800, 700, 600, 500]
    const used = new Set([0, 1, 2])
    for (let k = 0; k < 200; k++) {
      for (const i of pickPair(views, seeded(k), used)) expect(used.has(i)).toBe(false)
    }
  })

  it('deals real games with every pair within 2x and no song twice in a game', () => {
    const views = songsFor(0, 'h2h').map((s) => s.views)
    // Every song in the pool has a partner within 2x, so no pair ever needs the fallback.
    for (let i = 0; i < views.length; i++) expect(hasFairPartner(views, i), `song ${i} (${views[i]} views)`).toBe(true)
    for (let game = 0; game < 300; game++) {
      const rand = seeded(game)
      const used = new Set<number>()
      for (let r = 0; r < H2H_ROUNDS; r++) {
        const [a, b] = pickPair(views, rand, used)
        expect(fair(views[a], views[b]), `${views[a]} vs ${views[b]}`).toBe(true)
        expect(used.has(a) || used.has(b)).toBe(false)
        used.add(a).add(b)
      }
    }
  })
})
