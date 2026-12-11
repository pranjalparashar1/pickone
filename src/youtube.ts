// Plays short clips from the canonical YouTube upload through the IFrame
// Player API. Audio is never downloaded or re-hosted.
//
// YouTube's terms in practice:
// - A player that plays (including any ad) is always on screen and at least
//   200x200 (Required Minimum Functionality). Here it sits exactly on the
//   artwork of the card that is playing, so it reads as the card coming alive
//   instead of a pop-up.
// - Nothing ever plays hidden or muted. To make the next clip start faster,
//   the spare player only *cues* the next video (loads its metadata, shows a
//   still) while parked off screen. Cueing plays nothing and shows no ad; it
//   only plays once it has been moved onto its card.

/* Minimal typing for the parts of the IFrame API we use. */
interface YTPlayer {
  loadVideoById(opts: { videoId: string; startSeconds?: number; endSeconds?: number }): void
  cueVideoById(opts: { videoId: string; startSeconds?: number; endSeconds?: number }): void
  playVideo(): void
  pauseVideo(): void
  stopVideo(): void
  getIframe(): HTMLIFrameElement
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

export const CLIP_SECONDS = 7
// Long enough to sit through a YouTube pre-roll ad, which plays on the card
// before the clip. A shorter wait marked ad-led clips as unavailable.
const LOAD_TIMEOUT_MS = 30000
const UNAVAILABLE_PAUSE_MS = 1200
const MIN_SIZE = 200

export type ClipStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'unavailable'
export interface ClipState {
  key: string | null
  status: ClipStatus
}

/** One clip request: which card it belongs to and what to play. */
export interface Clip {
  key: string
  videoId: string | null
  start: number
  seconds?: number
}

interface Current {
  token: number
  key: string
  slot: Slot
  started: boolean
  /** ms of the clip still to play; the timer only runs while YouTube says PLAYING. */
  remaining: number
  since: number
  onEnd?: () => void
}

interface Slot {
  player: YTPlayer | null
  ready: boolean
  wrap: HTMLDivElement
  /** key of the clip cued in this player and not yet played. */
  cued: string | null
}

const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }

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
  private api: Promise<boolean>
  private token = 0
  private cur: Current | null = null
  private timers: number[] = []
  private listeners = new Set<(s: ClipState) => void>()
  private raf = 0
  state: ClipState = { key: null, status: 'idle' }

  /**
   * layer: a positioned element the players live in (they are moved over a
   * card with left/top, never re-parented, so the iframe never reloads).
   * anchorFor: finds the artwork element of a card by its key.
   */
  private layer: HTMLElement
  private anchorFor: (key: string) => HTMLElement | null

  constructor(layer: HTMLElement, anchorFor: (key: string) => HTMLElement | null) {
    this.layer = layer
    this.anchorFor = anchorFor
    this.api = loadApi()
    for (let i = 0; i < 2; i++) {
      const wrap = document.createElement('div')
      wrap.className = 'yt-slot'
      const el = document.createElement('div')
      wrap.appendChild(el)
      layer.appendChild(wrap)
      const slot: Slot = { player: null, ready: false, wrap, cued: null }
      this.slots.push(slot)
      void this.api.then((ok) => {
        if (!ok) return
        slot.player = new window.YT!.Player(el, {
          width: '100%',
          height: '100%',
          playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3 },
          events: {
            onReady: () => {
              slot.ready = true
              this.flushPrepare()
            },
            onStateChange: (e) => this.onStateChange(slot, e.data),
            onError: () => {
              if (this.cur?.slot === slot) this.fail()
              else slot.cued = null
            },
          },
        })
      })
    }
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

  // --- placement --------------------------------------------------------

  /** Keep the active player glued to its card while a clip is on. */
  private track = () => {
    const cur = this.cur
    if (!cur) return
    const a = this.anchorFor(cur.key)
    const w = cur.slot.wrap
    if (a) {
      const L = this.layer.getBoundingClientRect()
      const r = a.getBoundingClientRect()
      // Measure the untransformed box so flip/scale animations don't shrink the player.
      const width = Math.max(MIN_SIZE, a.offsetWidth)
      const height = Math.max(MIN_SIZE, a.offsetHeight)
      const cx = r.left + r.width / 2 - L.left - width / 2
      // Phones: a card can be narrower than the player; keep it on screen.
      const x = Math.round(Math.min(Math.max(cx, 4), this.layer.clientWidth - width - 4))
      const y = Math.round(r.top + r.height / 2 - L.top - height / 2)
      const t = `translate(${x}px, ${y}px)`
      if (w.style.transform !== t) w.style.transform = t
      if (w.style.width !== width + 'px') w.style.width = width + 'px'
      if (w.style.height !== height + 'px') w.style.height = height + 'px'
      w.classList.add('on')
    } else {
      // Its card is gone: never let it play out of sight.
      w.classList.remove('on')
      if (this.state.status === 'playing') this.pause()
    }
    this.raf = requestAnimationFrame(this.track)
  }

  private park(slot: Slot) {
    slot.wrap.classList.remove('on')
    slot.wrap.style.transform = ''
  }

  // --- pre-warming ------------------------------------------------------

  private pending: Clip | null = null

  /**
   * Cue the clip that will most likely play next in the spare player, so it
   * starts without a fresh metadata round trip. Plays nothing.
   */
  prepare(clip: Clip | null) {
    this.pending = clip
    this.flushPrepare()
  }

  private flushPrepare() {
    const clip = this.pending
    if (!clip?.videoId) return
    if (this.cur?.key === clip.key) return
    const spare = this.slots.find((s) => s !== this.cur?.slot && s.ready)
    if (!spare || spare.cued === clip.key) return
    spare.cued = clip.key
    try {
      spare.player!.cueVideoById({ videoId: clip.videoId, startSeconds: clip.start })
    } catch {
      spare.cued = null
    }
  }

  // --- playback ---------------------------------------------------------

  /**
   * Play a clip on its card. Any clip already playing stops and its onEnd
   * never fires. onEnd fires when this clip finishes, or shortly after it
   * turns out to be unavailable, so the reveal keeps moving either way.
   */
  play(clip: Clip, onEnd?: () => void) {
    const prev = this.cur?.slot
    this.halt()
    const token = ++this.token
    const ms = (clip.seconds ?? CLIP_SECONDS) * 1000
    // Prefer the player that already has this clip cued, else the one not just used.
    const slot =
      this.slots.find((s) => s.ready && s.cued === clip.key) ??
      this.slots.find((s) => s !== prev && s.ready) ??
      this.slots.find((s) => s.ready) ??
      this.slots[0]
    this.cur = { token, key: clip.key, slot, started: false, remaining: ms, since: 0, onEnd }
    if (!clip.videoId) return this.fail()
    this.set({ key: clip.key, status: 'loading' })
    cancelAnimationFrame(this.raf)
    this.track()
    const go = () => {
      if (this.cur?.token !== token) return
      if (!slot.player || !slot.ready) return this.fail()
      if (slot.cued === clip.key) slot.player.playVideo()
      else slot.player.loadVideoById({ videoId: clip.videoId!, startSeconds: clip.start, endSeconds: clip.start + ms / 1000 + 1 })
      slot.cued = null
      this.later(LOAD_TIMEOUT_MS, () => {
        if (this.cur?.token === token && !this.cur.started) this.fail()
      })
    }
    // Call synchronously when ready so the first tap counts as a user gesture.
    if (slot.ready) go()
    else void this.api.then((ok) => (ok ? this.whenReady(slot, token, go) : this.fail()))
  }

  private whenReady(slot: Slot, token: number, go: () => void) {
    if (this.cur?.token !== token) return
    if (slot.ready) return go()
    window.setTimeout(() => this.whenReady(slot, token, go), 100)
  }

  /** Pause the current clip; its countdown (and any auto-advance) waits too. */
  pause() {
    const cur = this.cur
    if (!cur || this.state.status === 'paused') return
    try {
      cur.slot.player?.pauseVideo()
    } catch {
      /* ignore */
    }
    this.onPaused(cur)
  }

  resume() {
    const cur = this.cur
    if (!cur || this.state.status !== 'paused') return
    cur.slot.player?.playVideo()
  }

  private onPaused(cur: Current) {
    if (cur.since) cur.remaining -= performance.now() - cur.since
    cur.since = 0
    this.clearTimers()
    if (cur.started) this.set({ key: cur.key, status: 'paused' })
  }

  private onStateChange(slot: Slot, s: number) {
    const cur = this.cur
    if (!cur || cur.slot !== slot) {
      // Never let a player that isn't on a card play.
      if (s === YT_STATE.PLAYING || s === YT_STATE.BUFFERING) slot.player?.pauseVideo()
      return
    }
    if (s === YT_STATE.PLAYING) {
      cur.started = true
      this.clearTimers()
      cur.since = performance.now()
      this.set({ key: cur.key, status: 'playing' })
      const token = cur.token
      // `endSeconds` is not frame-exact, so stop it ourselves.
      this.later(Math.max(0, cur.remaining), () => {
        if (this.cur?.token === token) this.finish()
      })
    } else if (s === YT_STATE.PAUSED || (s === YT_STATE.BUFFERING && cur.started)) {
      if (s === YT_STATE.PAUSED) this.onPaused(cur)
      else if (cur.since) {
        cur.remaining -= performance.now() - cur.since
        cur.since = 0
        this.clearTimers()
      }
    } else if (s === YT_STATE.ENDED && cur.started) {
      this.finish()
    }
  }

  private fail() {
    const cur = this.cur
    if (!cur) return
    this.clearTimers()
    try {
      cur.slot.player?.stopVideo()
    } catch {
      /* ignore */
    }
    cancelAnimationFrame(this.raf)
    this.park(cur.slot)
    this.set({ key: cur.key, status: 'unavailable' })
    const token = cur.token
    this.later(UNAVAILABLE_PAUSE_MS, () => {
      if (this.cur?.token !== token) return
      this.cur = null
      this.set({ key: null, status: 'idle' })
      cur.onEnd?.()
      this.flushPrepare()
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
    cancelAnimationFrame(this.raf)
    const cur = this.cur
    this.cur = null
    if (cur) {
      try {
        cur.slot.player?.pauseVideo()
      } catch {
        /* ignore */
      }
      this.park(cur.slot)
    }
    if (this.state.status !== 'idle') this.set({ key: null, status: 'idle' })
    this.flushPrepare()
  }
}
