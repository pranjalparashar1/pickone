// One online room, seen from this device: the socket (with reconnects), and the room as the server last
// described it. The messages are defined by the rooms server in worker/core.ts.
import type { ChatMsg, ClientMsg, PublicPlayer, RevealMsg, RoomPhase, RoundStartMsg, ServerMsg } from '../../worker/core'
import type { Mode } from '../types'
import { forgetRoom, me, saveToken, tokenFor, touchRoom, wsUrl } from './net'

export type { ChatMsg, ClientMsg, PublicPlayer, RevealMsg, RoundStartMsg, ServerMsg }

/** The room as this device knows it. */
export interface RoomView {
  code: string
  /** This device's seat id. */
  you: string
  hostId: string | null
  phase: RoomPhase
  mode: Mode
  startYear: number
  players: PublicPlayer[]
  roundIndex: number
  /** Rounds in the game, once one has started (0 in the lobby). */
  rounds: number
  deadlineMs: number | null
  paused?: { leftName: string }
  chat: ChatMsg[]
  round?: RoundStartMsg
  reveal?: RevealMsg
  /** The song this device locked in this round. */
  myPick?: string
}

/** Folds one server message into the view. Pure, so it can be tested without a socket. */
export function applyMsg(v: RoomView | null, m: ServerMsg): RoomView | null {
  switch (m.type) {
    case 'ROOM_STATE':
      return {
        code: m.roomCode,
        you: m.you,
        hostId: m.hostId,
        phase: m.phase,
        mode: m.mode,
        startYear: m.startYear,
        players: m.players,
        roundIndex: m.roundIndex,
        rounds: m.rounds || v?.rounds || 0,
        deadlineMs: m.deadlineMs,
        paused: m.paused,
        chat: m.chat ?? v?.chat ?? [],
        round: m.round ?? (m.phase === 'lobby' ? undefined : v?.round),
        reveal: m.reveal,
        myPick: m.myPick,
      }
    case 'ROUND_START':
      if (!v) return v
      return { ...v, phase: 'playing', roundIndex: m.roundIndex, deadlineMs: m.deadlineMs, paused: undefined, round: m, reveal: undefined, myPick: undefined, players: v.players.map((p) => ({ ...p, locked: false })) }
    case 'PLAYER_LOCKED':
      if (!v) return v
      return { ...v, players: v.players.map((p) => (p.id === m.playerId ? { ...p, locked: true } : p)) }
    case 'CHAT':
      if (!v) return v
      return { ...v, chat: [...v.chat, m.msg].slice(-60) }
    case 'ROUND_REVEAL':
      if (!v) return v
      return {
        ...v,
        phase: m.nextAtMs == null ? 'ended' : 'reveal',
        roundIndex: m.roundIndex,
        deadlineMs: m.nextAtMs,
        paused: undefined,
        reveal: m,
        players: v.players.map((p) => ({ ...p, locked: false, score: m.scores[p.id] ?? p.score })),
      }
    default:
      return v
  }
}

export type RoomStatus = 'connecting' | 'need-name' | 'joining' | 'joined' | 'error'

export interface RoomConnState {
  status: RoomStatus
  /** Why the room can't be used: not-found, in-progress, full, kicked, expired, replaced, or a server error code. */
  error?: string
  /** The socket is open right now. */
  live: boolean
  view: RoomView | null
}

const PING_MS = 25_000

export class RoomConn {
  state: RoomConnState = { status: 'connecting', live: false, view: null }
  private ws: WebSocket | null = null
  private tries = 0
  private everOpened = false
  private done = false
  private retry = 0
  private ping = 0
  private pending: { name: string; cat: number; then: ClientMsg[] } | null = null
  private readonly code: string
  private readonly onChange: (s: RoomConnState) => void

  constructor(code: string, onChange: (s: RoomConnState) => void) {
    this.code = code
    this.onChange = onChange
    document.addEventListener('visibilitychange', this.wake)
    window.addEventListener('online', this.wake)
  }

  private set(p: Partial<RoomConnState>) {
    this.state = { ...this.state, ...p }
    this.onChange(this.state)
  }

  connect() {
    if (this.done) return
    window.clearTimeout(this.retry)
    const ws = new WebSocket(wsUrl(this.code))
    this.ws = ws
    ws.onopen = () => {
      if (ws !== this.ws) return
      this.tries = 0
      this.everOpened = true
      this.set({ live: true })
      this.sendJoin()
      window.clearInterval(this.ping)
      this.ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), PING_MS)
    }
    ws.onmessage = (e) => {
      if (ws !== this.ws || typeof e.data !== 'string' || e.data === 'pong') return
      let m: ServerMsg
      try {
        m = JSON.parse(e.data)
      } catch {
        return
      }
      this.receive(m)
    }
    ws.onclose = (e) => {
      if (ws !== this.ws) return
      window.clearInterval(this.ping)
      this.set({ live: false })
      if (this.done) return
      if (e.code === 4001) return this.fail('kicked')
      if (e.code === 4000) return this.fail('replaced')
      if (e.reason === 'room expired' || e.reason === 'room closed') return this.fail('expired')
      // A room code the server doesn't know is refused before the socket opens; so is a server that can't be
      // reached. Two refusals in a row, never having got in, reads as "no such room".
      if (!this.everOpened && this.tries >= 1) return this.fail('not-found')
      this.retry = window.setTimeout(() => this.connect(), Math.min(8000, 600 * 2 ** this.tries++))
    }
  }

  /** Take a seat with this name and cat; `then` is sent once the seat is ours (the host's room settings). */
  join(name: string, cat: number, then: ClientMsg[] = []) {
    this.pending = { name, cat, then }
    if (this.ws?.readyState === WebSocket.OPEN) this.sendJoin()
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m))
  }

  /** Give the seat up (Home or Leave), then close. */
  leave() {
    this.send({ type: 'LEAVE' })
    forgetRoom(this.code)
    this.close()
  }

  /** Leave for good (unmount, or the player left). */
  close() {
    this.done = true
    window.clearTimeout(this.retry)
    window.clearInterval(this.ping)
    document.removeEventListener('visibilitychange', this.wake)
    window.removeEventListener('online', this.wake)
    this.ws?.close(1000, 'left')
    this.ws = null
  }

  /** Phones drop sockets in the background: reconnect at once when the page comes back. */
  private wake = () => {
    if (this.done || document.visibilityState !== 'visible') return
    const ws = this.ws
    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      this.tries = 0
      this.connect()
    }
  }

  private sendJoin() {
    const self = me()
    const token = tokenFor(this.code)
    if (token) {
      // This device already has a seat here: take it back (name and cat are only used if the seat is gone).
      this.set({ status: 'joining' })
      this.raw({ type: 'JOIN', clientId: self.clientId, reconnectToken: token, name: this.pending?.name ?? (self.name || 'Player'), cat: this.pending?.cat ?? self.cat })
    } else if (this.pending) {
      this.set({ status: 'joining' })
      this.raw({ type: 'JOIN', clientId: self.clientId, name: this.pending.name, cat: this.pending.cat })
    } else this.set({ status: 'need-name' })
  }

  private raw(m: ClientMsg) {
    this.ws?.send(JSON.stringify(m))
  }

  private fail(error: string) {
    this.done = true
    window.clearTimeout(this.retry)
    if (error === 'kicked' || error === 'expired' || error === 'not-found') forgetRoom(this.code)
    this.set({ status: 'error', error, live: false })
    this.ws?.close()
  }

  private receive(m: ServerMsg) {
    if (m.type === 'WELCOME') {
      saveToken(this.code, m.reconnectToken)
      const then = this.pending?.then ?? []
      this.pending = null
      this.set({ status: 'joined' })
      for (const t of then) this.send(t)
      return
    }
    if (m.type === 'ERROR') {
      if (this.state.status === 'joined') return
      if (m.code === 'bad-token') {
        // The seat here belongs to this device but the token was lost: nothing to take back.
        forgetRoom(this.code)
        return this.fail('bad-token')
      }
      return this.fail(m.code)
    }
    if (m.type === 'KICKED') return this.fail('kicked')
    touchRoom(this.code)
    this.set({ view: applyMsg(this.state.view, m) })
  }
}
