import { songId } from './catalog'
import { seededRandom, shuffled } from './deal'
import type { Catalog, DealtRound, GameState, Mode, Phase } from './types'

/** Shape of games saved before the shared game core (version 1, stored under save-one-hindi:game:v1). */
export interface GameStateV1 {
  version: 1
  mode?: Mode
  dataVersion: string
  players: string[]
  avatars?: number[]
  /** Years planned, in play order. Head to head filled these with stand-in years, one per round. */
  years: number[]
  round: number
  phase: Phase
  /** Reveal order of the current round. */
  order: number[]
  revealed: number
  picker: number
  currentPicks: number[]
  results: { year: number; picks: number[]; winners: number[] }[]
  /** Head to head: each round's two songs as indexes into the pool, aligned with years. */
  pairs?: number[][]
}

/** Turns a version 1 save into the current shape, or null when it can't be read against this catalog.
 *  Song indexes keep their meaning: a year's songs are still listed most views first, and a head to head
 *  round's songs are still its pair in the same order. Rounds that haven't come up yet get a fresh reveal
 *  order from `seed` (version 1 drew each round's order only when the round began). */
export function migrateV1(old: GameStateV1, catalog: Catalog, seed: number): GameState | null {
  const mode = old.mode ?? 'classic'
  if (!Array.isArray(old.years) || !Array.isArray(old.order) || !Array.isArray(old.results)) return null
  const rand = seededRandom(seed)
  const orderFor = (i: number, n: number) => (i === old.round ? old.order : shuffled(n, rand))
  let rounds: DealtRound[]
  if (mode === 'h2h') {
    const pool = catalog.h2hPool()
    if (!old.pairs || old.pairs.length !== old.years.length) return null
    if (old.pairs.some((p) => p.some((j) => !pool[j]))) return null
    rounds = old.pairs.map((p, i) => ({ songs: p.map((j) => songId(pool[j])), order: orderFor(i, p.length) }))
  } else {
    rounds = old.years.map((year, i) => {
      const songs = catalog.songs(year, mode).map(songId)
      return { year, songs, order: orderFor(i, songs.length) }
    })
    if (rounds.some((r) => r.songs.length === 0)) return null
  }
  if (!rounds[old.round] || rounds[old.round].order.length !== old.order.length) return null
  return {
    version: 2,
    dataVersion: old.dataVersion,
    ...(mode !== 'classic' ? { mode } : {}),
    players: old.players,
    ...(old.avatars ? { avatars: old.avatars } : {}),
    rounds,
    round: old.round,
    phase: old.phase,
    revealed: old.revealed,
    picker: old.picker,
    currentPicks: old.currentPicks,
    // Results come in round order. Head to head's stand-in years are dropped.
    results: old.results.map((r, i) => ({ round: i, ...(mode !== 'h2h' ? { year: r.year } : {}), picks: r.picks, winners: r.winners })),
  }
}
