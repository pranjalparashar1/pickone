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
  /** Set only on the made-up sample dataset. */
  sample?: boolean
}

/** 'handoff' only appears in games saved before v1.5; loading turns it into 'pick'. */
export type Phase = 'reveal' | 'handoff' | 'pick' | 'answer' | 'end'

export interface RoundResult {
  year: number
  /** Song index (within the year's list) each player picked, by player index. */
  picks: number[]
  /** Song indexes accepted as correct: the top song, or every song tied on exactly the top view count. */
  winners: number[]
}

/** classic = the year's top 10 songs; cult = ten cult classics of the year (none from its top 10). */
/** h2h = head to head (hidden, v3): two songs of the year, guess which has more views. */
export type Mode = 'classic' | 'cult' | 'h2h'

export interface GameState {
  version: 1
  /** Absent in games saved before v2: classic. */
  mode?: Mode
  dataVersion: string
  players: string[]
  /** Cat avatar (index into CATS) per player; absent in solo games and pre-v1.5 saves. */
  avatars?: number[]
  /** Years planned for this game, in play order. */
  years: number[]
  round: number
  phase: Phase
  /** Reveal order for the current round: song indexes. */
  order: number[]
  revealed: number
  picker: number
  currentPicks: number[]
  results: RoundResult[]
  /** h2h only: the two songs (indexes into songsFor(year, 'h2h')) of each planned year, aligned with years. */
  pairs?: number[][]
}
