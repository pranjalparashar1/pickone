import { type GameStateV1, migrateV1, randomSeed } from './game'
import type { Catalog, GameState, Mode } from './types'

// These two keys keep the game's old name (save-one-hindi) on purpose: renaming them would lose
// saved games and remembered names on every device that already has them.
const KEY = 'save-one-hindi:game:v1'
const NAMES = 'save-one-hindi:names:v1'
const PLAYERS = 'pickone:players:v1'

/** The saved game, if it still fits the data. Games saved before the shared game core (version 1) are moved to
 *  the current shape on the way in; the next save writes them back in that shape, under the same key. */
export function loadGame(versionFor: (mode: Mode) => string, catalog: Catalog): GameState | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as GameState | GameStateV1
    if (saved.dataVersion !== versionFor(saved.mode ?? 'classic') || saved.phase === 'end') return null
    const g = saved.version === 1 ? migrateV1(saved, catalog, randomSeed()) : saved.version === 2 ? saved : null
    if (!g || !g.rounds[g.round] || g.rounds.some((r) => r.songs.some((id) => !catalog.byId(id)))) return null
    // v1.5 dropped the hand-off screen.
    return g.phase === 'handoff' ? { ...g, phase: 'pick' } : g
  } catch {
    return null
  }
}

export function saveGame(g: GameState | null) {
  try {
    if (!g || g.phase === 'end') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(g))
  } catch {
    /* storage full or blocked: the game still works, it just won't resume */
  }
}

/** Players and their cats from the last game. Only the count and cats are reused: names start blank. */
export function loadPlayers(): { count: number; avatars: number[] } {
  try {
    const p = JSON.parse(localStorage.getItem(PLAYERS) ?? 'null')
    if (p && Number.isInteger(p.count) && Array.isArray(p.avatars)) return { count: p.count, avatars: p.avatars.filter(Number.isInteger) }
  } catch {
    /* ignore */
  }
  return { count: loadNames().length || 2, avatars: [] }
}

export function savePlayers(count: number, avatars: number[]) {
  try {
    localStorage.setItem(PLAYERS, JSON.stringify({ count, avatars }))
  } catch {
    /* ignore */
  }
}

function loadNames(): string[] {
  try {
    const n = JSON.parse(localStorage.getItem(NAMES) ?? '[]')
    return Array.isArray(n) ? n.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}


const VOLUME = 'pickone:volume:v1'

export function loadVolume(): number {
  const v = Number(localStorage.getItem(VOLUME) ?? 80)
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 80
}

export function saveVolume(v: number) {
  try {
    localStorage.setItem(VOLUME, String(v))
  } catch {
    /* ignore */
  }
}

const MODE = 'pickone:mode:v1'

export function loadMode(): Mode {
  const m = localStorage.getItem(MODE)
  return m === 'cult' || (m === 'h2h' && loadH2H()) ? m : 'classic'
}

// Head to head stays hidden until 5 taps on the logo unlock it on this device (5 more hide it again).
const H2H = 'pickone:h2h:v1'
export const loadH2H = () => localStorage.getItem(H2H) === '1'
export function saveH2H(on: boolean) {
  try {
    if (on) localStorage.setItem(H2H, '1')
    else localStorage.removeItem(H2H)
  } catch {
    /* ignore */
  }
}

export function saveMode(m: Mode) {
  try {
    localStorage.setItem(MODE, m)
  } catch {
    /* ignore */
  }
}
