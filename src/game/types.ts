// Shared game types. Nothing in src/game/ imports from outside src/game/, so the same files can run in the
// browser (pass-and-play) and, later, on the server (online rooms).

export interface Song {
  year: number
  title: string
  film: string | null
  isFilm: boolean
  singers: string[]
  composer?: string | null
  /** YouTube video id of the canonical (most-viewed official) upload. null = no clip. */
  videoId: string | null
  channel?: string | null
  /** Views at the snapshot date: the biggest upload's viewCount, times 1.5 when a second upload of the
   *  same song is within 20% of it (songViews in scripts/pipeline.ts). */
  views: number
  /** Snapshot date, YYYY-MM-DD. Every record in one dataset shares it. */
  viewsAsOf: string
  /** Second where the clip starts (the hook, not the intro). Clips run CLIP_SECONDS (src/youtube.ts). */
  clipStart: number
  /** Direct 30-second audio preview URL (Apple Music / iTunes). Used for ad-free playback; YouTube is the fallback. */
  previewUrl?: string
  /** Optional start second (0..22) inside the 30-second previewUrl to skip instrumental intros. */
  previewStart?: number
  /** Apple Music / iTunes store URL for the previewed track. */
  appleMusicUrl?: string
  /** Optional Deezer track id used via the Worker proxy when Apple Music has no preview. */
  deezerId?: number
  /** Set only on the made-up sample dataset. */
  sample?: boolean
}

/** A song's stable id across both datasets: its video id (unique across classic and cult, see data.test.ts). */
export type SongId = string

/** classic = the year's top 10 songs; cult = ten cult classics of the year (none from its top 10). */
/** h2h = head to head (hidden, v3): two songs from any years, guess which has more views. */
export type Mode = 'classic' | 'cult' | 'h2h'

/** 'handoff' only appears in games saved before v1.5; loading turns it into 'pick'. */
export type Phase = 'reveal' | 'handoff' | 'pick' | 'answer' | 'end'

/** One round as dealt at the start of the game. Every song index in the game state (reveal order, picks,
 *  winners) points into this round's `songs`. */
export interface DealtRound {
  /** The year the songs come from. Absent in head to head, whose pairs come from any years. */
  year?: number
  /** The round's songs by id: a year's list most views first, or a head to head pair. */
  songs: SongId[]
  /** Reveal order: song indexes into `songs`. */
  order: number[]
}

export interface RoundResult {
  /** Round index (0-based), the round's position in the game. */
  round: number
  /** The round's year; absent in head to head. */
  year?: number
  /** Song index (into the round's songs) each player picked, by player index. -1 = no pick. */
  picks: number[]
  /** Song indexes accepted as correct: the top song, or every song tied on exactly the top view count. */
  winners: number[]
}

export interface GameState {
  /** 2 since the shared game core (PR 1). Version 1 saves are migrated on load (src/game/migrate.ts). */
  version: 2
  /** Absent in classic games. */
  mode?: Mode
  dataVersion: string
  /** Seed the rounds were dealt from. Absent in games migrated from version 1. */
  seed?: number
  players: string[]
  /** Online only: a stable id per player, aligned with `players`. Absent in pass-and-play. */
  playerIds?: string[]
  /** Cat avatar (index into CATS) per player; absent in solo games and pre-v1.5 saves. */
  avatars?: number[]
  /** Every round of the game, dealt up front, in play order. */
  rounds: DealtRound[]
  /** Index of the round being played. */
  round: number
  phase: Phase
  /** Cards flipped so far in the reveal. */
  revealed: number
  /** Pass-and-play: whose turn it is to pick. */
  picker: number
  /** Pass-and-play: picks locked so far this round, in seat order. */
  currentPicks: number[]
  /** Online: picks locked so far this round, by player id, in any order. */
  picksById?: Record<string, number>
  results: RoundResult[]
}

/** Read-only view of the song data. The browser builds it from the bundled JSON (src/data.ts); a server can
 *  build the same thing with makeCatalog (src/game/catalog.ts). */
export interface Catalog {
  /** Years a mode covers, oldest first (head to head: every year its pool spans). */
  years(mode: Mode): number[]
  /** A year's songs in a mode, most views first. */
  songs(year: number, mode: Mode): Song[]
  /** Head to head's pool: every song of every year, most views first. */
  h2hPool(): Song[]
  byId(id: SongId): Song | undefined
}
