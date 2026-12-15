// The companion Worker `pickone`: the online rooms backend. The site itself is on Cloudflare Pages
// (pickonesong.pages.dev); this Worker also still serves the static build on workers.dev and in `npm run dev`.
//
//   GET  /api/status       -> { ok: true }
//   POST /api/rooms        -> { code } : a new private room
//   GET  /api/room/:code   -> WebSocket into that room (see worker/core.ts for the messages)
//   GET  /api/preview/deezer/:id -> { previewUrl } : fresh 30s MP3 preview from Deezer (cached 5m)
//
// Browsers may only call /api from the allowed origins (ALLOWED_ORIGINS in wrangler.jsonc), this Worker's own
// address, and localhost.
import { isRoomCode, newRoomCode } from './core'

export { GameRoom } from './room'
export { Matchmaker } from './matchmaker'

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

    if (url.pathname === '/api/status' && request.method === 'GET') {
      let waiting = 0
      try {
        waiting = await env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global-h2h')).waitingCount()
      } catch {
        // Ignore if Matchmaker is temporarily unavailable.
      }
      return json({ ok: true, waiting }, 200, origin)
    }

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

    if (url.pathname === '/api/matchmake') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
      return env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global-h2h')).fetch(request)
    }

    const m = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]+)$/)
    if (m) {
      const code = m[1].toUpperCase()
      if (!isRoomCode(code)) return new Response('No such room', { status: 404 })
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
      return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code)).fetch(request)
    }

    const dz = url.pathname.match(/^\/api\/preview\/deezer\/(\d{1,15})$/)
    if (dz) {
      if (request.method !== 'GET') return json({ error: 'method' }, 405, origin)
      try {
        const res = await fetch(`https://api.deezer.com/track/${dz[1]}`, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; pickone/1.0)' } })
        if (!res.ok) return json({ error: 'upstream' }, 502, origin)
        const data = (await res.json()) as { preview?: string }
        const previewUrl = typeof data.preview === 'string' && data.preview.startsWith('https://') ? data.preview : null
        if (!previewUrl) return json({ error: 'no-preview' }, 404, origin)
        const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }
        if (origin) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' })
        return new Response(JSON.stringify({ previewUrl }), { status: 200, headers })
      } catch {
        return json({ error: 'upstream' }, 502, origin)
      }
    }

    return json({ error: 'not-found' }, 404, origin)
  },
} satisfies ExportedHandler<Env>
