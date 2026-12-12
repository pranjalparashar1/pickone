import type { GameState } from './types'

const KEY = 'save-one-hindi:game:v1'
const NAMES = 'save-one-hindi:names:v1'

export function loadGame(dataVersion: string): GameState | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const g = JSON.parse(raw) as GameState
    if (g.version !== 1 || g.dataVersion !== dataVersion || g.phase === 'end') return null
    return g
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

export function loadNames(): string[] {
  try {
    const n = JSON.parse(localStorage.getItem(NAMES) ?? '[]')
    return Array.isArray(n) ? n.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function saveNames(names: string[]) {
  try {
    localStorage.setItem(NAMES, JSON.stringify(names))
  } catch {
    /* ignore */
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
