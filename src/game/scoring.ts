import type { Catalog, GameState, RoundResult, SongId } from './types'

/** Only songs with exactly the top view count win: a clear #1 is never a tie (pranjal, v2.0.5; was 1%). */
export const TIE_TOLERANCE = 0

/** Indexes of songs accepted as the answer. `views` is in any order. */
export function winnersOf(views: number[]): number[] {
  if (views.length === 0) return []
  const top = Math.max(...views)
  return views.flatMap((v, i) => (v >= top * (1 - TIE_TOLERANCE) ? [i] : []))
}

/** Winning song indexes of a round, from the catalog's views for each song id. Views never come from a
 *  caller: a client can't change who wins by sending its own numbers. An id the catalog lacks counts as 0. */
export function roundWinners(songs: SongId[], catalog: Catalog): number[] {
  return winnersOf(songs.map((id) => catalog.byId(id)?.views ?? 0))
}

/** 1 point for picking an accepted answer (Q6: no partial credit in v1). A missing pick (-1) scores 0. */
export function roundPoints(result: RoundResult, player: number): number {
  return result.winners.includes(result.picks[player]) ? 1 : 0
}

export function scores(state: Pick<GameState, 'players' | 'results'>): number[] {
  return state.players.map((_, p) => state.results.reduce((sum, r) => sum + roundPoints(r, p), 0))
}

export interface PlayerStats {
  name: string
  score: number
  correct: number
}

export function endStats(state: Pick<GameState, 'players' | 'results'>) {
  const sc = scores(state)
  const players: PlayerStats[] = state.players.map((name, p) => ({
    name,
    score: sc[p],
    correct: state.results.filter((r) => roundPoints(r, p) > 0).length,
  }))
  const best = Math.max(0, ...sc)
  const winners = players.filter((p) => p.score === best && best > 0).map((p) => p.name)
  // Head to head rounds have no year, so they never stretch the range.
  const playedYears = state.results.flatMap((r) => (r.year != null ? [r.year] : []))
  let hardest: { round: number; year?: number; correct: number } | null = null
  for (const r of state.results) {
    const correct = state.players.filter((_, p) => roundPoints(r, p) > 0).length
    if (!hardest || correct < hardest.correct) hardest = { round: r.round, ...(r.year != null ? { year: r.year } : {}), correct }
  }
  return {
    players: [...players].sort((a, b) => b.score - a.score),
    winners,
    range: playedYears.length ? ([Math.min(...playedYears), Math.max(...playedYears)] as const) : null,
    hardest,
  }
}
