// Playback log for testing on a phone: open the site with ?debug in the address. It only watches the
// YouTube players (wraps their methods from outside, youtube.ts is untouched) and lists, per clip, what
// was asked of the player and what it reported, with times, in a small panel. Nothing changes otherwise.

type YTLike = Record<string, (...a: unknown[]) => unknown> & {
  addEventListener(ev: string, fn: (e: { data: number }) => void): void
  getVideoUrl?: () => string
}
const STATE: Record<number, string> = { [-1]: 'unstarted', 0: 'ended', 1: 'PLAYING', 2: 'paused', 3: 'buffering', 5: 'cued' }

export function startDebug() {
  const panel = document.createElement('pre')
  panel.style.cssText =
    'position:fixed;left:0;right:0;bottom:0;max-height:38vh;overflow:auto;margin:0;padding:6px 8px;z-index:99;' +
    'background:rgba(0,0,0,.85);color:#9f9;font:10px/1.35 ui-monospace,monospace;white-space:pre-wrap;pointer-events:auto'
  document.body.appendChild(panel)
  const t0 = performance.now()
  const lines: string[] = []
  const log = (s: string) => {
    lines.push(`${((performance.now() - t0) / 1000).toFixed(2)} ${s}`)
    if (lines.length > 300) lines.shift()
    panel.textContent = lines.join('\n')
    panel.scrollTop = panel.scrollHeight
  }
  log(`debug on · ${navigator.userAgent.replace(/^Mozilla\/5.0 /, '').slice(0, 90)}`)

  const seen = new Set<string>()
  const ids: Record<string, string> = {}
  window.setInterval(() => {
    const YT = (window as unknown as { YT?: { get?: (id: string) => YTLike | undefined } }).YT
    if (!YT?.get) return
    document.querySelectorAll<HTMLIFrameElement>('.yt-slot iframe').forEach((f) => {
      if (seen.has(f.id)) return
      const p = YT.get!(f.id)
      if (!p || typeof p.playVideo !== 'function') return
      seen.add(f.id)
      const name = 'P' + seen.size
      let asked = 0
      for (const m of ['cueVideoById', 'loadVideoById', 'playVideo', 'seekTo', 'pauseVideo', 'stopVideo']) {
        const orig = p[m].bind(p)
        p[m] = (...a: unknown[]) => {
          const arg = a[0] as { videoId?: string; startSeconds?: number } | number | undefined
          if (typeof arg === 'object' && arg?.videoId) ids[name] = arg.videoId
          if (m === 'playVideo' || m === 'loadVideoById') asked = performance.now()
          const what = typeof arg === 'object' ? `${arg.videoId}@${arg.startSeconds}` : arg ?? ''
          log(`${name} ${m === 'loadVideoById' ? 'LOAD (fresh)' : m} ${what}`)
          return orig(...a)
        }
      }
      p.addEventListener('onStateChange', (e) => {
        const wait = e.data === 1 && asked ? ` after ${((performance.now() - asked) / 1000).toFixed(2)}s` : ''
        if (e.data === 1) asked = 0
        log(`${name}   → ${STATE[e.data] ?? e.data}${wait}`)
      })
      p.addEventListener('onError', (e) => log(`${name}   → error ${e.data}`))
      log(`${name} ready`)
    })
  }, 250)
}
