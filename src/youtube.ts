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
  seekTo(seconds: number, allowSeekAhead: boolean): void
  setVolume(volume: number): void
  pauseVideo(): void
  stopVideo(): void
  getIframe(): HTMLIFrameElement
  getPlayerState(): number
  isMuted(): boolean
  unMute?(): void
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
/** Clips that play by themselves (reveal chain, the answer's winner) fade out over their last half second. */
export const FADE_MS = 500
// Long enough to sit through a YouTube pre-roll ad, which plays on the card
// before the clip. A shorter wait marked ad-led clips as unavailable.
const LOAD_TIMEOUT_MS = 30000
const UNAVAILABLE_PAUSE_MS = 1200
const MIN_SIZE = 200
const CUE_GRACE_MS = 900
// A clip that hasn't started this long after the play request, with YouTube sitting unstarted, cued or
// paused (not loading, not in an ad), was refused by the browser's autoplay policy. Phones and Safari
// refuse sound that no tap started, so the first clip after the 3-2-1 countdown can be refused there.
const BLOCK_CHECK_MS = 4000
// Players kept alive: one on screen, one cueing the next clip, the rest holding
// recently played clips paused so a replay is a seek, not a fresh load.
const MAX_SLOTS = 5

/** blocked: the browser refused to start it without a tap (autoplay policy); a tap on the card or Play starts it. */
export type ClipStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'unavailable' | 'blocked'
export interface ClipState {
  key: string | null
  status: ClipStatus
  /** In its closing fade: the player and its sound are going away. */
  fading?: boolean
}

/** One clip request: which card it belongs to and what to play. */
export interface Clip {
  key: string
  videoId: string | null
  start: number
  seconds?: number
  /** Fade sound and picture out over the last FADE_MS (no fade-in). */
  fade?: boolean
}

interface Current {
  token: number
  key: string
  slot: Slot
  started: boolean
  /** YouTube reported BUFFERING or PLAYING (an ad counts), so the start request took. */
  moving?: boolean
  /** ms of the clip still to play; the timer only runs while YouTube says PLAYING. */
  remaining: number
  since: number
  fade: boolean
  fading?: boolean
  onEnd?: () => void
}

interface Slot {
  player: YTPlayer | null
  ready: boolean
  wrap: HTMLDivElement
  /** key of the clip cued in this player and not yet played. */
  cued: string | null
  /** key of a clip that already played here and sits paused, buffered, ready to replay. */
  held: string | null
  used: number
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
    this.addSlot()
    this.addSlot()
  }

  private volume = 100

  setVolume(v: number) {
    this.volume = v
    // A clip in its closing fade keeps ramping down from where it is.
    for (const s of this.slots) if (s.ready && !(this.cur?.fading && this.cur.slot === s)) s.player!.setVolume(v)
  }

  private addSlot(): Slot {
    const wrap = document.createElement('div')
    wrap.className = 'yt-slot'
    const el = document.createElement('div')
    wrap.appendChild(el)
    this.layer.appendChild(wrap)
    const slot: Slot = { player: null, ready: false, wrap, cued: null, held: null, used: 0 }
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
            slot.player!.setVolume(this.volume)
            this.flushPrepare()
          },
          onStateChange: (e) => this.onStateChange(slot, e.data),
          onError: () => {
            if (this.cur?.slot === slot) this.fail()
            else slot.cued = slot.held = null
          },
        },
      })
    })
    return slot
  }

  /** A player for new work: an empty one, else a new one, else the least recently used. */
  private pickSlot(exclude?: Slot): Slot {
    const others = this.slots.filter((s) => s !== exclude && s !== this.cur?.slot)
    const empty = others.find((s) => s.ready && !s.cued && !s.held)
    if (empty) return empty
    if (this.slots.length < MAX_SLOTS) return this.addSlot()
    const pool = others.filter((s) => !s.cued).length ? others.filter((s) => !s.cued) : others
    return pool.reduce((a, b) => (b.used < a.used ? b : a))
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
      // Normally the art is at least as tall as the player. On short phones it can be shorter: then the
      // player grows upward from the art's bottom edge (so the card's own title stays visible), kept on screen.
      const cy = height > a.offsetHeight + 1 ? r.bottom - L.top - height : r.top + r.height / 2 - L.top - height / 2
      const y = Math.round(Math.min(Math.max(cy, 0), this.layer.clientHeight - height))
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
    slot.wrap.classList.remove('on', 'fading')
    slot.wrap.style.transitionDuration = ''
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
    // Already cued somewhere: don't cue it a second time into the player that
    // just stopped (v1.2 bug: that player's own PAUSED event then cancelled the
    // next clip's timers and the reveal stalled).
    if (this.slots.some((s) => s.cued === clip.key || s.held === clip.key)) return
    const spare = this.pickSlot()
    if (!spare.ready) return // flushes again once it is ready
    spare.cued = clip.key
    spare.held = null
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
    this.halt(false)
    const token = ++this.token
    const ms = (clip.seconds ?? CLIP_SECONDS) * 1000
    // Prefer a player that holds this clip (replay) or has it cued, else a free one.
    const slot =
      this.slots.find((s) => s.ready && s.held === clip.key) ??
      this.slots.find((s) => s.ready && s.cued === clip.key) ??
      this.pickSlot(prev)
    slot.used = performance.now()
    this.cur = { token, key: clip.key, slot, started: false, remaining: ms, since: 0, fade: !!clip.fade, onEnd }
    if (!clip.videoId) return this.fail()
    this.set({ key: clip.key, status: 'loading' })
    cancelAnimationFrame(this.raf)
    this.track()
    const go = () => {
      if (this.cur?.token !== token) return
      if (!slot.player || !slot.ready) return this.fail()
      // No endSeconds: the timer stops the clip, and a held video must stay replayable past it.
      const load = () => slot.player!.loadVideoById({ videoId: clip.videoId!, startSeconds: clip.start })
      const warm = slot.held === clip.key || slot.cued === clip.key
      if (slot.held === clip.key) slot.player.seekTo(clip.start, true)
      if (warm) {
        // Fast path: the clip is already cued. Browsers may refuse playVideo()
        // on a cued player without a tap inside it (v1.2 bug: the card showed
        // YouTube's big play button and the reveal stalled). If it hasn't
        // started moving soon, fall back to a plain load, which autoplays.
        slot.player.playVideo()
        this.later(CUE_GRACE_MS, () => {
          if (this.cur?.token === token && !this.cur.moving) load()
        })
      } else load()
      slot.cued = slot.held = null
      this.later(LOAD_TIMEOUT_MS, () => {
        if (this.cur?.token === token && !this.cur.started) this.fail()
      })
      this.later(BLOCK_CHECK_MS, () => {
        if (this.cur?.token !== token || this.cur.started) return
        let st = YT_STATE.BUFFERING
        try {
          st = slot.player!.getPlayerState()
        } catch {
          /* ignore */
        }
        if (st === -1 || st === YT_STATE.CUED || st === YT_STATE.PAUSED) this.blocked()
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
    // Nothing to hold yet (still loading or in an ad): just stop.
    if (!cur.started) return this.halt()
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

  /**
   * Closing fade: picture and sound go from full to nothing over what is left
   * of the clip (FADE_MS, or less after a late resume). Nothing fades in.
   */
  private startFade(cur: Current) {
    const ms = Math.max(50, Math.min(FADE_MS, cur.remaining - (performance.now() - cur.since)))
    const t0 = performance.now()
    cur.fading = true
    cur.slot.wrap.style.transitionDuration = ms + 'ms'
    cur.slot.wrap.classList.add('fading')
    this.set({ key: cur.key, status: 'playing', fading: true })
    const step = () => {
      if (this.cur !== cur || !cur.fading) return
      const f = Math.max(0, 1 - (performance.now() - t0) / ms)
      try {
        cur.slot.player?.setVolume(Math.round(this.volume * f))
      } catch {
        /* ignore */
      }
      if (f > 0) this.later(40, step)
    }
    step()
  }

  /** Undo a closing fade (pause, stop or end): full picture, normal volume for the next use. */
  private unfade(cur: Current) {
    if (!cur.fading) return
    cur.fading = false
    cur.slot.wrap.classList.remove('fading')
    cur.slot.wrap.style.transitionDuration = ''
    try {
      cur.slot.player?.setVolume(this.volume)
    } catch {
      /* ignore */
    }
  }

  private onPaused(cur: Current) {
    // A PAUSED before the clip has started is the tail of the previous clip on
    // this player, not the user: keep the load timers.
    if (!cur.started) return
    if (cur.since) cur.remaining -= performance.now() - cur.since
    cur.since = 0
    this.clearTimers()
    this.unfade(cur)
    if (cur.started) this.set({ key: cur.key, status: 'paused' })
  }

  private onStateChange(slot: Slot, s: number) {
    const cur = this.cur
    if (!cur || cur.slot !== slot) {
      // Never let a player that isn't on a card play.
      if (s === YT_STATE.PLAYING || s === YT_STATE.BUFFERING) slot.player?.pauseVideo()
      return
    }
    if (s === YT_STATE.BUFFERING || s === YT_STATE.PLAYING) cur.moving = true
    if (s === YT_STATE.PLAYING) {
      // Some browsers let a refused clip play muted instead: that is a refusal too (we never mute).
      let muted = false
      try {
        muted = !cur.started && slot.player!.isMuted()
      } catch {
        /* ignore */
      }
      if (muted) return this.blocked()
      cur.started = true
      this.clearTimers()
      cur.since = performance.now()
      this.set({ key: cur.key, status: 'playing' })
      const token = cur.token
      // `endSeconds` is not frame-exact, so stop it ourselves.
      this.later(Math.max(0, cur.remaining), () => {
        if (this.cur?.token === token) this.finish()
      })
      if (cur.fade) {
        this.later(Math.max(0, cur.remaining - FADE_MS), () => {
          if (this.cur?.token === token) this.startFade(cur)
        })
      }
    } else if (s === YT_STATE.PAUSED || (s === YT_STATE.BUFFERING && cur.started)) {
      if (s === YT_STATE.PAUSED) this.onPaused(cur)
      else if (cur.since) {
        cur.remaining -= performance.now() - cur.since
        cur.since = 0
        this.clearTimers()
        this.unfade(cur)
        this.set({ key: cur.key, status: 'playing' })
      }
    } else if (s === YT_STATE.ENDED && cur.started) {
      this.finish()
    }
  }

  /** The browser refused to start this clip without a tap: stop, and wait for one (nothing is marked unavailable). */
  private blocked() {
    const cur = this.cur
    if (!cur) return
    this.clearTimers()
    this.unfade(cur)
    try {
      cur.slot.player?.stopVideo()
      cur.slot.player?.unMute?.()
    } catch {
      /* ignore */
    }
    cancelAnimationFrame(this.raf)
    this.park(cur.slot)
    cur.slot.cued = cur.slot.held = null
    this.token++
    this.cur = null
    this.set({ key: cur.key, status: 'blocked' })
  }

  private fail() {
    const cur = this.cur
    if (!cur) return
    this.clearTimers()
    this.unfade(cur)
    try {
      cur.slot.player?.stopVideo()
    } catch {
      /* ignore */
    }
    cancelAnimationFrame(this.raf)
    this.park(cur.slot)
    cur.slot.held = null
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
    // onEnd usually starts the next clip, which takes care of cueing.
    this.halt(!cur?.onEnd)
    cur?.onEnd?.()
  }

  /** Stop without firing onEnd. */
  halt(cueNext = true) {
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
      this.unfade(cur)
      this.park(cur.slot)
      // Keep the video paused in this player so a replay only needs a seek.
      if (cur.started) cur.slot.held = cur.key
      cur.slot.used = performance.now()
    }
    if (this.state.status !== 'idle') this.set({ key: null, status: 'idle' })
    if (cueNext) this.flushPrepare()
  }
}
