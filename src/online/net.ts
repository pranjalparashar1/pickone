// Where online rooms live, what this device remembers about them (pickone:online:v1), and room links.
import { CATS } from '../components/Cat'

/** The rooms server: the companion Worker. Local dev and workers.dev run it on the same address as the page;
 *  pickonesong.pages.dev and the github.io testing site talk to it on workers.dev (see PROGRESS.md, "Hosting"). */
export function roomsUrl(): string {
  const set = import.meta.env.VITE_ROOMS_URL as string | undefined
  if (set) return set.replace(/\/$/, '')
  const { hostname, origin } = location
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.workers.dev')) return origin
  return 'https://pickone.pranjalparashar1.workers.dev'
}

export const wsUrl = (code: string) => roomsUrl().replace(/^http/, 'ws') + '/api/room/' + code
export const matchmakeWsUrl = () => roomsUrl().replace(/^http/, 'ws') + '/api/matchmake'

/** Returns how many players are currently waiting in the random H2H queue (0 if unreachable). */
export async function fetchWaitingCount(): Promise<number> {
  try {
    const res = await fetch(roomsUrl() + '/api/status')
    if (!res.ok) return 0
    const data = (await res.json()) as { waiting?: number }
    return typeof data.waiting === 'number' && data.waiting > 0 ? data.waiting : 0
  } catch {
    return 0
  }
}

/** Asks the server for a new room. Resolves to its code. */
export async function createRoom(): Promise<string> {
  const res = await fetch(roomsUrl() + '/api/rooms', { method: 'POST' })
  if (!res.ok) throw new Error('create ' + res.status)
  const { code } = (await res.json()) as { code: string }
  return code
}

// --- codes and links ---------------------------------------------------------

/** Room codes: 5 characters from an alphabet without look-alikes (no I, O, 0 or 1); see worker/core.ts. */
export { isRoomCode } from '../../worker/core'

/** What the code field keeps of what was typed or pasted: a pasted room link gives its code; otherwise
 *  letters and digits, upper-cased, at most 5. */
export function cleanCode(typed: string): string {
  const link = typed.match(/\/r\/([A-Za-z0-9]{5})\b/)
  return (link ? link[1] : typed).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)
}

const BASE = import.meta.env.BASE_URL

/** The room code in the address bar (/r/K7M2P, under the site's base path), if any. */
export function roomFromPath(path = location.pathname): string | null {
  if (!path.startsWith(BASE)) return null
  const m = path.slice(BASE.length).match(/^r\/([A-Za-z0-9]{5})\/?$/)
  return m ? m[1].toUpperCase() : null
}

export const roomPath = (code: string | null) => (code ? `${BASE}r/${code}` : BASE)

// --- this device -------------------------------------------------------------

const KEY = 'pickone:online:v1'
/** Rooms are wiped 30 minutes after their last activity; a seat older than that is forgotten. */
const ROOM_MEMORY_MS = 30 * 60_000

interface Stored {
  clientId: string
  name: string
  cat: number
  /** Seats by room code: the reconnect token and when the room was last seen. */
  rooms: Record<string, { token: string; at: number }>
}

function newClientId() {
  const b = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

function load(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null
    if (s && typeof s.clientId === 'string' && s.clientId.length >= 8) {
      const now = Date.now()
      const rooms = Object.fromEntries(Object.entries(s.rooms ?? {}).filter(([, r]) => r && typeof r.token === 'string' && now - r.at < ROOM_MEMORY_MS))
      return { clientId: s.clientId, name: typeof s.name === 'string' ? s.name : '', cat: Number.isInteger(s.cat) ? s.cat % CATS.length : 0, rooms }
    }
  } catch {
    /* ignore */
  }
  // A random first cat, so two new players in one room are less likely to look alike.
  const fresh = { clientId: newClientId(), name: '', cat: Math.floor(Math.random() * CATS.length), rooms: {} }
  save(fresh)
  return fresh
}

function save(s: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage blocked: rooms still work, a refresh just can't take the seat back */
  }
}

export const me = () => load()

export function saveMe(name: string, cat: number) {
  save({ ...load(), name, cat })
}

export const tokenFor = (code: string) => load().rooms[code]?.token

export function saveToken(code: string, token: string) {
  const s = load()
  save({ ...s, rooms: { ...s.rooms, [code]: { token, at: Date.now() } } })
}

/** Keeps a seat remembered while its room is in use. */
export function touchRoom(code: string) {
  const s = load()
  const r = s.rooms[code]
  if (r) save({ ...s, rooms: { ...s.rooms, [code]: { ...r, at: Date.now() } } })
}

export function forgetRoom(code: string) {
  const s = load()
  const rooms = { ...s.rooms }
  delete rooms[code]
  save({ ...s, rooms })
}
