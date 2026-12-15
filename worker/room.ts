// GameRoom: one Durable Object per room code. It holds the room's sockets (with WebSocket Hibernation, so an
// idle room costs nothing), saves the room in its SQLite-backed storage after every change, and keeps one
// alarm set for the next deadline. The rules themselves live in worker/core.ts.
import { DurableObject } from 'cloudflare:workers'
import { makeCatalog, type Mode, type Song } from '../src/game'
import classic from '../data/songs.json'
import cult from '../data/cult/songs.json'
import { type ClientMsg, type Out, type RoomState, type ServerMsg, alarm, createMatchRoom, createRoom, disconnect, join, message, nextAlarm, parse } from './core'

const catalog = makeCatalog(classic as Song[], cult as Song[])

/** At most this many messages per socket per second; extra ones are dropped. */
const RATE_PER_SEC = 10

interface Attachment {
  playerId: string | null
}

export class GameRoom extends DurableObject<Env> {
  private state: RoomState | null = null
  // In memory only: forgotten when the room hibernates, which is fine for a one-second window.
  private rate = new WeakMap<WebSocket, { at: number; n: number }>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('state')) ?? null
    })
  }

  /** Called by the Worker when it hands out a new code. False if the code is already in use. */
  async init(code: string): Promise<boolean> {
    if (this.state) return false
    await this.save(createRoom(code, Date.now()))
    return true
  }

  /** Called by Matchmaker to create a pre-seated H2H room already in Round 1. Returns clientId -> reconnectToken, or null if code is in use. */
  async initMatch(
    code: string,
    pair: [{ clientId: string; name: string; cat: number }, { clientId: string; name: string; cat: number }],
    mode: Mode = 'h2h',
    startYear = 1981,
  ): Promise<Record<string, string> | null> {
    if (this.state) return null
    const { state, tokens } = createMatchRoom(code, pair, Date.now(), catalog, undefined, mode, startYear)
    await this.save(state)
    return tokens
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.state) return new Response('No such room', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ playerId: null } satisfies Attachment)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const s = this.state
    if (!s) return ws.close(1000, 'room closed')
    const now = Date.now()
    const r = this.rate.get(ws)
    if (r && now - r.at < 1000) {
      if (++r.n > RATE_PER_SEC) return
    } else this.rate.set(ws, { at: now, n: 1 })

    const m = parse(raw)
    if (!m) return send(ws, { type: 'ERROR', code: 'bad-message' })
    const me = (ws.deserializeAttachment() as Attachment | null)?.playerId ?? null

    if (m.type === 'JOIN') {
      if (me) return send(ws, { type: 'ERROR', code: 'already-joined' })
      const res = join(s, m as Extract<ClientMsg, { type: 'JOIN' }>, now, catalog)
      if ('error' in res) return send(ws, { type: 'ERROR', code: res.error })
      // A second tab or a reconnect replaces the player's old socket.
      for (const old of this.socketsOf(res.playerId)) old.close(4000, 'replaced')
      ws.serializeAttachment({ playerId: res.playerId } satisfies Attachment)
      return this.apply(res.state, res.out)
    }
    if (!me) return send(ws, { type: 'ERROR', code: 'join-first' })
    const res = message(s, me, m, now, catalog)
    await this.apply(res.state, res.out)
    for (const id of res.close ?? []) for (const k of this.socketsOf(id)) k.close(4001, 'kicked')
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.gone(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.gone(ws)
  }

  async alarm(): Promise<void> {
    const s = this.state
    if (!s) return
    const res = alarm(s, Date.now(), catalog)
    if (res.expired) {
      for (const ws of this.ctx.getWebSockets()) ws.close(1000, 'room expired')
      this.state = null
      await this.ctx.storage.deleteAlarm()
      await this.ctx.storage.deleteAll()
      return
    }
    await this.apply(res.state, res.out)
  }

  // --- plumbing ---------------------------------------------------------------

  private async gone(ws: WebSocket) {
    const s = this.state
    const id = (ws.deserializeAttachment() as Attachment | null)?.playerId
    if (!s || !id) return
    // Still connected through another socket (another tab): nothing changes.
    if (this.socketsOf(id).some((k) => k !== ws)) return
    const res = disconnect(s, id, Date.now(), catalog)
    await this.apply(res.state, res.out, ws)
  }

  private socketsOf(id: string): WebSocket[] {
    return this.ctx.getWebSockets().filter((k) => (k.deserializeAttachment() as Attachment | null)?.playerId === id && k.readyState === WebSocket.OPEN)
  }

  private async apply(state: RoomState, out: Out[], skip?: WebSocket) {
    if (state !== this.state) await this.save(state)
    if (!out.length) return
    const sockets = this.ctx.getWebSockets().filter((k) => k !== skip)
    for (const o of out) {
      const text = JSON.stringify(o.msg)
      for (const k of sockets) {
        const id = (k.deserializeAttachment() as Attachment | null)?.playerId
        if (id && (o.to === '*' || o.to === id)) trySend(k, text)
      }
    }
  }

  private async save(state: RoomState) {
    this.state = state
    await this.ctx.storage.put('state', state)
    await this.ctx.storage.setAlarm(nextAlarm(state))
  }
}

function trySend(ws: WebSocket, text: string) {
  try {
    ws.send(text)
  } catch {
    // The socket closed under us; its close handler deals with the seat.
  }
}

const send = (ws: WebSocket, msg: ServerMsg) => trySend(ws, JSON.stringify(msg))
