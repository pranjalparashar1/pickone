import { songId } from './catalog'
import type { Catalog, DealtRound, Mode } from './types'

/** A random number source in [0, 1), like Math.random. */
export type Rand = () => number

/** Seeded PRNG (mulberry32): the same 32-bit seed always gives the same sequence, in any JavaScript runtime. */
export function seededRandom(seed: number): Rand {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffled(n: number, rand: Rand = Math.random): number[] {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Head to head: the most views one song of a pair may have over the other, so the pick is never a giveaway. */
export const H2H_MAX_RATIO = 2
/** Rounds in a head to head game (fresh random pairs each game). */
export const H2H_ROUNDS = 8

/** Two different songs (indexes into `views`, the whole pool, any years) for a head to head round: never an
 *  exact tie, within H2H_MAX_RATIO of each other when the pool has such a pair, and not in `used` when avoidable. */
export function pickPair(views: number[], rand: Rand = Math.random, used: Set<number> = new Set()): number[] {
  const n = views.length
  if (n < 2) return n ? [0] : []
  const fresh = views.flatMap((_, i) => (used.has(i) ? [] : [i]))
  const pool = fresh.length >= 2 ? fresh : views.map((_, i) => i)
  const a = pool[Math.floor(rand() * pool.length)]
  const others = pool.filter((i) => i !== a && views[i] !== views[a])
  const fair = others.filter((i) => Math.max(views[i], views[a]) <= H2H_MAX_RATIO * Math.min(views[i], views[a]))
  const from = fair.length ? fair : others.length ? others : views.flatMap((_, i) => (i !== a ? [i] : []))
  return [a, from[Math.floor(rand() * from.length)]]
}

/** Years to play from a start year: every year from there to the last. */
export function planYears(available: number[], start: number): number[] {
  return available.filter((y) => y >= start)
}

export interface DealOptions {
  mode: Mode
  /** First year to play (classic and cult). Head to head ignores it: its pairs come from any years. */
  startYear: number
  /** 32-bit seed. The same seed, mode, start year and data always deal the same game. */
  seed: number
}

/** Deals every round of a game up front: each round's songs (by id) and its reveal order. Pure: all the
 *  randomness comes from the seed, so the browser and a server dealing the same seed get the same game. */
export function deal({ mode, startYear, seed }: DealOptions, catalog: Catalog): DealtRound[] {
  const rand = seededRandom(seed)
  if (mode === 'h2h') {
    const pool = catalog.h2hPool()
    if (pool.length < 2) return []
    const views = pool.map((s) => s.views)
    const used = new Set<number>()
    return Array.from({ length: H2H_ROUNDS }, () => {
      const pair = pickPair(views, rand, used)
      pair.forEach((i) => used.add(i))
      return { songs: pair.map((i) => songId(pool[i])), order: shuffled(pair.length, rand) }
    })
  }
  return planYears(catalog.years(mode), startYear).map((year) => {
    const songs = catalog.songs(year, mode).map(songId)
    return { year, songs, order: shuffled(songs.length, rand) }
  })
}

/** A fresh random 32-bit seed, for callers that start a game (the browser for pass-and-play, a server for rooms). */
export function randomSeed(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0]
  return Math.floor(Math.random() * 2 ** 32)
}
