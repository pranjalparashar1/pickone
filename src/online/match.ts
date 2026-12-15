// WebSocket client for /api/matchmake (random head-to-head matchmaking).
import type { MatchServerMsg } from '../../worker/matchmaker-core'
import type { Mode } from '../types'
import { matchmakeWsUrl, me } from './net'

const PING_MS = 25_000

export type MatchState =
  | { status: 'connecting' }
  | { status: 'waiting' }
  | { status: 'error'; error: string }

export class MatchConn {
  private ws: WebSocket | null = null
  private ping = 0
  private retry = 0
  private tries = 0
  private done = false
  private readonly name: string
  private readonly cat: number
  private readonly mode: Mode
  private readonly startYear: number
  private readonly onState: (s: MatchState) => void
  private readonly onMatched: (code: string, reconnectToken: string) => void

  constructor(name: string, cat: number, mode: Mode, startYear: number, onState: (s: MatchState) => void, onMatched: (code: string, reconnectToken: string) => void) {
    this.name = name
    this.cat = cat
    this.mode = mode
    this.startYear = startYear
    this.onState = onState
    this.onMatched = onMatched
  }

  connect() {
    if (this.done) return
    window.clearTimeout(this.retry)
    this.onState({ status: 'connecting' })
    const ws = new WebSocket(matchmakeWsUrl())
    this.ws = ws
    ws.onopen = () => {
      if (ws !== this.ws) return
      this.tries = 0
      const self = me()
      ws.send(JSON.stringify({ type: 'QUEUE', clientId: self.clientId, name: this.name, cat: this.cat, mode: this.mode, startYear: this.startYear }))
      window.clearInterval(this.ping)
      this.ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), PING_MS)
    }
    ws.onmessage = (e) => {
      if (ws !== this.ws || typeof e.data !== 'string' || e.data === 'pong') return
      let m: MatchServerMsg
      try {
        m = JSON.parse(e.data) as MatchServerMsg
      } catch {
        return
      }
      if (m.type === 'WAITING') {
        this.onState({ status: 'waiting' })
      } else if (m.type === 'MATCHED') {
        this.done = true
        window.clearInterval(this.ping)
        this.ws = null
        this.onMatched(m.code, m.reconnectToken)
      } else if (m.type === 'ERROR') {
        this.fail(m.code)
      }
    }
    ws.onclose = (e) => {
      if (ws !== this.ws) return
      window.clearInterval(this.ping)
      if (this.done) return
      if (e.code === 4000) return this.fail('replaced')
      if (this.tries >= 3) return this.fail('offline')
      this.retry = window.setTimeout(() => this.connect(), Math.min(4000, 600 * 2 ** this.tries++))
    }
  }

  cancel() {
    this.done = true
    window.clearTimeout(this.retry)
    window.clearInterval(this.ping)
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'CANCEL' }))
      } catch {
        // ignore
      }
    }
    this.ws?.close(1000, 'cancelled')
    this.ws = null
  }

  private fail(error: string) {
    this.done = true
    window.clearTimeout(this.retry)
    window.clearInterval(this.ping)
    this.onState({ status: 'error', error })
    this.ws?.close()
    this.ws = null
  }
}
