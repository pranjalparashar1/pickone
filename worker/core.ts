// The rules of an online room, as plain functions over a plain state object, so they can be tested with
// ordinary vitest (no Workers runtime needed). worker/room.ts is the thin Durable Object around them: it keeps
// the sockets, saves the state, and sets the alarm to nextAlarm(state).
import { type Catalog, type GameState, type Mode, randomSeed, reduce, roundPoints } from '../src/game'

export const MAX_PLAYERS = 8
export const NAME_MAX = 16
export const CHAT_MAX = 160
const CHAT_HISTORY_MAX = 60
/** Pick deadline for a 10-song round: ten 9 s ad-free clips plus 30 s to decide. */
export const PICK_MS = 120_000
/** Pick deadline for a head to head round (2 songs: 18 s of clips plus 12 s to decide). */
export const H2H_PICK_MS = 30_000
/** How long the answer stays up before the next round starts (the host can tap Next sooner). */
export const ANSWER_MS = 10_000
/** A host away this long hands the room to the next connected player. */
export const HOST_GRACE_MS = 30_000
/** A room with no activity this long is wiped and its sockets closed. */
export const ROOM_TTL_MS = 30 * 60_000
/** A room everyone has left is wiped this long after the last player went (time enough for a refresh). */
export const EMPTY_MS = 60_000
/** A lobby nobody else has joined is wiped this long after the room was made. */
export const LONELY_MS = 5 * 60_000

export type RoomPhase = 'lobby' | 'playing' | 'reveal' | 'ended'

export interface Seat {
  /** Public id, shown to the other players. */
  id: string
  /** The device's own id (pickone:online:v1). Never sent to other players. */
  clientId: string
  /** Secret that lets this device take the seat back after a refresh. Only ever sent to its owner. */
  token: string
  name: string
  cat: number
  connected: boolean
  /** When the player last went away (ms), while disconnected. */
  awaySince?: number
}

export interface RoomState {
  code: string
  createdAt: number
  lastActivity: number
  hostId: string | null
  phase: RoomPhase
  mode: Mode
  startYear: number
  seats: Seat[]
  /** The shared game core's state (src/game), online flavour: picks come in by player id. */
  game: GameState | null
  /** When the current pick or answer ends (ms), or null in the lobby and at the end. */
  deadlineMs: number | null
  /** Someone besides the room's first player has joined at some point. */
  hadGuests?: boolean
  /** Game is frozen because only one connected player remains. */
  paused?: { leftName: string; remainingMs: number }
  /** Ended early via END_GAME while paused (skip round reveal and show final scores). */
  endedEarly?: boolean
  /** Recent room chat messages (persisted across rounds and after the game ends). */
  chat?: ChatMsg[]
}

export interface ChatMsg {
  id: string
  playerId: string
  name: string
  cat: number
  text: string
  at: number
}

/** A song as sent while picking: everything but its views. */
export interface StrippedSong {
  id: string
  year: number
  title: string
  film: string | null
  singers: string[]
  videoId: string | null
  clipStart: number
}

export interface PublicPlayer {
  id: string
  name: string
  cat: number
  connected: boolean
  score: number
  locked: boolean
}

// --- messages ------------------------------------------------------------

export type ClientMsg =
  | { type: 'JOIN'; clientId: string; reconnectToken?: string; name: string; cat: number }
  | { type: 'CONFIG'; mode: Mode; startYear?: number }
  | { type: 'START' }
  | { type: 'NEXT' }
  | { type: 'REMATCH' }
  | { type: 'KICK'; playerId: string }
  | { type: 'LEAVE' }
  | { type: 'END_GAME' }
  | { type: 'CHAT'; text: string }
  | { type: 'PICK'; roundIndex: number; songId: string }

export type ServerMsg =
  | { type: 'WELCOME'; playerId: string; reconnectToken: string }
  | { type: 'ROOM_STATE'; roomCode: string; phase: RoomPhase; hostId: string | null; mode: Mode; startYear: number; players: PublicPlayer[]; roundIndex: number; rounds: number; deadlineMs: number | null; paused?: { leftName: string }; chat?: ChatMsg[]; round?: RoundStartMsg; reveal?: RevealMsg; myPick?: string; you: string }
  | RoundStartMsg
  | { type: 'PLAYER_LOCKED'; playerId: string; lockedCount: number; totalConnected: number }
  | { type: 'CHAT'; msg: ChatMsg }
  | RevealMsg
  | { type: 'GAME_OVER'; finalScores: Record<string, number> }
  | { type: 'KICKED' }
  | { type: 'ERROR'; code: string }

export interface RoundStartMsg {
  type: 'ROUND_START'
  roundIndex: number
  year?: number
  /** In the reveal order every device shows. No views. */
  songs: StrippedSong[]
  deadlineMs: number
}

export interface RevealMsg {
  type: 'ROUND_REVEAL'
  roundIndex: number
  /** The round's songs with views, most views first. */
  ranking: { id: string; views: number }[]
  picks: Record<string, string>
  winners: string[]
  scores: Record<string, number>
  /** When the next round starts on its own, or null after the last round. */
  nextAtMs: number | null
}

/** A message to one player (by seat id), to everyone ('*'), or to everyone but one ('!id'). */
export interface Out {
  to: string
  msg: ServerMsg
}

export interface Result {
  state: RoomState
  out: Out[]
  /** Seat ids whose sockets should be closed (kicked). */
  close?: string[]
}

// --- helpers ---------------------------------------------------------------

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 5
export const isRoomCode = (s: string) => s.length === CODE_LENGTH && [...s].every((c) => CODE_ALPHABET.includes(c))

function randomString(alphabet: string, n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export const newRoomCode = () => randomString(CODE_ALPHABET, CODE_LENGTH)
const newId = () => randomString('abcdefghijklmnopqrstuvwxyz0123456789', 10)
const newToken = () => randomString('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 24)

/** Trims a name, drops control and zero-width characters, and caps it at NAME_MAX characters. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim()
  return [...s].slice(0, NAME_MAX).join('').trim()
}

/** Trims a chat message, drops control and zero-width characters, and caps it at CHAT_MAX characters. */
export function cleanChat(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim()
  return [...s].slice(0, CHAT_MAX).join('').trim()
}

export function createRoom(code: string, now: number): RoomState {
  return { code, createdAt: now, lastActivity: now, hostId: null, phase: 'lobby', mode: 'classic', startYear: 1981, seats: [], game: null, deadlineMs: null }
}

/** Creates a pre-seated random Head-to-Head room already in Round 1 (no lobby). */
export function createMatchRoom(
  code: string,
  pair: [{ clientId: string; name: string; cat: number }, { clientId: string; name: string; cat: number }],
  now: number,
  catalog: Catalog,
  seed = randomSeed(),
  mode: Mode = 'h2h',
  rawStartYear = 1981,
): { state: RoomState; tokens: Record<string, string> } {
  const [p1, p2] = pair
  const cat1 = Number.isInteger(p1.cat) && p1.cat >= 0 && p1.cat < 64 ? p1.cat : 0
  let cat2 = Number.isInteger(p2.cat) && p2.cat >= 0 && p2.cat < 64 ? p2.cat : 1
  if (cat2 === cat1) cat2 = (cat1 + 1) % 8
  const years = catalog.years(mode)
  const startYear = mode !== 'h2h' && !years.includes(rawStartYear) ? (years[0] ?? rawStartYear) : rawStartYear
  const seat1: Seat = { id: newId(), clientId: p1.clientId, token: newToken(), name: cleanName(p1.name) || 'Stranger 1', cat: cat1, connected: false, awaySince: now }
  const seat2: Seat = { id: newId(), clientId: p2.clientId, token: newToken(), name: cleanName(p2.name) || 'Stranger 2', cat: cat2, connected: false, awaySince: now }
  const seats = [seat1, seat2]
  const started = reduce(null, { type: 'start', mode, players: seats.map((s) => s.name), avatars: seats.map((s) => s.cat), playerIds: seats.map((s) => s.id), startYear, seed, dataVersion: 'online' }, catalog)!
  const game = reduce(started, { type: 'startPredictions' }, catalog)!
  const state: RoomState = {
    code,
    createdAt: now,
    lastActivity: now,
    hostId: seat1.id,
    phase: 'playing',
    mode,
    startYear,
    seats,
    game,
    // Small 5 s buffer on Round 1 so neither player loses pick time during the redirect from Matchmaker.
    deadlineMs: now + (mode === 'h2h' ? H2H_PICK_MS : PICK_MS) + 5_000,
    hadGuests: true,
  }
  return { state, tokens: { [seat1.clientId]: seat1.token, [seat2.clientId]: seat2.token } }
}

const seatOf = (s: RoomState, id: string) => s.seats.find((p) => p.id === id)
const connected = (s: RoomState) => s.seats.filter((p) => p.connected)
const pickMs = (s: RoomState) => (s.mode === 'h2h' ? H2H_PICK_MS : PICK_MS)

function scoresById(s: RoomState): Record<string, number> {
  const out: Record<string, number> = {}
  const ids = s.game?.playerIds ?? []
  for (const seat of s.seats) out[seat.id] = 0
  for (const r of s.game?.results ?? []) ids.forEach((id, p) => (out[id] = (out[id] ?? 0) + roundPoints(r, p)))
  return out
}

function players(s: RoomState): PublicPlayer[] {
  const sc = scoresById(s)
  const picked = s.game?.picksById ?? {}
  return s.seats.map((p) => ({ id: p.id, name: p.name, cat: p.cat, connected: p.connected, score: sc[p.id] ?? 0, locked: s.phase === 'playing' && Object.hasOwn(picked, p.id) }))
}

function roundStart(s: RoomState, catalog: Catalog): RoundStartMsg {
  const g = s.game!
  const r = g.rounds[g.round]
  const songs = r.order.map((i) => {
    const song = catalog.byId(r.songs[i])!
    return { id: r.songs[i], year: song.year, title: song.title, film: song.film, singers: song.singers, videoId: song.videoId, clipStart: song.clipStart }
  })
  return { type: 'ROUND_START', roundIndex: g.round, ...(r.year != null ? { year: r.year } : {}), songs, deadlineMs: s.deadlineMs! }
}

function reveal(s: RoomState, catalog: Catalog): RevealMsg {
  const g = s.game!
  const r = g.rounds[g.round]
  const res = g.results[g.results.length - 1]
  const picks: Record<string, string> = {}
  g.playerIds!.forEach((id, p) => {
    if (res.picks[p] >= 0) picks[id] = r.songs[res.picks[p]]
  })
  return {
    type: 'ROUND_REVEAL',
    roundIndex: g.round,
    ranking: r.songs.map((id) => ({ id, views: catalog.byId(id)?.views ?? 0 })).sort((a, b) => b.views - a.views),
    picks,
    winners: res.winners.map((i) => r.songs[i]),
    scores: scoresById(s),
    nextAtMs: s.phase === 'ended' ? null : s.deadlineMs,
  }
}

/** The full picture for one player: sent on join and reconnect, and to everyone when seats change. */
export function snapshot(s: RoomState, forId: string, catalog: Catalog): ServerMsg {
  const g = s.game
  const myPick = g && s.phase === 'playing' && Object.hasOwn(g.picksById ?? {}, forId) ? g.rounds[g.round].songs[g.picksById![forId]] : undefined
  return {
    type: 'ROOM_STATE',
    roomCode: s.code,
    phase: s.phase,
    hostId: s.hostId,
    mode: s.mode,
    startYear: s.startYear,
    players: players(s),
    roundIndex: g?.round ?? 0,
    rounds: g?.rounds.length ?? 0,
    deadlineMs: s.deadlineMs,
    ...(s.paused ? { paused: { leftName: s.paused.leftName } } : {}),
    ...(s.chat?.length ? { chat: s.chat } : {}),
    ...(s.phase === 'playing' ? { round: roundStart(s, catalog) } : {}),
    ...((s.phase === 'reveal' || (s.phase === 'ended' && !s.endedEarly)) && g?.results.length ? { reveal: reveal(s, catalog) } : {}),
    ...(myPick ? { myPick } : {}),
    you: forId,
  }
}

/** ROOM_STATE to every connected player (each gets their own view). */
const snapshots = (s: RoomState, catalog: Catalog): Out[] => connected(s).map((p) => ({ to: p.id, msg: snapshot(s, p.id, catalog) }))
const err = (s: RoomState, to: string, code: string): Result => ({ state: s, out: [{ to, msg: { type: 'ERROR', code } }] })

// --- game flow -------------------------------------------------------------

function beginRound(s: RoomState, now: number, catalog: Catalog): Result {
  const game = reduce(s.game, { type: 'startPredictions' }, catalog)!
  const next = { ...s, game, phase: 'playing' as const, deadlineMs: now + pickMs(s) }
  return { state: next, out: [{ to: '*', msg: roundStart(next, catalog) }] }
}

function closeRound(s: RoomState, now: number, catalog: Catalog): Result {
  const game = reduce(s.game, { type: 'closeRound' }, catalog)!
  return toAnswer({ ...s, game }, now, catalog)
}

/** After the game core has scored the round (phase 'answer'): show the reveal, or end the game. */
function toAnswer(s: RoomState, now: number, catalog: Catalog): Result {
  const last = s.game!.round + 1 >= s.game!.rounds.length
  const next: RoomState = last ? { ...s, phase: 'ended', deadlineMs: null } : { ...s, phase: 'reveal', deadlineMs: now + ANSWER_MS }
  const out: Out[] = [{ to: '*', msg: reveal(next, catalog) }]
  if (last) out.push({ to: '*', msg: { type: 'GAME_OVER', finalScores: scoresById(next) } })
  return { state: next, out }
}

function nextRound(s: RoomState, now: number, catalog: Catalog): Result {
  const game = reduce(s.game, { type: 'nextRound' }, catalog)!
  return beginRound({ ...s, game }, now, catalog)
}

/** Closes the pick early once everyone still connected has picked (away players never hold a round up). */
function maybeClose(s: RoomState, now: number, catalog: Catalog): Result | null {
  if (s.phase !== 'playing' || s.paused) return null
  const picked = s.game?.picksById ?? {}
  const live = connected(s)
  if (live.length && live.every((p) => Object.hasOwn(picked, p.id))) return closeRound(s, now, catalog)
  return null
}

function startGame(s: RoomState, now: number, catalog: Catalog, seed = randomSeed()): Result {
  // Seats still away from an earlier game don't get dealt in.
  const seats = connected(s)
  const game = reduce(null, { type: 'start', mode: s.mode, players: seats.map((p) => p.name), avatars: seats.map((p) => p.cat), playerIds: seats.map((p) => p.id), startYear: s.startYear, seed, dataVersion: 'online' }, catalog)!
  if (!game.rounds.length) return err(s, s.hostId ?? '*', 'no-rounds')
  const fresh: RoomState = { ...s, seats, game }
  delete fresh.paused
  delete fresh.endedEarly
  return beginRound(fresh, now, catalog)
}

// --- entry points ------------------------------------------------------------

export type JoinResult = (Result & { playerId: string }) | { error: string }

/** A socket says who it is. Takes back an existing seat (same device and token) or, in the lobby, adds one. */
export function join(s: RoomState, m: Extract<ClientMsg, { type: 'JOIN' }>, now: number, catalog: Catalog): JoinResult {
  if (typeof m.clientId !== 'string' || m.clientId.length < 8 || m.clientId.length > 64) return { error: 'bad-client' }
  const mine = s.seats.find((p) => p.clientId === m.clientId)
  let seat: Seat
  let seats: Seat[]
  if (mine) {
    if (m.reconnectToken !== mine.token) return { error: 'bad-token' }
    seat = { ...mine, connected: true }
    delete seat.awaySince
    seats = s.seats.map((p) => (p.id === seat.id ? seat : p))
  } else {
    if (s.phase !== 'lobby') return { error: 'in-progress' }
    if (s.seats.length >= MAX_PLAYERS) return { error: 'full' }
    const name = cleanName(m.name)
    if (!name) return { error: 'bad-name' }
    const cat = Number.isInteger(m.cat) && m.cat >= 0 && m.cat < 64 ? m.cat : 0
    seat = { id: newId(), clientId: m.clientId, token: newToken(), name, cat, connected: true }
    seats = [...s.seats, seat]
  }
  // The first player in, or anyone joining a room whose host has gone, becomes host.
  const hostSeat = s.hostId ? seats.find((p) => p.id === s.hostId) : undefined
  const hostId = hostSeat ? hostSeat.id : seat.id
  let state: RoomState = { ...s, seats, hostId, lastActivity: now, ...(seats.length > 1 ? { hadGuests: true } : {}) }
  if (state.paused && connected(state).length >= 2) {
    const remainingMs = state.paused.remainingMs
    state = { ...state, deadlineMs: state.phase === 'playing' || state.phase === 'reveal' ? now + remainingMs : null }
    delete state.paused
    const closed = maybeClose(state, now, catalog)
    if (closed) {
      return {
        state: closed.state,
        playerId: seat.id,
        out: [{ to: seat.id, msg: { type: 'WELCOME', playerId: seat.id, reconnectToken: seat.token } }, ...snapshots(closed.state, catalog), ...closed.out],
      }
    }
  }
  return {
    state,
    playerId: seat.id,
    out: [{ to: seat.id, msg: { type: 'WELCOME', playerId: seat.id, reconnectToken: seat.token } }, ...snapshots(state, catalog)],
  }
}

/** A message from a player who has joined. */
export function message(s0: RoomState, from: string, m: ClientMsg, now: number, catalog: Catalog): Result {
  const s = { ...s0, lastActivity: now }
  const isHost = s.hostId === from
  switch (m.type) {
    case 'CONFIG': {
      if (!isHost) return err(s, from, 'not-host')
      if (s.phase !== 'lobby') return err(s, from, 'not-lobby')
      if (m.mode !== 'classic' && m.mode !== 'cult' && m.mode !== 'h2h') return err(s, from, 'bad-mode')
      const years = catalog.years(m.mode)
      let startYear = Number.isInteger(m.startYear) ? m.startYear! : s.startYear
      if (m.mode !== 'h2h' && !years.includes(startYear)) startYear = years[0] ?? startYear
      const state = { ...s, mode: m.mode, startYear }
      return { state, out: snapshots(state, catalog) }
    }
    case 'START':
      if (!isHost) return err(s, from, 'not-host')
      if (s.phase !== 'lobby') return err(s, from, 'not-lobby')
      // Online is for playing someone else: a game started alone locks everyone else out (pranjal hit this).
      if (connected(s).length < 2) return err(s, from, 'need-players')
      return startGame(s, now, catalog)
    case 'NEXT':
      if (!isHost) return err(s, from, 'not-host')
      if (s.paused) return err(s, from, 'paused')
      if (s.phase !== 'reveal') return err(s, from, 'not-reveal')
      return nextRound(s, now, catalog)
    case 'REMATCH': {
      if (!isHost) return err(s, from, 'not-host')
      if (s.phase !== 'ended') return err(s, from, 'not-ended')
      // Back to the lobby with the same seats; away players can rejoin before the host starts.
      const state: RoomState = { ...s, phase: 'lobby', game: null, deadlineMs: null }
      delete state.paused
      delete state.endedEarly
      return { state, out: snapshots(state, catalog) }
    }
    case 'KICK': {
      if (!isHost) return err(s, from, 'not-host')
      if (s.phase !== 'lobby' || m.playerId === from || !seatOf(s, m.playerId)) return err(s, from, 'bad-kick')
      const state = { ...s, seats: s.seats.filter((p) => p.id !== m.playerId) }
      return { state, out: [{ to: m.playerId, msg: { type: 'KICKED' } }, ...snapshots(state, catalog)], close: [m.playerId] }
    }
    case 'LEAVE': {
      // Gone for good: out of the lobby, or away for the rest of the game; a host hands over at once.
      const left = disconnect(s, from, now, catalog)
      let state = left.state
      if (state.phase === 'lobby') state = { ...state, seats: state.seats.filter((p) => p.id !== from) }
      if (state.hostId === from) state = { ...state, hostId: connected(state).find((p) => p.id !== from)?.id ?? null }
      return { state, out: [...left.out.filter((o) => o.msg.type !== 'ROOM_STATE'), ...snapshots(state, catalog)], close: [from] }
    }
    case 'END_GAME': {
      if (s.phase !== 'playing' && s.phase !== 'reveal') return err(s, from, 'not-playing')
      if (!s.paused && !isHost) return err(s, from, 'not-host')
      const hostSeat = s.hostId ? seatOf(s, s.hostId) : undefined
      const state: RoomState = {
        ...s,
        phase: 'ended',
        deadlineMs: null,
        endedEarly: true,
        hostId: hostSeat?.connected ? hostSeat.id : from,
      }
      delete state.paused
      return {
        state,
        out: [{ to: '*', msg: { type: 'GAME_OVER', finalScores: scoresById(state) } }, ...snapshots(state, catalog)],
      }
    }
    case 'CHAT': {
      const seat = seatOf(s, from)
      if (!seat) return err(s, from, 'no-seat')
      const text = cleanChat(m.text)
      if (!text) return { state: s, out: [] }
      const msg: ChatMsg = { id: newId(), playerId: seat.id, name: seat.name, cat: seat.cat, text, at: now }
      const chat = [...(s.chat ?? []), msg].slice(-CHAT_HISTORY_MAX)
      const state: RoomState = { ...s, chat }
      return { state, out: [{ to: '*', msg: { type: 'CHAT', msg } }] }
    }
    case 'PICK': {
      const g = s.game
      if (s.paused) return err(s, from, 'paused')
      if (s.phase !== 'playing' || !g || m.roundIndex !== g.round || s.deadlineMs == null || now >= s.deadlineMs) return err(s, from, 'late')
      const game = reduce(g, { type: 'pickOnline', playerId: from, songId: String(m.songId) }, catalog)!
      if (game === g) return err(s, from, 'bad-pick')
      if (game.phase === 'answer') return toAnswer({ ...s, game }, now, catalog)
      const state = { ...s, game }
      const lockedCount = Object.keys(game.picksById ?? {}).length
      const locked: Out = { to: '*', msg: { type: 'PLAYER_LOCKED', playerId: from, lockedCount, totalConnected: connected(state).length } }
      const closed = maybeClose(state, now, catalog)
      return closed ? { ...closed, out: [locked, ...closed.out] } : { state, out: [locked] }
    }
    default:
      return err(s, from, 'bad-type')
  }
}

/** A player's last socket closed. They keep their seat and score, and never hold up a round. */
export function disconnect(s: RoomState, id: string, now: number, catalog: Catalog): Result {
  const seat = seatOf(s, id)
  if (!seat || !seat.connected) return { state: s, out: [] }
  // In the lobby a player who leaves simply goes, unless they are the host (who may just be refreshing).
  const seats = s.phase === 'lobby' && s.hostId !== id ? s.seats.filter((p) => p.id !== id) : s.seats.map((p) => (p.id === id ? { ...p, connected: false, awaySince: now } : p))
  let state: RoomState = { ...s, seats, lastActivity: now }
  // Freeze an active game when only one connected player remains so they can wait or end it.
  if ((state.phase === 'playing' || state.phase === 'reveal') && connected(state).length === 1) {
    const remainingMs = state.paused?.remainingMs ?? (state.deadlineMs != null ? Math.max(1000, state.deadlineMs - now) : 0)
    state = { ...state, deadlineMs: null, paused: { leftName: seat.name, remainingMs } }
    return { state, out: snapshots(state, catalog) }
  }
  const closed = maybeClose(state, now, catalog)
  if (closed) return { ...closed, out: [...snapshots(closed.state, catalog), ...closed.out] }
  return { state, out: snapshots(state, catalog) }
}

/** When the room is wiped: 30 minutes idle, a minute after everyone has left (enough for a refresh), or five
 *  minutes after it was made if nobody else has joined. */
export function expiresAt(s: RoomState): number {
  const times = [s.lastActivity + ROOM_TTL_MS]
  if (!connected(s).length) {
    const lastGone = Math.max(s.lastActivity, ...s.seats.map((p) => p.awaySince ?? 0))
    times.push(lastGone + EMPTY_MS)
  }
  if (s.phase === 'lobby' && !s.hadGuests) times.push(s.createdAt + LONELY_MS)
  return Math.min(...times)
}

/** When the room next needs waking: a deadline, a host handover, or its expiry. */
export function nextAlarm(s: RoomState): number {
  const times = [expiresAt(s)]
  if (s.deadlineMs != null) times.push(s.deadlineMs)
  const host = s.hostId ? seatOf(s, s.hostId) : undefined
  if (host && !host.connected && host.awaySince != null && connected(s).length) times.push(host.awaySince + HOST_GRACE_MS)
  return Math.min(...times)
}

/** The alarm fired. `expired` means: wipe the room and close every socket. */
export function alarm(s0: RoomState, now: number, catalog: Catalog): Result & { expired: boolean } {
  if (now >= expiresAt(s0)) return { state: s0, out: [], expired: true }
  let s = s0
  const out: Out[] = []
  const host = s.hostId ? seatOf(s, s.hostId) : undefined
  if (host && !host.connected && host.awaySince != null && now >= host.awaySince + HOST_GRACE_MS) {
    const heir = connected(s)[0]
    if (heir) {
      s = { ...s, hostId: heir.id }
      out.push(...snapshots(s, catalog))
    }
  }
  if (s.deadlineMs != null && now >= s.deadlineMs) {
    const r = s.phase === 'playing' ? closeRound(s, now, catalog) : s.phase === 'reveal' ? nextRound(s, now, catalog) : null
    if (r) {
      s = r.state
      out.push(...r.out)
    }
  }
  return { state: s, out, expired: false }
}

/** Parses and shape-checks a client message. Returns null for anything malformed. */
export function parse(raw: string | ArrayBuffer): ClientMsg | null {
  if (typeof raw !== 'string' || raw.length > 1024) return null
  let m: unknown
  try {
    m = JSON.parse(raw)
  } catch {
    return null
  }
  if (!m || typeof m !== 'object' || typeof (m as { type?: unknown }).type !== 'string') return null
  return m as ClientMsg
}
