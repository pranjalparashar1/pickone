// Matchmaker: global singleton Durable Object (`idFromName('global-h2h')`) for random head-to-head play.
// Uses WebSocket Hibernation so an idle queue costs nothing; live queue state lives on the open sockets'
// attachments so disconnected players can never linger as ghost waiters.
import { DurableObject } from 'cloudflare:workers'
import { newRoomCode } from './core'
import { type QueueEntry, enqueue, normalizeEntry } from './matchmaker-core'

interface Attachment {
  id: string
  entry: QueueEntry | null
}

type MatchClientMsg = { type: 'QUEUE'; clientId: string; name: string; cat: number } | { type: 'CANCEL' }

export type MatchServerMsg =
  | { type: 'WAITING'; waiting: number }
  | { type: 'MATCHED'; code: string; reconnectToken: string }
  | { type: 'ERROR'; code: string }

function newSocketId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function trySend(ws: WebSocket, msg: MatchServerMsg) {
  try {
    ws.send(JSON.stringify(msg))
  } catch {
    // Socket already closed.
  }
}

export class Matchmaker extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  /** Number of players currently waiting for a random opponent (used by /api/status). */
  waitingCount(): number {
    return this.activeEntries().length
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ id: newSocketId(), entry: null } satisfies Attachment)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 1024) return trySend(ws, { type: 'ERROR', code: 'bad-message' })
    let m: MatchClientMsg
    try {
      m = JSON.parse(raw) as MatchClientMsg
    } catch {
      return trySend(ws, { type: 'ERROR', code: 'bad-message' })
    }
    const att = ws.deserializeAttachment() as Attachment | null
    if (!att) return

    if (m.type === 'CANCEL') {
      ws.serializeAttachment({ id: att.id, entry: null } satisfies Attachment)
      ws.close(1000, 'cancelled')
      return
    }

    if (m.type !== 'QUEUE') return trySend(ws, { type: 'ERROR', code: 'bad-type' })

    const entry = normalizeEntry(att.id, m, Date.now())
    if (!entry) return trySend(ws, { type: 'ERROR', code: 'bad-client' })

    const active = this.activeEntries().filter((x) => x.ws !== ws)
    const res = enqueue(
      active.map((x) => x.entry),
      entry,
    )

    if (res.replacedId) {
      for (const x of active) {
        if (x.entry.id === res.replacedId) {
          x.ws.serializeAttachment({ id: x.entry.id, entry: null } satisfies Attachment)
          x.ws.close(4000, 'replaced')
        }
      }
    }

    if (!res.pair) {
      ws.serializeAttachment({ id: att.id, entry } satisfies Attachment)
      trySend(ws, { type: 'WAITING', waiting: res.queue.length })
      return
    }

    const [first, second] = res.pair
    const firstWs = active.find((x) => x.entry.id === first.id)?.ws
    if (!firstWs || firstWs.readyState !== WebSocket.OPEN) {
      // The earlier waiter disappeared right as we paired; keep the new player waiting.
      ws.serializeAttachment({ id: att.id, entry } satisfies Attachment)
      trySend(ws, { type: 'WAITING', waiting: 1 })
      return
    }

    // Reserve both sockets out of the queue immediately so concurrent messages can't double-pair them.
    firstWs.serializeAttachment({ id: first.id, entry: null } satisfies Attachment)
    ws.serializeAttachment({ id: att.id, entry: null } satisfies Attachment)

    // Create a fresh H2H room pre-seated with both players and already in Round 1.
    for (let i = 0; i < 5; i++) {
      const code = newRoomCode()
      const tokens = await this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(code)).initMatch(code, [
        { clientId: first.clientId, name: first.name, cat: first.cat },
        { clientId: second.clientId, name: second.name, cat: second.cat },
      ])
      if (tokens) {
        trySend(firstWs, { type: 'MATCHED', code, reconnectToken: tokens[first.clientId] })
        trySend(ws, { type: 'MATCHED', code, reconnectToken: tokens[second.clientId] })
        firstWs.close(1000, 'matched')
        ws.close(1000, 'matched')
        return
      }
    }

    trySend(firstWs, { type: 'ERROR', code: 'busy' })
    trySend(ws, { type: 'ERROR', code: 'busy' })
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null
    if (att) ws.serializeAttachment({ id: att.id, entry: null } satisfies Attachment)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null
    if (att) ws.serializeAttachment({ id: att.id, entry: null } satisfies Attachment)
  }

  private activeEntries(): { ws: WebSocket; entry: QueueEntry }[] {
    const out: { ws: WebSocket; entry: QueueEntry }[] = []
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue
      const att = ws.deserializeAttachment() as Attachment | null
      if (att?.entry) out.push({ ws, entry: att.entry })
    }
    return out
  }
}
