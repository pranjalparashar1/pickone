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

import { pickPair } from './game'
describe('head to head pairs', () => {
  it('picks two different songs, never tied, within 2x when possible', () => {
    const views = [1000, 900, 600, 300, 10]
    for (let k = 0; k < 200; k++) {
      const [a, b] = pickPair(views)
      expect(a).not.toBe(b)
      expect(Math.max(views[a], views[b]) <= 2 * Math.min(views[a], views[b]) || [3, 4].includes(a) || [3, 4].includes(b)).toBe(true)
    }
  })
})
