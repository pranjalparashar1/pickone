// The companion Worker `pickone`: the online rooms backend. The site itself is on Cloudflare Pages
// (pickonesong.pages.dev); this Worker also still serves the static build on workers.dev and in `npm run dev`.
//
//   GET  /api/status       -> { ok: true }
//   POST /api/rooms        -> { code } : a new private room
//   GET  /api/room/:code   -> WebSocket into that room (see worker/core.ts for the messages)
//
// Browsers may only call /api from the allowed origins (ALLOWED_ORIGINS in wrangler.jsonc), this Worker's own
// address, and localhost.
import { isRoomCode, newRoomCode } from './core'

export { GameRoom } from './room'

function allowedOrigin(origin: string | null, request: Request, env: Env): string | null {
  if (!origin) return null
  if (origin === new URL(request.url).origin) return origin
  if (env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).includes(origin)) return origin
  try {
    const { protocol, hostname } = new URL(origin)
    if (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1')) return origin
  } catch {
    // Not a URL: refused below.
  }
  return null
}

function json(body: unknown, status: number, origin: string | null): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  if (origin) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' })
  return new Response(JSON.stringify(body), { status, headers })
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)

    const origin = allowedOrigin(request.headers.get('Origin'), request, env)

    if (url.pathname === '/api/status' && request.method === 'GET') return json({ ok: true }, 200, origin)

    // Everything else needs an allowed origin, which browsers always send on POST and WebSocket requests.
    if (!origin) return new Response('Forbidden', { status: 403 })

    if (url.pathname === '/api/rooms') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } })
      }
      if (request.method !== 'POST') return json({ error: 'method' }, 405, origin)
      // A fresh code is almost always free (33 million codes); try a few in case it isn't.
      for (let i = 0; i < 5; i++) {
        const code = newRoomCode()
        if (await env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code)).init(code)) return json({ code }, 201, origin)
      }
      return json({ error: 'busy' }, 503, origin)
    }

    const m = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]+)$/)
    if (m) {
      const code = m[1].toUpperCase()
      if (!isRoomCode(code)) return new Response('No such room', { status: 404 })
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
      return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code)).fetch(request)
    }

    return json({ error: 'not-found' }, 404, origin)
  },
} satisfies ExportedHandler<Env>
