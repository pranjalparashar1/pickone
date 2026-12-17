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

const DEEZER_CACHE_MS = 4 * 60_000
const deezerCache = new Map<string, { previewUrl: string; at: number }>()

async function resolveDeezerUrl(id: string, forceFresh = false): Promise<{ previewUrl?: string; status: number; error?: string }> {
  if (!forceFresh) {
    const hit = deezerCache.get(id)
    if (hit && Date.now() - hit.at < DEEZER_CACHE_MS) return { previewUrl: hit.previewUrl, status: 200 }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, attempt * 250))
    try {
      const res = await fetch(`https://api.deezer.com/track/${id}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; pickone/1.0)' },
      })
      if (res.status === 429 || res.status >= 500) continue
      if (!res.ok) return { status: 502, error: 'upstream' }
      const data = (await res.json()) as { preview?: string; error?: { code?: number } }
      // Deezer returns HTTP 200 with { error: { code: 4 } } on QuotaException — retry it.
      if (data.error) {
        if (data.error.code === 4) continue
        return { status: 404, error: 'no-preview' }
      }
      const previewUrl = typeof data.preview === 'string' && data.preview.startsWith('https://') ? data.preview : null
      if (!previewUrl) return { status: 404, error: 'no-preview' }
      if (deezerCache.size > 500) deezerCache.clear()
      deezerCache.set(id, { previewUrl, at: Date.now() })
      return { previewUrl, status: 200 }
    } catch {
      // Transient network error: retry.
    }
  }
  return { status: 502, error: 'upstream' }
}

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

    const dzAudio = url.pathname.match(/^\/api\/preview\/deezer\/(\d{1,15})\/audio$/)
    if (dzAudio) {
      if (request.headers.get('Origin') && !origin) return new Response('Forbidden', { status: 403 })
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 })
      const range = request.headers.get('Range')
      const reqHeaders: Record<string, string> = { 'User-Agent': 'Mozilla/5.0 (compatible; pickone/1.0)' }
      if (range) reqHeaders.Range = range
      for (let retry = 0; retry < 2; retry++) {
        const resolved = await resolveDeezerUrl(dzAudio[1], retry > 0)
        if (!resolved.previewUrl) return new Response(resolved.error ?? 'unavailable', { status: resolved.status })
        try {
          const upstream = await fetch(resolved.previewUrl, { method: request.method, headers: reqHeaders })
          if (upstream.ok || upstream.status === 206) {
            const headers = new Headers()
            headers.set('Content-Type', upstream.headers.get('Content-Type') ?? 'audio/mpeg')
            headers.set('Accept-Ranges', upstream.headers.get('Accept-Ranges') ?? 'bytes')
            headers.set('Cache-Control', 'public, max-age=300')
            const cl = upstream.headers.get('Content-Length')
            if (cl) headers.set('Content-Length', cl)
            const cr = upstream.headers.get('Content-Range')
            if (cr) headers.set('Content-Range', cr)
            if (origin) {
              headers.set('Access-Control-Allow-Origin', origin)
              headers.set('Vary', 'Origin')
            }
            return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers })
          }
          deezerCache.delete(dzAudio[1])
        } catch {
          deezerCache.delete(dzAudio[1])
        }
      }
      return new Response('upstream', { status: 502 })
    }

    const dz = url.pathname.match(/^\/api\/preview\/deezer\/(\d{1,15})$/)
    if (dz) {
      if (request.headers.get('Origin') && !origin) return new Response('Forbidden', { status: 403 })
      if (request.method !== 'GET') return json({ error: 'method' }, 405, origin)
      const resolved = await resolveDeezerUrl(dz[1])
      if (!resolved.previewUrl) return json({ error: resolved.error ?? 'upstream' }, resolved.status, origin)
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }
      if (origin) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' })
      return new Response(JSON.stringify({ previewUrl: resolved.previewUrl }), { status: 200, headers })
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

    return json({ error: 'not-found' }, 404, origin)
  },
} satisfies ExportedHandler<Env>
