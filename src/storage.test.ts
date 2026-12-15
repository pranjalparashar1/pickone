import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { catalog, dataVersionFor, songsFor } from './data'
import { reduce, roundSongs, songId } from './game'
import { loadGame, saveGame } from './storage'

// Tests run without a browser: a minimal localStorage.
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
})
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage
})

const KEY = 'save-one-hindi:game:v1'

describe('saved games', () => {
  it('still loads a game saved before the shared core, from the same key', () => {
    // A classic game saved by the previous version, mid-way through 2001 (song indexes into 2001's top 10).
    store.set(
      KEY,
      JSON.stringify({
        version: 1,
        dataVersion: dataVersionFor('classic'),
        players: ['A', 'B'],
        avatars: [0, 2],
        years: [2000, 2001, 2002],
        round: 1,
        phase: 'handoff',
        order: [3, 1, 4, 0, 2, 9, 8, 7, 6, 5],
        revealed: 10,
        picker: 1,
        currentPicks: [4],
        results: [{ year: 2000, picks: [0, 3], winners: [0] }],
      }),
    )
    const g = loadGame(dataVersionFor, catalog)!
    expect(g).toMatchObject({ version: 2, round: 1, phase: 'pick', picker: 1, currentPicks: [4] })
    expect(g.rounds.map((r) => r.year)).toEqual([2000, 2001, 2002])
    expect(g.rounds[1].order).toEqual([3, 1, 4, 0, 2, 9, 8, 7, 6, 5])
    expect(roundSongs(g, catalog).map(songId)).toEqual(songsFor(2001).map(songId))
    // The next save writes the new shape under the same key, and it loads back as is.
    saveGame(reduce(g, { type: 'lock', song: 0 }, catalog))
    const again = loadGame(dataVersionFor, catalog)!
    expect(again).toMatchObject({ version: 2, phase: 'answer' })
    expect(again.results).toHaveLength(2)
  })

  it('round-trips a current game', () => {
    const g = reduce(null, { type: 'start', mode: 'h2h', players: ['A'], startYear: 0, seed: 5, dataVersion: dataVersionFor('h2h') }, catalog)!
    saveGame(g)
    expect(loadGame(dataVersionFor, catalog)).toEqual(g)
  })

  it('drops a save from other data', () => {
    const g = reduce(null, { type: 'start', players: ['A'], startYear: 2000, seed: 5, dataVersion: 'old-data' }, catalog)!
    saveGame(g)
    expect(loadGame(dataVersionFor, catalog)).toBeNull()
  })
})
