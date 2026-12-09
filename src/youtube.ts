// Plays 3 second clips from the official YouTube upload through the IFrame
// Player API. Audio is never downloaded or re-hosted. The player stays visible
// (at least 200x200, per YouTube's Required Minimum Functionality) while a
// clip plays.

/* Minimal typing for the parts of the IFrame API we use. */
interface YTPlayer {
  loadVideoById(opts: { videoId: string; startSeconds?: number; endSeconds?: number }): void
  pauseVideo(): void
  stopVideo(): void
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      width: number | string
      height: number | string
      playerVars: Record<string, number | string>
      events: {
        onReady?: () => void
        onStateChange?: (e: { data: number }) => void
        onError?: (e: { data: number }) => void
      }
    },
  ) => YTPlayer
}
declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

export const CLIP_SECONDS = 3
// Long enough to sit through a YouTube pre-roll ad, which plays in the visible
// dock before the clip. A shorter wait marked ad-led clips as unavailable.
const LOAD_TIMEOUT_MS = 30000
const UNAVAILABLE_PAUSE_MS = 1500

export type ClipStatus = 'idle' | 'loading' | 'playing' | 'unavailable'
export interface ClipState {
  key: string | null
  status: ClipStatus
}

interface Current {
  token: number
  key: string
  started: boolean
  onEnd?: () => void
}

export class ClipPlayer {
  private player: YTPlayer | null = null
  private ready: Promise<boolean>
  private token = 0
  private cur: Current | null = null
  private timers: number[] = []
  private listeners = new Set<(s: ClipState) => void>()
  state: ClipState = { key: null, status: 'idle' }

  constructor(mount: HTMLElement) {
    this.ready = new Promise<boolean>((resolve) => {
      const create = () => {
        const el = document.createElement('div')
        mount.appendChild(el)
        this.player = new window.YT!.Player(el, {
          width: 200,
          height: 200,
          playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1, fs: 0 },
          events: {
            onReady: () => resolve(true),
            onStateChange: (e) => this.onStateChange(e.data),
            onError: () => this.fail(),
          },
        })
      }
      if (window.YT?.Player) return create()
      const prev = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => {
        prev?.()
        create()
      }
      if (!document.querySelector('script[data-yt-api]')) {
        const s = document.createElement('script')
        s.src = 'https://www.youtube.com/iframe_api'
        s.dataset.ytApi = '1'
        s.onerror = () => resolve(false)
        document.head.appendChild(s)
      }
      window.setTimeout(() => resolve(false), 10000)
    })
  }

  subscribe(fn: (s: ClipState) => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private set(state: ClipState) {
    this.state = state
    this.listeners.forEach((fn) => fn(state))
  }

  private clearTimers() {
    this.timers.forEach((t) => window.clearTimeout(t))
    this.timers = []
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(window.setTimeout(fn, ms))
  }

  /**
   * Play a clip. Any clip already playing stops and its onEnd never fires.
   * onEnd fires when this clip finishes, or shortly after it turns out to be
   * unavailable, so the reveal keeps moving either way.
   */
  play(key: string, videoId: string | null, start: number, onEnd?: () => void, seconds = CLIP_SECONDS) {
    this.halt()
    const token = ++this.token
    this.cur = { token, key, started: false, onEnd }
    this.durationMs = seconds * 1000
    if (!videoId) return this.fail()
    this.set({ key, status: 'loading' })
    const go = (ok: boolean) => {
      if (this.cur?.token !== token) return
      if (!ok || !this.player) return this.fail()
      this.player.loadVideoById({ videoId, startSeconds: start, endSeconds: start + seconds + 1 })
      this.later(LOAD_TIMEOUT_MS, () => {
        if (this.cur?.token === token && !this.cur.started) this.fail()
      })
    }
    // Call synchronously when ready so the first tap counts as a user gesture.
    if (this.player) go(true)
    else void this.ready.then(go)
  }

  private durationMs = CLIP_SECONDS * 1000

  private onStateChange(s: number) {
    const cur = this.cur
    if (!cur) return
    if (s === 1 && !cur.started) {
      // PLAYING. `end` in playerVars is not frame-exact, so stop it ourselves.
      cur.started = true
      this.set({ key: cur.key, status: 'playing' })
      const token = cur.token
      this.later(this.durationMs, () => {
        if (this.cur?.token === token) this.finish()
      })
    } else if (s === 0 && cur.started) {
      this.finish()
    }
  }

  private fail() {
    const cur = this.cur
    if (!cur) return
    this.clearTimers()
    try {
      this.player?.stopVideo()
    } catch {
      /* ignore */
    }
    this.set({ key: cur.key, status: 'unavailable' })
    const token = cur.token
    this.later(UNAVAILABLE_PAUSE_MS, () => {
      if (this.cur?.token !== token) return
      this.cur = null
      this.set({ key: null, status: 'idle' })
      cur.onEnd?.()
    })
  }

  private finish() {
    const cur = this.cur
    this.halt()
    cur?.onEnd?.()
  }

  /** Stop without firing onEnd. */
  halt() {
    this.clearTimers()
    this.token++
    if (this.cur) {
      try {
        this.player?.pauseVideo()
      } catch {
        /* ignore */
      }
    }
    this.cur = null
    if (this.state.status !== 'idle') this.set({ key: null, status: 'idle' })
  }
}
