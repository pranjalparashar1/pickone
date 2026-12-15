import { deal } from './deal'
import { roundWinners } from './scoring'
import type { Catalog, DealtRound, GameState, Mode, RoundResult, Song } from './types'

export type Action =
  /** Deals the whole game from `seed` (see deal.ts) and opens the first round's reveal. `playerIds` makes it an
   *  online game: picks then come in with pickOnline, in any order, instead of turn by turn with lock. */
  | { type: 'start'; mode?: Mode; players: string[]; avatars?: number[]; playerIds?: string[]; startYear: number; seed: number; dataVersion: string }
  | { type: 'reveal' }
  | { type: 'startPredictions' }
  /** Pass-and-play: the player whose turn it is locks in a song (index into the round's songs). */
  | { type: 'lock'; song: number }
  /** Online: a player locks in a song by id, whenever they like. Once per player per round. */
  | { type: 'pickOnline'; playerId: string; songId: string }
  /** Online: the server ends the pick early (deadline passed, or everyone still connected has picked).
   *  Players who haven't picked score nothing for the round (-1). */
  | { type: 'closeRound' }
  | { type: 'nextRound' }
  | { type: 'end' }

export function currentRound(state: GameState): DealtRound {
  return state.rounds[state.round]
}

/** The songs of a round (the current one by default), in the order song indexes count them. */
export function roundSongs(state: GameState, catalog: Catalog, round = state.round): Song[] {
  return (state.rounds[round]?.songs ?? []).map((id) => {
    const s = catalog.byId(id)
    if (!s) throw new Error(`Unknown song ${id}`)
    return s
  })
}

/** Ends the current round: scores it from the catalog and moves to the answer. */
function finishRound(state: GameState, picks: number[], catalog: Catalog): GameState {
  const r = currentRound(state)
  const result: RoundResult = {
    round: state.round,
    ...(r.year != null ? { year: r.year } : {}),
    picks,
    winners: roundWinners(r.songs, catalog),
  }
  return { ...state, phase: 'answer', results: [...state.results, result] }
}

export function reduce(state: GameState | null, action: Action, catalog: Catalog): GameState | null {
  if (action.type === 'start') {
    const ids = action.playerIds
    if (ids && (ids.length !== action.players.length || new Set(ids).size !== ids.length)) return state
    const mode = action.mode ?? 'classic'
    const rounds = deal({ mode, startYear: action.startYear, seed: action.seed }, catalog)
    return {
      version: 2,
      dataVersion: action.dataVersion,
      ...(mode !== 'classic' ? { mode } : {}),
      seed: action.seed,
      players: action.players,
      ...(ids ? { playerIds: ids, picksById: {} } : {}),
      ...(action.avatars ? { avatars: action.avatars } : {}),
      rounds,
      round: 0,
      phase: rounds.length ? 'reveal' : 'end',
      revealed: 0,
      picker: 0,
      currentPicks: [],
      results: [],
    }
  }
  if (!state) return state
  switch (action.type) {
    case 'reveal':
      if (state.phase !== 'reveal' || state.revealed >= currentRound(state).order.length) return state
      return { ...state, revealed: state.revealed + 1 }
    case 'startPredictions':
      if (state.phase !== 'reveal') return state
      // Straight to the first player's pick: the board says whose turn it is.
      return { ...state, revealed: currentRound(state).order.length, phase: 'pick', picker: 0, currentPicks: [] }
    case 'lock': {
      // Turn by turn is pass-and-play only: an online game takes pickOnline.
      if (state.phase !== 'pick' || state.playerIds) return state
      const n = currentRound(state).songs.length
      if (!Number.isInteger(action.song) || action.song < 0 || action.song >= n) return state
      const currentPicks = [...state.currentPicks, action.song]
      if (currentPicks.length < state.players.length) {
        return { ...state, currentPicks, picker: state.picker + 1 }
      }
      return finishRound({ ...state, currentPicks }, currentPicks, catalog)
    }
    case 'pickOnline': {
      if (state.phase !== 'pick' || !state.playerIds) return state
      if (!state.playerIds.includes(action.playerId)) return state
      const picked = state.picksById ?? {}
      if (Object.hasOwn(picked, action.playerId)) return state
      const song = currentRound(state).songs.indexOf(action.songId)
      if (song < 0) return state
      const picksById = { ...picked, [action.playerId]: song }
      const next = { ...state, picksById }
      if (state.playerIds.some((id) => !Object.hasOwn(picksById, id))) return next
      return finishRound(next, state.playerIds.map((id) => picksById[id]), catalog)
    }
    case 'closeRound': {
      if (state.phase !== 'pick' || !state.playerIds) return state
      const picked = state.picksById ?? {}
      return finishRound(state, state.playerIds.map((id) => (Object.hasOwn(picked, id) ? picked[id] : -1)), catalog)
    }
    case 'nextRound':
      if (state.phase !== 'answer') return state
      if (state.round + 1 >= state.rounds.length) return { ...state, phase: 'end' }
      return {
        ...state,
        round: state.round + 1,
        phase: 'reveal',
        revealed: 0,
        picker: 0,
        currentPicks: [],
        ...(state.playerIds ? { picksById: {} } : {}),
      }
    case 'end':
      return { ...state, phase: 'end' }
  }
}
