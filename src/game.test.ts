import { describe, expect, it } from 'vitest'
import { endStats, planYears, reduce, scores, shuffled, winnersOf } from './game'
import type { GameState } from './types'

describe('winnersOf', () => {
  it('picks the top song', () => expect(winnersOf([5, 100, 50])).toEqual([1]))
  it('accepts songs within 1% of the top', () => expect(winnersOf([100, 99, 98.9])).toEqual([0, 1]))
})

describe('planYears', () => {
  const ys = [1980, 1981, 1982, 1983]
  it('plays on to the end by default', () => expect(planYears(ys, 1981, null)).toEqual([1981, 1982, 1983]))
  it('caps the count', () => expect(planYears(ys, 1980, 2)).toEqual([1980, 1981]))
})

it('shuffled is a permutation', () => {
  expect([...shuffled(10)].sort((a, b) => a - b)).toEqual([...Array(10).keys()])
})

describe('a full game', () => {
  it('runs reveal, pass-and-play picks, scoring and end', () => {
    const views = [10, 100, 50]
    let g = reduce(null, { type: 'start', players: ['A', 'B'], years: [1995, 1996], order: [2, 0, 1], dataVersion: 'x' })!
    expect(g.phase).toBe('reveal')
    for (let i = 0; i < 5; i++) g = reduce(g, { type: 'reveal' })!
    expect(g.revealed).toBe(3)
    g = reduce(g, { type: 'startPredictions' })!
    expect(g.phase).toBe('handoff')
    g = reduce(g, { type: 'showPicker' })!
    g = reduce(g, { type: 'lock', song: 1, views })!
    expect(g).toMatchObject({ phase: 'handoff', picker: 1 })
    g = reduce(g, { type: 'showPicker' })!
    g = reduce(g, { type: 'lock', song: 2, views })!
    expect(g.phase).toBe('answer')
    expect(scores(g)).toEqual([1, 0])
    g = reduce(g, { type: 'nextYear', order: [0, 1, 2] })!
    expect(g).toMatchObject({ phase: 'reveal', round: 1, revealed: 0 })
    g = reduce(g, { type: 'startPredictions' })!
    g = reduce(reduce(g, { type: 'showPicker' }), { type: 'lock', song: 0, views })!
    g = reduce(reduce(g, { type: 'showPicker' }), { type: 'lock', song: 0, views })!
    g = reduce(g, { type: 'nextYear', order: [] }) as GameState
    expect(g.phase).toBe('end')
    const st = endStats(g)
    expect(st.winners).toEqual(['A'])
    expect(st.hardest).toEqual({ year: 1996, correct: 0 })
    expect(st.range).toEqual([1995, 1996])
  })
})
