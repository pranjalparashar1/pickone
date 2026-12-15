import { roomsUrl } from './online/net'

// Plays short clips via native <audio> when a verified Apple Music / iTunes
// preview URL is available (instant, ad-free on iPhone Safari and desktop), and
// falls back to the canonical YouTube upload through the IFrame Player API when
// no preview URL is present or if audio playback fails. Audio is never downloaded
// or re-hosted.
//
// YouTube's terms in practice (for fallback clips):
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

export const CLIP_SECONDS = 9
/** Clips that play by themselves (reveal chain, the answer's winner) fade out over their last half second. */
export const FADE_MS = 1000
// Long enough to sit through a YouTube pre-roll ad, which plays on the card
// before the clip. A shorter wait marked ad-led clips as unavailable.
const LOAD_TIMEOUT_MS = 30000
// Shorter timeout for direct <audio> previews before falling back to YouTube.
const AUDIO_LOAD_TIMEOUT_MS = 8000
const UNAVAILABLE_PAUSE_MS = 1200
const MIN_SIZE = 200
// How long a pre-cued clip gets to start moving (BUFFERING or PLAYING) after playVideo() before we give up
// and load it afresh. A fresh load is when YouTube shows a pre-roll ad, so this must not be shorter than a
// phone needs: at 900 ms iPhone Safari often fell back to a fresh load (and an ad) for clips that were about
// to start anyway, while laptops start cued clips in about 0.5 s and never reached the fallback.
const CUE_GRACE_MS = 2500
// Players kept alive: one on screen, one cueing the next clip, the rest holding
// recently played clips paused so a replay is a seek, not a fresh load.
const MAX_SLOTS = 5
// Tiny 44-byte silent WAV used once on the first user tap to unlock the single
// <audio> element on iOS Safari so auto-advancing reveal chains play with sound.
const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

export type ClipStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'unavailable'
export interface ClipState {
  key: string | null
  status: ClipStatus
  /** Active playback backend ('audio' keeps the card cover visible; 'youtube' overlays the iframe). */
  source?: 'audio' | 'youtube'
  /** In its closing fade: the player and its sound are going away. */
  fading?: boolean
}

/** One clip request: which card it belongs to and what to play. */
export interface Clip {
  key: string
  videoId: string | null
  /** Direct 30-second audio preview URL (Apple Music / iTunes). Played via <audio> when present. */
  previewUrl?: string | null
  /** Optional Deezer track id resolved on demand via the Worker proxy when previewUrl is absent. */
  deezerId?: number | null
  /** Optional start offset in seconds inside previewUrl (default 0). */
  previewStart?: number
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

interface AudioCurrent {
  token: number
  key: string
  clip: Clip
  started: boolean
  /** ms of the clip still to play; the timer only runs while <audio> is playing. */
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
  private api: Promise<boolean> | null = null
  private token = 0
  private cur: Current | null = null
  private curAudio: AudioCurrent | null = null
  private timers: number[] = []
  private listeners = new Set<(s: ClipState) => void>()
  private raf = 0
  private audio: HTMLAudioElement
  private preloadAudio: HTMLAudioElement
  private preloadAudio2: HTMLAudioElement
  private audioCtx: AudioContext | null = null
  private gainNode: GainNode | null = null
  private audioSourceConnected = false
  private audioUnlocked = false
  private unlockingAudio = false
  private blockedAudio: AudioCurrent | null = null
  private deezerCache = new Map<number, { url: string; at: number }>()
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

    this.audio = document.createElement('audio')
    this.audio.crossOrigin = 'anonymous'
    this.audio.preload = 'auto'
    this.audio.setAttribute('playsinline', '')
    this.audio.addEventListener('playing', () => this.onAudioPlaying())
    this.audio.addEventListener('waiting', () => this.onAudioWaiting())
    this.audio.addEventListener('ended', () => this.onAudioEnded())
    this.audio.addEventListener('error', () => this.onAudioError())

    this.preloadAudio = document.createElement('audio')
    this.preloadAudio.preload = 'auto'
    this.preloadAudio2 = document.createElement('audio')
    this.preloadAudio2.preload = 'auto'

    // Unlock the single <audio> element and Web Audio context on real user-activation
    // gestures (click / touchend / keydown — not pointerdown/touchstart, which iOS Safari
    // often rejects for media activation). Keep listeners active so a failed unlock, a
    // suspended AudioContext, or an autoplay-blocked clip recovers on the next tap.
    const onGesture = () => {
      if (this.audioCtx?.state === 'suspended') {
        void this.audioCtx
          .resume()
          .then(() => {
            if (!this.curAudio) this.connectAudioGraph()
          })
          .catch(() => {
            /* retry on next gesture */
          })
      } else if (!this.audioCtx) {
        this.ensureAudioContext(true)
      }

      if (this.blockedAudio) return

      if (this.audioUnlocked || this.unlockingAudio || this.curAudio) return
      this.unlockingAudio = true
      try {
        this.audio.src = SILENT_WAV
        const p = this.audio.play()
        if (p) {
          void p
            .then(() => {
              this.audioUnlocked = true
              this.unlockingAudio = false
              if (!this.curAudio) {
                this.audio.pause()
                this.connectAudioGraph()
              }
            })
            .catch(() => {
              this.unlockingAudio = false
            })
        } else {
          this.audioUnlocked = true
          this.unlockingAudio = false
        }
      } catch {
        this.unlockingAudio = false
      }
    }
    document.addEventListener('touchend', onGesture, true)
    document.addEventListener('click', onGesture, true)
    document.addEventListener('keydown', onGesture, true)
    // Bubble-phase recovery: if autoplay was blocked and the user tapped anywhere other than
    // the card's own play toggle, resume inside that tap gesture without double-toggling.
    document.addEventListener('click', () => {
      if (this.blockedAudio && this.curAudio === this.blockedAudio) {
        this.blockedAudio = null
        this.resume()
      }
    })
  }

  private volume = 100

  /** Create/resume AudioContext; only connect MediaElementSource once the context is running
   *  so a suspended iOS Safari AudioContext can never mute direct <audio> playback. */
  private ensureAudioContext(inGesture = false) {
    try {
      if (!this.audioCtx) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (Ctx) this.audioCtx = new Ctx()
      }
      if (!this.audioCtx) return
      if (this.audioCtx.state === 'running') {
        this.connectAudioGraph()
      } else if (this.audioCtx.state === 'suspended') {
        void this.audioCtx
          .resume()
          .then(() => {
            if (inGesture && !this.curAudio) this.connectAudioGraph()
          })
          .catch(() => {
            /* ignore; direct <audio> playback remains audible */
          })
      }
    } catch {
      /* fall back to direct HTMLAudioElement playback */
    }
  }

  private connectAudioGraph() {
    if (this.audioSourceConnected || !this.audioCtx || this.audioCtx.state !== 'running') return
    try {
      const src = this.audioCtx.createMediaElementSource(this.audio)
      this.gainNode = this.audioCtx.createGain()
      this.gainNode.gain.value = Math.max(0, Math.min(1, this.volume / 100))
      src.connect(this.gainNode)
      this.gainNode.connect(this.audioCtx.destination)
      this.audioSourceConnected = true
    } catch {
      /* fall back to direct HTMLAudioElement playback */
    }
  }

  private ensureAudioGraph() {
    this.ensureAudioContext(false)
    this.connectAudioGraph()
  }

  private setAudioGain(v01: number) {
    const clamped = Math.max(0, Math.min(1, v01))
    if (this.gainNode && this.audioCtx) {
      const now = this.audioCtx.currentTime
      this.gainNode.gain.cancelScheduledValues(now)
      this.gainNode.gain.setValueAtTime(clamped, now)
    } else {
      try {
        this.audio.volume = clamped
      } catch {
        /* iOS Safari treats audio.volume as read-only */
      }
    }
  }

  setVolume(v: number) {
    this.volume = v
    // A clip in its closing fade keeps ramping down from where it is.
    if (!this.curAudio?.fading) this.setAudioGain(v / 100)
    for (const s of this.slots) if (s.ready && !(this.cur?.fading && this.cur.slot === s)) s.player!.setVolume(v)
  }

  private ensureYouTube(): Promise<boolean> {
    if (!this.api) {
      this.api = loadApi()
      this.addSlot()
      this.addSlot()
    }
    return this.api
  }

  private addSlot(): Slot {
    const wrap = document.createElement('div')
    wrap.className = 'yt-slot'
    const el = document.createElement('div')
    wrap.appendChild(el)
    this.layer.appendChild(wrap)
    const slot: Slot = { player: null, ready: false, wrap, cued: null, held: null, used: 0 }
    this.slots.push(slot)
    void this.ensureYouTube().then((ok) => {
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

  /** Keep the active player glued to its card while a YouTube clip is on. */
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
   * Pre-warm the clip that will most likely play next. For direct audio previews,
   * hints the browser cache via a dedicated preload element; for YouTube fallback
   * clips, cues metadata in a spare player (plays nothing).
   */
  prepare(clip: Clip | null, nextClip?: Clip | null) {
    this.pending = clip
    this.flushPrepare()
    if (nextClip?.previewUrl && this.preloadAudio2.src !== nextClip.previewUrl) {
      this.preloadAudio2.src = nextClip.previewUrl
      this.preloadAudio2.load()
    } else if (nextClip?.deezerId) {
      void this.resolveDeezer(nextClip.deezerId).then((url) => {
        if (url && this.preloadAudio2.src !== url) {
          this.preloadAudio2.src = url
          this.preloadAudio2.load()
        }
      })
    }
  }

  private flushPrepare() {
    const clip = this.pending
    if (!clip) return
    if (clip.previewUrl) {
      if (this.preloadAudio.src !== clip.previewUrl) {
        this.preloadAudio.src = clip.previewUrl
        this.preloadAudio.load()
      }
      return
    }
    if (clip.deezerId) {
      void this.resolveDeezer(clip.deezerId).then((url) => {
        if (url && this.pending?.key === clip.key && this.preloadAudio.src !== url) {
          this.preloadAudio.src = url
          this.preloadAudio.load()
        }
      })
      return
    }
    if (!clip.videoId) return
    if (this.cur?.key === clip.key) return
    this.ensureYouTube()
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
  private cachedDeezer(id: number): string | null {
    const hit = this.deezerCache.get(id)
    if (hit && Date.now() - hit.at < 240_000) return hit.url
    return null
  }

  private async resolveDeezer(id: number): Promise<string | null> {
    const hit = this.cachedDeezer(id)
    if (hit) return hit
    try {
      const res = await fetch(`${roomsUrl()}/api/preview/deezer/${id}`)
      if (!res.ok) return null
      const { previewUrl } = (await res.json()) as { previewUrl?: string }
      if (!previewUrl) return null
      this.deezerCache.set(id, { url: previewUrl, at: Date.now() })
      return previewUrl
    } catch {
      return null
    }
  }

  play(clip: Clip, onEnd?: () => void) {
    if (clip.previewUrl) {
      this.playAudio(clip, onEnd)
    } else if (clip.deezerId) {
      const cached = this.cachedDeezer(clip.deezerId)
      if (cached) {
        this.playAudio({ ...clip, previewUrl: cached }, onEnd)
        return
      }
      this.halt(false)
      const token = ++this.token
      this.set({ key: clip.key, status: 'loading', source: 'audio' })
      void this.resolveDeezer(clip.deezerId).then((url) => {
        if (this.token !== token) return
        if (url) this.playAudio({ ...clip, previewUrl: url }, onEnd)
        else this.playYouTube(clip, onEnd)
      })
    } else {
      this.playYouTube(clip, onEnd)
    }
  }

  private playAudio(clip: Clip, onEnd?: () => void) {
    this.halt(false)
    const token = ++this.token
    const ms = (clip.seconds ?? CLIP_SECONDS) * 1000
    const cur: AudioCurrent = { token, key: clip.key, clip, started: false, remaining: ms, since: 0, fade: !!clip.fade, onEnd }
    this.curAudio = cur
    this.set({ key: clip.key, status: 'loading', source: 'audio' })
    this.ensureAudioGraph()
    this.setAudioGain(this.volume / 100)
    const url = clip.previewUrl!
    const clipSec = clip.seconds ?? CLIP_SECONDS
    const rawStart = Math.max(0, clip.previewStart ?? 0)
    const applyStart = () => {
      if (this.curAudio?.token !== token) return
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 30
      const startSec = Math.min(rawStart, Math.max(0, dur - clipSec - 0.25))
      try {
        this.audio.currentTime = startSec
      } catch {
        /* ignore */
      }
    }
    if (this.audio.src !== url) {
      this.audio.src = url
      if (rawStart > 0) this.audio.addEventListener('loadedmetadata', applyStart, { once: true })
    }
    applyStart()
    this.later(AUDIO_LOAD_TIMEOUT_MS, () => {
      if (this.curAudio?.token === token && !this.curAudio.started) this.fallbackToYouTube(cur)
    })
    const p = this.audio.play()
    if (p) {
      void p.catch((err: unknown) => {
        if (this.curAudio?.token !== token) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        // If the browser refused autoplay before any tap (e.g. guest joined via link and host
        // started before the guest tapped), cancel the YouTube fallback timer and pause on the
        // card so any tap starts it cleanly inside the gesture.
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          this.clearTimers()
          this.blockedAudio = cur
          this.set({ key: cur.key, status: 'paused', source: 'audio' })
          return
        }
        this.fallbackToYouTube(cur)
      })
    }
  }

  private fallbackToYouTube(cur: AudioCurrent) {
    if (this.curAudio !== cur) return
    this.clearTimers()
    try {
      this.audio.pause()
    } catch {
      /* ignore */
    }
    this.curAudio = null
    if (cur.clip.videoId) {
      this.playYouTube({ ...cur.clip, previewUrl: null }, cur.onEnd)
    } else {
      this.failAudio(cur)
    }
  }

  private failAudio(cur: AudioCurrent) {
    this.clearTimers()
    this.set({ key: cur.key, status: 'unavailable' })
    const token = cur.token
    this.later(UNAVAILABLE_PAUSE_MS, () => {
      if (this.token !== token) return
      this.set({ key: null, status: 'idle' })
      cur.onEnd?.()
      this.flushPrepare()
    })
  }

  private onAudioPlaying() {
    const cur = this.curAudio
    if (!cur) return
    this.audioUnlocked = true
    this.blockedAudio = null
    cur.started = true
    this.clearTimers()
    cur.since = performance.now()
    this.set({ key: cur.key, status: 'playing', source: 'audio' })
    const token = cur.token
    this.later(Math.max(0, cur.remaining), () => {
      if (this.curAudio?.token === token) this.finish()
    })
    if (cur.fade) {
      this.later(Math.max(0, cur.remaining - FADE_MS), () => {
        if (this.curAudio?.token === token) this.startAudioFade(cur)
      })
    }
  }

  private onAudioWaiting() {
    const cur = this.curAudio
    if (!cur || !cur.started || !cur.since) return
    cur.remaining -= performance.now() - cur.since
    cur.since = 0
    this.clearTimers()
    this.unfadeAudio(cur)
    this.set({ key: cur.key, status: 'playing', source: 'audio' })
  }

  private onAudioEnded() {
    const cur = this.curAudio
    if (cur && cur.started) this.finish()
  }

  private onAudioError() {
    const cur = this.curAudio
    if (!cur) return
    this.fallbackToYouTube(cur)
  }

  private startAudioFade(cur: AudioCurrent) {
    const ms = Math.max(50, Math.min(FADE_MS, cur.remaining - (performance.now() - cur.since)))
    cur.fading = true
    this.set({ key: cur.key, status: 'playing', source: 'audio', fading: true })
    if (this.gainNode && this.audioCtx) {
      const now = this.audioCtx.currentTime
      const curVol = Math.max(0, Math.min(1, this.volume / 100))
      this.gainNode.gain.cancelScheduledValues(now)
      this.gainNode.gain.setValueAtTime(curVol, now)
      this.gainNode.gain.linearRampToValueAtTime(0, now + ms / 1000)
      return
    }
    const t0 = performance.now()
    const step = () => {
      if (this.curAudio !== cur || !cur.fading) return
      const f = Math.max(0, 1 - (performance.now() - t0) / ms)
      try {
        this.audio.volume = Math.max(0, Math.min(1, (this.volume / 100) * f))
      } catch {
        /* ignore */
      }
      if (f > 0) this.later(40, step)
    }
    step()
  }

  private unfadeAudio(cur: AudioCurrent) {
    if (!cur.fading) return
    cur.fading = false
    this.setAudioGain(this.volume / 100)
  }

  private playYouTube(clip: Clip, onEnd?: () => void) {
    const prev = this.cur?.slot
    this.halt(false)
    const token = ++this.token
    const ms = (clip.seconds ?? CLIP_SECONDS) * 1000
    const api = this.ensureYouTube()
    // Prefer a player that holds this clip (replay) or has it cued, else a free one.
    const slot =
      this.slots.find((s) => s.ready && s.held === clip.key) ??
      this.slots.find((s) => s.ready && s.cued === clip.key) ??
      this.pickSlot(prev)
    slot.used = performance.now()
    this.cur = { token, key: clip.key, slot, started: false, remaining: ms, since: 0, fade: !!clip.fade, onEnd }
    if (!clip.videoId) return this.fail()
    this.set({ key: clip.key, status: 'loading', source: 'youtube' })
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
    }
    // Call synchronously when ready so the first tap counts as a user gesture.
    if (slot.ready) go()
    else void api.then((ok) => (ok ? this.whenReady(slot, token, go) : this.fail()))
  }

  private whenReady(slot: Slot, token: number, go: () => void) {
    if (this.cur?.token !== token) return
    if (slot.ready) return go()
    window.setTimeout(() => this.whenReady(slot, token, go), 100)
  }

  /** Pause the current clip; its countdown (and any auto-advance) waits too. */
  pause() {
    if (this.curAudio) {
      const cur = this.curAudio
      if (this.state.status === 'paused') return
      if (!cur.started) return this.halt()
      try {
        this.audio.pause()
      } catch {
        /* ignore */
      }
      if (cur.since) cur.remaining -= performance.now() - cur.since
      cur.since = 0
      this.clearTimers()
      this.unfadeAudio(cur)
      this.set({ key: cur.key, status: 'paused', source: 'audio' })
      return
    }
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
    if (this.curAudio) {
      if (this.state.status !== 'paused') return
      this.blockedAudio = null
      this.ensureAudioGraph()
      this.setAudioGain(this.volume / 100)
      void this.audio.play().catch(() => {
        /* ignore */
      })
      return
    }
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
    this.set({ key: cur.key, status: 'playing', source: 'youtube', fading: true })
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
    if (cur.started) this.set({ key: cur.key, status: 'paused', source: 'youtube' })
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
      cur.started = true
      this.clearTimers()
      cur.since = performance.now()
      this.set({ key: cur.key, status: 'playing', source: 'youtube' })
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
        this.set({ key: cur.key, status: 'playing', source: 'youtube' })
      }
    } else if (s === YT_STATE.ENDED && cur.started) {
      this.finish()
    }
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
    const onEnd = this.curAudio?.onEnd ?? this.cur?.onEnd
    // onEnd usually starts the next clip, which takes care of cueing.
    this.halt(!onEnd)
    onEnd?.()
  }

  /** Stop without firing onEnd. */
  halt(cueNext = true) {
    this.clearTimers()
    this.token++
    cancelAnimationFrame(this.raf)
    this.blockedAudio = null
    const curAudio = this.curAudio
    this.curAudio = null
    if (curAudio) {
      try {
        this.audio.pause()
      } catch {
        /* ignore */
      }
      this.unfadeAudio(curAudio)
    }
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
