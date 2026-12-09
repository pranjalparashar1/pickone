// Plays 3 second clips from the official YouTube upload through the IFrame
// Player API. Audio is never downloaded or re-hosted. The player stays visible
// (at least 200x200, per YouTube's Required Minimum Functionality) while a
// clip plays.
//
// Two players take turns: while one plays a clip, the other loads the next
// card's clip muted and parks it at the clip start, so the next reveal plays
// at once instead of waiting 1-3 s for a cold load and seek.

/* Minimal typing for the parts of the IFrame API we use. */
interface YTPlayer {
  loadVideoById(opts: { videoId: string; startSeconds?: number; endSeconds?: number }): void
  playVideo(): void
  pauseVideo(): void
  stopVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  mute(): void
  unMute(): void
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
const LOAD_TIMEOUT_MS = 7000
const UNAVAILABLE_PAUSE_MS = 1500
const PLAYING = 1
const ENDED = 0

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

/** One YouTube player and the clip it holds. */
interface Slot {
  el: HTMLElement
  player: YTPlayer | null
  ready: boolean
  /** Clip loaded (or loading) in this player. */
  key: string | null
  start: number
  /** Loaded muted, paused at `start`, ready to play instantly. */
  parked: boolean
  failed: boolean
}

function loadApi(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.YT?.Player) return resolve(true)
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      resolve(true)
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

export class ClipPlayer {
  private slots: Slot[] = []
  private active: Slot | null = null
  private ready: Promise<boolean>
  private token = 0
  private cur: Current | null = null
  private timers: number[] = []
  private listeners = new Set<(s: ClipState) => void>()
  private durationMs = CLIP_SECONDS * 1000
  state: ClipState = { key: null, status: 'idle' }

  constructor(mount: HTMLElement) {
    for (let i = 0; i < 2; i++) {
      const el = document.createElement('div')
      el.className = 'yt-slot'
      mount.appendChild(el)
      this.slots.push({ el, player: null, ready: false, key: null, start: 0, parked: false, failed: false })
    }
    this.ready = loadApi().then(
      (ok) =>
        ok &&
        new Promise<boolean>((resolve) => {
          for (const slot of this.slots) this.create(slot, slot === this.slots[0] ? resolve : undefined)
          window.setTimeout(() => resolve(false), 10000)
        }),
    )
  }

  private create(slot: Slot, onReady?: (ok: boolean) => void) {
    const inner = document.createElement('div')
    slot.el.appendChild(inner)
    slot.player = new window.YT!.Player(inner, {
      width: 200,
      height: 200,
      playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1, fs: 0 },
      events: {
        onReady: () => {
          slot.ready = true
          onReady?.(true)
        },
        onStateChange: (e) => this.onStateChange(slot, e.data),
        onError: () => {
          slot.failed = true
          slot.parked = false
          if (slot === this.active && this.cur) this.fail()
        },
      },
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

  private show(slot: Slot) {
    this.active = slot
    for (const s of this.slots) s.el.classList.toggle('on', s === slot)
  }

  /**
   * Load a clip muted in the idle player and park it at its start, so a later
   * play() of the same key starts at once. Safe to call at any time.
   */
  preload(key: string, videoId: string | null, start: number) {
    if (!videoId || this.slots.some((s) => s.key === key && !s.failed)) return
    const slot = this.slots.find((s) => s !== this.active && s.ready)
    if (!slot?.player) return
    slot.key = key
    slot.start = start
    slot.parked = false
    slot.failed = false
    try {
      slot.player.mute()
      slot.player.loadVideoById({ videoId, startSeconds: start })
    } catch {
      slot.key = null
    }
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
      const warm = this.slots.find((s) => s.key === key && !s.failed && s.player && s.ready)
      if (warm) {
        // Preloaded (or still loading muted): unmute and play from the clip start.
        this.show(warm)
        const p = warm.player!
        p.unMute()
        if (warm.parked) {
          p.seekTo(start, true)
          p.playVideo()
        }
        // If it is still loading, onStateChange picks it up when it starts.
      } else {
        const slot = this.slots.find((s) => s === this.active && s.ready) ?? this.slots.find((s) => s.ready)
        if (!ok || !slot?.player) return this.fail()
        this.show(slot)
        slot.key = key
        slot.start = start
        slot.parked = false
        slot.failed = false
        slot.player.unMute()
        slot.player.loadVideoById({ videoId, startSeconds: start })
      }
      this.later(LOAD_TIMEOUT_MS, () => {
        if (this.cur?.token === token && !this.cur.started) this.fail()
      })
    }
    // Call synchronously when ready so the first tap counts as a user gesture.
    if (this.slots[0].ready) go(true)
    else void this.ready.then(go)
  }

  private onStateChange(slot: Slot, s: number) {
    const cur = this.cur
    if (slot === this.active && cur && slot.key === cur.key) {
      if (s === PLAYING && !cur.started) {
        // `end` is not frame-exact, so stop it ourselves.
        cur.started = true
        slot.parked = false
        this.set({ key: cur.key, status: 'playing' })
        const token = cur.token
        this.later(this.durationMs, () => {
          if (this.cur?.token === token) this.finish()
        })
      } else if (s === ENDED && cur.started) {
        this.finish()
      }
      return
    }
    // A preloading player has started: pause it at the clip start, muted.
    if (s === PLAYING && slot.key && !slot.parked) {
      slot.player?.pauseVideo()
      slot.player?.seekTo(slot.start, true)
      slot.parked = true
    }
  }

  private fail() {
    const cur = this.cur
    if (!cur) return
    this.clearTimers()
    try {
      this.active?.player?.stopVideo()
    } catch {
      /* ignore */
    }
    if (this.active) {
      this.active.key = null
      this.active.parked = false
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

  /** Stop without firing onEnd. The stopped clip stays parked for an instant replay. */
  halt() {
    this.clearTimers()
    this.token++
    const a = this.active
    if (this.cur && a?.player) {
      try {
        a.player.pauseVideo()
        if (a.key) {
          a.player.seekTo(a.start, true)
          a.parked = true
        }
      } catch {
        /* ignore */
      }
    }
    this.cur = null
    if (this.state.status !== 'idle') this.set({ key: null, status: 'idle' })
  }
}
