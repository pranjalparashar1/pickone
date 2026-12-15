// Pure matchmaking queue logic, tested directly with vitest without a Workers runtime.
// worker/matchmaker.ts is the thin Durable Object around it.
import type { Mode } from '../src/game'
import { cleanName } from './core'

export interface QueueEntry {
  /** Unique socket id within the Matchmaker instance. */
  id: string
  /** Persistent device id (pickone:online:v1). Two entries with the same clientId never match. */
  clientId: string
  name: string
  cat: number
  mode: Mode
  startYear: number
  joinedAt: number
}

export interface EnqueueResult {
  queue: QueueEntry[]
  /** Two matched players (oldest waiter first), or null if still waiting. */
  pair: [QueueEntry, QueueEntry] | null
  /** Previous socket id replaced because the same clientId queued again. */
  replacedId?: string
}

/** Validates and normalises a QUEUE payload. Returns null for malformed clientId. */
export function normalizeEntry(id: string, raw: { clientId?: unknown; name?: unknown; cat?: unknown; mode?: unknown; startYear?: unknown }, now: number): QueueEntry | null {
  if (typeof raw.clientId !== 'string' || raw.clientId.length < 8 || raw.clientId.length > 64) return null
  const name = cleanName(raw.name)
  const cat = typeof raw.cat === 'number' && Number.isInteger(raw.cat) && raw.cat >= 0 && raw.cat < 64 ? raw.cat : 0
  const mode: Mode = raw.mode === 'classic' || raw.mode === 'cult' || raw.mode === 'h2h' ? raw.mode : 'h2h'
  const startYear = typeof raw.startYear === 'number' && Number.isInteger(raw.startYear) ? raw.startYear : 1981
  return { id, clientId: raw.clientId, name, cat, mode, startYear, joinedAt: now }
}

/** Adds a player to the queue. Replaces any existing entry from the same clientId,
 *  and pairs immediately with the oldest distinct waiter if one is present. */
export function enqueue(queue: QueueEntry[], entry: QueueEntry): EnqueueResult {
  let replacedId: string | undefined
  const filtered: QueueEntry[] = []
  for (const q of queue) {
    if (q.clientId === entry.clientId) {
      replacedId = q.id
    } else {
      filtered.push(q)
    }
  }
  filtered.sort((a, b) => a.joinedAt - b.joinedAt)
  const matchIdx = filtered.findIndex((q) => q.mode === entry.mode)
  if (matchIdx >= 0) {
    const first = filtered[matchIdx]
    const rest = filtered.filter((_, i) => i !== matchIdx)
    return { queue: rest, pair: [first, entry], ...(replacedId ? { replacedId } : {}) }
  }
  return { queue: [...filtered, entry], pair: null, ...(replacedId ? { replacedId } : {}) }
}

/** Removes a socket from the queue on cancel or disconnect. */
export function dequeue(queue: QueueEntry[], id: string): QueueEntry[] {
  return queue.filter((q) => q.id !== id)
}

export type MatchClientMsg = { type: 'QUEUE'; clientId: string; name: string; cat: number; mode?: Mode; startYear?: number } | { type: 'CANCEL' }

export type MatchServerMsg =
  | { type: 'WAITING'; waiting: number }
  | { type: 'MATCHED'; code: string; reconnectToken: string }
  | { type: 'ERROR'; code: string }
