import type { GameState, Mode, RoundResult } from './types'

/** Only songs with exactly the top view count win: a clear #1 is never a tie (pranjal, v2.0.5; was 1%). */
export const TIE_TOLERANCE = 0

/** Indexes of songs accepted as the answer. `views` is in any order. */
export function winnersOf(views: number[]): number[] {
  if (views.length === 0) return []
  const top = Math.max(...views)
  return views.flatMap((v, i) => (v >= top * (1 - TIE_TOLERANCE) ? [i] : []))
}

/** 1 point for picking an accepted answer (Q6: no partial credit in v1). */
export function roundPoints(result: RoundResult, player: number): number {
  return result.winners.includes(result.picks[player]) ? 1 : 0
}

export function scores(state: Pick<GameState, 'players' | 'results'>): number[] {
  return state.players.map((_, p) => state.results.reduce((sum, r) => sum + roundPoints(r, p), 0))
}

export function shuffled(n: number, rand: () => number = Math.random): number[] {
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
export function pickPair(views: number[], rand: () => number = Math.random, used: Set<number> = new Set()): number[] {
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

export type Action =
  | { type: 'start'; mode?: Mode; players: string[]; avatars?: number[]; years: number[]; order: number[]; dataVersion: string; pairs?: number[][] }
  | { type: 'reveal' }
  | { type: 'startPredictions' }
  | { type: 'lock'; song: number; views: number[] }
  | { type: 'nextYear'; order: number[] }
  | { type: 'end' }

export function reduce(state: GameState | null, action: Action): GameState | null {
  if (action.type === 'start') {
    return {
      version: 1,
      dataVersion: action.dataVersion,
      ...(action.mode && action.mode !== 'classic' ? { mode: action.mode } : {}),
      players: action.players,
      ...(action.avatars ? { avatars: action.avatars } : {}),
      ...(action.pairs ? { pairs: action.pairs } : {}),
      years: action.years,
      round: 0,
      phase: 'reveal',
      order: action.order,
      revealed: 0,
      picker: 0,
      currentPicks: [],
      results: [],
    }
  }
  if (!state) return state
  switch (action.type) {
    case 'reveal':
      if (state.phase !== 'reveal' || state.revealed >= state.order.length) return state
      return { ...state, revealed: state.revealed + 1 }
    case 'startPredictions':
      if (state.phase !== 'reveal') return state
      // Straight to the first player's pick: the board says whose turn it is.
      return { ...state, revealed: state.order.length, phase: 'pick', picker: 0, currentPicks: [] }
    case 'lock': {
      if (state.phase !== 'pick') return state
      const currentPicks = [...state.currentPicks, action.song]
      if (currentPicks.length < state.players.length) {
        return { ...state, currentPicks, picker: state.picker + 1 }
      }
      const result: RoundResult = {
        year: state.years[state.round],
        picks: currentPicks,
        winners: winnersOf(action.views),
      }
      return { ...state, currentPicks, phase: 'answer', results: [...state.results, result] }
    }
    case 'nextYear':
      if (state.phase !== 'answer') return state
      if (state.round + 1 >= state.years.length) return { ...state, phase: 'end' }
      return {
        ...state,
        round: state.round + 1,
        phase: 'reveal',
        order: action.order,
        revealed: 0,
        picker: 0,
        currentPicks: [],
      }
    case 'end':
      return { ...state, phase: 'end' }
  }
}

export interface PlayerStats {
  name: string
  score: number
  correct: number
}

export function endStats(state: GameState) {
  const sc = scores(state)
  const players: PlayerStats[] = state.players.map((name, p) => ({
    name,
    score: sc[p],
    correct: state.results.filter((r) => roundPoints(r, p) > 0).length,
  }))
  const best = Math.max(0, ...sc)
  const winners = players.filter((p) => p.score === best && best > 0).map((p) => p.name)
  const playedYears = state.results.map((r) => r.year)
  let hardest: { year: number; correct: number } | null = null
  for (const r of state.results) {
    const correct = state.players.filter((_, p) => roundPoints(r, p) > 0).length
    if (!hardest || correct < hardest.correct) hardest = { year: r.year, correct }
  }
  return {
    players: [...players].sort((a, b) => b.score - a.score),
    winners,
    range: playedYears.length ? [Math.min(...playedYears), Math.max(...playedYears)] as const : null,
    hardest,
  }
}
