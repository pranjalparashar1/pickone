// Cloudflare Pages Function: same-origin Deezer 30s MP3 stream proxy on pickonesong.pages.dev.
// Eliminates any workers.dev ISP dependency and forwards HTTP Range requests cleanly for seeking.
const DEEZER_CACHE_MS = 4 * 60_000
const cache = new Map()

async function resolvePreviewUrl(id, forceFresh = false) {
  if (!forceFresh) {
    const hit = cache.get(id)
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
      const data = await res.json()
      if (data && data.error) {
        if (data.error.code === 4) continue
        return { status: 404, error: 'no-preview' }
      }
      const previewUrl = typeof data?.preview === 'string' && data.preview.startsWith('https://') ? data.preview : null
      if (!previewUrl) return { status: 404, error: 'no-preview' }
      if (cache.size > 500) cache.clear()
      cache.set(id, { previewUrl, at: Date.now() })
      return { previewUrl, status: 200 }
    } catch {
      // Transient network error: retry.
    }
  }
  return { status: 502, error: 'upstream' }
}

export async function onRequest(context) {
  const { request, params } = context
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 })
  }
  const id = String(params?.id ?? '')
  if (!/^\d{1,15}$/.test(id)) return new Response('Bad Request', { status: 400 })

  const range = request.headers.get('Range')
  const reqHeaders = { 'User-Agent': 'Mozilla/5.0 (compatible; pickone/1.0)' }
  if (range) reqHeaders.Range = range

  for (let retry = 0; retry < 2; retry++) {
    const resolved = await resolvePreviewUrl(id, retry > 0)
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
        const colo = request.cf?.colo
        if (colo) headers.set('X-Pickone-Colo', String(colo))
        return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers })
      }
      cache.delete(id)
    } catch {
      cache.delete(id)
    }
  }
  return new Response('upstream', { status: 502 })
}
