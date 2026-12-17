// The online room screens: join, lobby, a round (listen, pick, lock in), the answer, and the results.
// Each device plays the clips itself through the one ClipPlayer that App owns; the server only deals the songs
// and keeps the clock (worker/core.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Board, songKey } from '../components/Board'
import { Cat, catColor } from '../components/Cat'
import { Header } from '../components/Header'
import { HowToPlayList } from '../components/HowToPlay'
import { Icon } from '../components/Icon'
import { ModePicker, YearPicker } from '../components/Pickers'
import { Logo, Setup } from '../components/Setup'
import { catalog, modes, preloadArt, yearsFor } from '../data'
import { MODES } from '../modes'
import { H2H_ROUNDS, planYears } from '../game'
import type { Mode, RoundResult, Song } from '../types'
import { CLIP_SECONDS, type Clip, type ClipPlayer, type ClipState } from '../youtube'
import { me, roomPath, saveMe, saveToken } from './net'
import { MatchConn, type MatchState } from './match'
import { type ChatMsg, type ClientMsg, RoomConn, type RoomConnState, type RoomView, type RoundStartMsg } from './room'

export interface Media {
  player: React.RefObject<ClipPlayer | null>
  clip: ClipState
  unavailable: Set<string>
  volume: number
  setVolume: (v: number) => void
}

interface Props {
  code: string
  /** Set when this device just made the room: who it is and the settings it chose. */
  /** Who this device is, when it just made the room (`host`) or typed its code: it takes a seat straight away. */
  create: { name: string; cat: number; mode: Mode; startYear?: number; host: boolean } | null
  media: Media
  /** Tells App the room's mode and screen, for the theme and layout. */
  onLook: (mode: Mode, phase: string) => void
  /** Home or Leave: this device gives up its seat (a room everyone has left is deleted). */
  onExit: () => void
}

/** The winning song plays by itself for this long when the answer comes up (as in pass-and-play). */
const WINNER_SECONDS = 10

const clipOf = (s: Song, seconds = CLIP_SECONDS, fade = true): Clip => ({ key: songKey(s), videoId: s.videoId, previewUrl: s.previewUrl, deezerId: s.deezerId, previewStart: s.previewStart, start: s.clipStart, seconds, fade })

/** A dealt song as this device shows it: the bundled song when it has it (for posters and singers). Views stay
 *  0 until the reveal brings the real numbers. */
function songOf(s: RoundStartMsg['songs'][number]): Song {
  const local = catalog.byId(s.id)
  return { ...(local ?? { isFilm: s.film != null, viewsAsOf: '' }), ...s, views: 0 } as Song
}

/** Seconds left until a deadline, ticking. */
function useSecondsLeft(deadline: number | null) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (deadline == null) return
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(t)
  }, [deadline])
  return deadline == null ? null : Math.max(0, Math.ceil((deadline - now) / 1000))
}

export function OnlineRoom({ code, create, media, onLook, onExit }: Props) {
  const [conn, setConn] = useState<RoomConnState>({ status: 'connecting', live: false, view: null })
  const connRef = useRef<RoomConn | null>(null)
  useEffect(() => {
    const c = new RoomConn(code, setConn)
    connRef.current = c
    if (create) c.join(create.name, create.cat, create.host ? [{ type: 'CONFIG', mode: create.mode, startYear: create.startYear }] : [])
    c.connect()
    return () => c.close()
    // `create` only matters for the first connection to a room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])
  const send = useCallback((m: ClientMsg) => connRef.current?.send(m), [])

  const v = conn.view
  // The results show after the last answer, once this device taps Finish.
  const [finished, setFinished] = useState<object | null>(null)
  const results = v?.phase === 'ended' && (!v.reveal || finished === v.reveal)

  const screen = conn.status === 'joined' && v ? (v.phase === 'lobby' ? 'setup' : v.phase === 'playing' ? 'pick' : results ? 'end' : 'answer') : 'setup'
  useEffect(() => onLook(v?.mode ?? create?.mode ?? 'classic', screen), [v?.mode, screen, create?.mode, onLook])
  const wasPaused = useRef(false)
  const paused = !!(v?.paused && (v.phase === 'playing' || v.phase === 'reveal'))
  useEffect(() => {
    const p = media.player.current
    if (paused && !wasPaused.current) {
      p?.pause()
    } else if (!paused && wasPaused.current) {
      p?.resume()
    }
    wasPaused.current = paused
  }, [paused, media.player])

  if (conn.status === 'error') return <Problem error={conn.error} onHome={onExit} />
  if (conn.status === 'need-name') {
    const self = me()
    return (
      <Setup
        mode="classic"
        onMode={() => {}}
        saved={null}
        onResume={() => {}}
        onDiscard={() => {}}
        onStart={() => {}}
        join
        me={{ name: self.name, cat: self.cat }}
        onJoin={(name, cat) => {
          saveMe(name, cat)
          connRef.current?.join(name, cat)
        }}
      />
    )
  }
  if (conn.status !== 'joined' || !v) {
    return (
      <main className="setup">
        <header className="setup-head">
          <Logo />
        </header>
      </main>
    )
  }

  const away = !conn.live && <div className="net-banner">Reconnecting</div>
  // Home and Leave both give the seat up: the server drops it at once, and deletes the room once it's empty.
  const leave = () => {
    media.player.current?.halt()
    connRef.current?.leave()
    onExit()
  }
  const home = leave

  const chatDock = <ChatDock messages={v.chat} you={v.you} onSend={(text) => send({ type: 'CHAT', text })} />
  if (v.phase === 'lobby') return <><Lobby v={v} send={send} banner={away} onHome={home} onLeave={leave} />{chatDock}</>
  if (results) return <><Results v={v} send={send} onLeave={leave} />{chatDock}</>

  const totalRounds = v.rounds || (v.mode === 'h2h' ? H2H_ROUNDS : planYears(yearsFor(v.mode), v.startYear).length)
  const head = (
    <Header
      year={v.round?.year ?? 0}
      byRound={v.mode === 'h2h'}
      round={v.roundIndex}
      totalRounds={totalRounds}
      players={v.players.map((p) => p.name)}
      avatars={v.players.map((p) => p.cat)}
      picker={null}
      lit={v.phase === 'playing' ? v.players.map((p) => p.locked) : undefined}
      away={v.players.map((p) => !p.connected)}
      scores={v.players.map((p) => p.score)}
      played={v.reveal ? v.reveal.roundIndex + 1 : v.roundIndex}
      volume={media.volume}
      onVolume={media.setVolume}
      onHome={home}
      onEnd={leave}
      endLabel="Leave"
    />
  )
  return (
    <>
      {away}
      {head}
      {v.phase === 'playing' && v.round ? (
        <Round key={v.roundIndex} v={v} round={v.round} media={media} send={send} />
      ) : v.reveal && v.round ? (
        <Reveal key={v.reveal.roundIndex} v={v} round={v.round} media={media} send={send} onResults={() => (media.player.current?.halt(), setFinished(v.reveal ?? null))} />
      ) : null}
      {paused && v.paused && (
        <PauseOverlay
          leftName={v.paused.leftName}
          onEnd={() => {
            media.player.current?.halt()
            send({ type: 'END_GAME' })
          }}
        />
      )}
      {chatDock}
    </>
  )
}

// --- lobby -------------------------------------------------------------------------

function Lobby({ v, send, banner, onHome, onLeave }: { v: RoomView; send: (m: ClientMsg) => void; banner: React.ReactNode; onHome: () => void; onLeave: () => void }) {
  const host = v.hostId === v.you
  const ready = v.players.filter((p) => p.connected).length >= 2
  const [copied, setCopied] = useState<'code' | 'link' | null>(null)
  const [editSettings, setEditSettings] = useState(false)
  const copyTimer = useRef<number | null>(null)
  useEffect(() => () => { if (copyTimer.current != null) window.clearTimeout(copyTimer.current) }, [])
  const copy = async (kind: 'code' | 'link') => {
    const text = kind === 'code' ? v.code : `${location.origin}${roomPath(v.code)}`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(kind)
      if (copyTimer.current != null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(null), 1800)
    } catch {
      window.prompt(kind === 'code' ? 'Copy this code' : 'Copy this link', text)
    }
  }
  return (
    <>
      {banner}
      <main className="setup lobby">
        <header className="setup-head lobby-head">
          <button className="home-btn" aria-label="Home" title="Home" onClick={onHome}>
            <Icon name="home" size={22} />
          </button>
          <Logo />
          <button className="btn tiny ghost" onClick={onLeave}>
            Leave
          </button>
        </header>
        <div className="card-panel setup-form">
          <div className="invite" role="group" aria-label={`Room code ${v.code}`}>
            <span className="invite-code">{v.code}</span>
            <div className="invite-acts">
              <button
                type="button"
                className={'invite-act' + (copied === 'link' ? ' done' : '')}
                onClick={() => copy('link')}
                aria-label="Copy room link"
              >
                <Icon name={copied === 'link' ? 'check' : 'link'} size={18} />
                {copied === 'link' ? 'Copied' : 'Copy link'}
              </button>
              <button
                type="button"
                className={'invite-act secondary' + (copied === 'code' ? ' done' : '')}
                onClick={() => copy('code')}
                aria-label={`Copy room code ${v.code}`}
              >
                <Icon name={copied === 'code' ? 'check' : 'copy'} size={18} />
                {copied === 'code' ? 'Copied' : 'Copy code'}
              </button>
            </div>
          </div>

          <ul className={'players lobby-players' + (v.players.length > 4 ? ' two' : '')} aria-label="Players">
            {v.players.map((p) => (
              <li key={p.id} className={(p.id === v.you ? 'me' : '') + (p.connected ? '' : ' away')} style={{ '--cat': catColor(p.cat) } as React.CSSProperties}>
                <Cat cat={p.cat} size={36} />
                <span className="lobby-name">{p.name}</span>
              </li>
            ))}
          </ul>

          <div className="lobby-settings">
            {host ? (
              <button
                type="button"
                className={'lobby-summary' + (editSettings ? ' open' : '')}
                aria-expanded={editSettings}
                onClick={() => setEditSettings((x) => !x)}
              >
                <span>{MODES[v.mode].name}{v.mode !== 'h2h' ? ` · ${v.startYear}` : ''}</span>
                <Icon name="chevron" size={18} />
              </button>
            ) : (
              <div className="lobby-summary static">
                <span>{MODES[v.mode].name}{v.mode !== 'h2h' ? ` · ${v.startYear}` : ''}</span>
              </div>
            )}
            {host && editSettings && (
              <div className="lobby-settings-body">
                {(() => {
                  const visible = modes.filter((m) => m !== 'h2h')
                  return visible.length > 1 ? <ModePicker modes={visible} mode={v.mode} onMode={(m) => send({ type: 'CONFIG', mode: m })} /> : null
                })()}
                <YearPicker years={yearsFor(v.mode)} value={v.startYear} placeholder={v.mode === 'h2h'} onChange={(y) => send({ type: 'CONFIG', mode: v.mode, startYear: y })} />
              </div>
            )}
          </div>

          {/* Start waits for someone to play against: a game started alone shuts the door on them. */}
          <button type="button" className="btn primary big" disabled={!host || !ready} onClick={() => send({ type: 'START' })}>
            {!ready ? 'Waiting for a player' : host ? 'Start' : 'Waiting for host'}
          </button>
        </div>
        <div className="lobby-guide">
          <HowToPlayList compact />
        </div>
      </main>
    </>
  )
}

// --- a round: listen, pick, lock in -------------------------------------------------

interface RoundProps {
  v: RoomView
  round: RoundStartMsg
  media: Media
  send: (m: ClientMsg) => void
}

function useToggle(media: Media) {
  return useCallback(
    (s: Song, onEnd?: () => void, seconds?: number) => {
      const p = media.player.current
      if (!p) return
      if (p.state.key === songKey(s)) {
        if (p.state.status === 'paused') return p.resume()
        if (p.state.status === 'playing') return p.pause()
      }
      p.play(clipOf(s, seconds, true), onEnd)
    },
    [media.player],
  )
}

function Round({ v, round, media, send }: RoundProps) {
  const songs = useMemo(() => round.songs.map(songOf), [round])
  const order = useMemo(() => songs.map((_, i) => i), [songs])
  const picked = v.myPick ? songs.findIndex((s) => songKey(s) === v.myPick) : -1
  // Back after a refresh with a pick in: skip the listening.
  const [revealed, setRevealed] = useState(picked >= 0 ? songs.length : 0)
  const rev = useRef(revealed)
  const [selected, setSelected] = useState<number | null>(picked >= 0 ? picked : null)
  // Locked once the server says so (PLAYER_LOCKED), or after a refresh (myPick).
  const locked = !!v.myPick || !!v.players.find((p) => p.id === v.you)?.locked
  const left = useSecondsLeft(v.deadlineMs)
  const toggle = useToggle(media)
  const alive = useRef(true)

  const { player } = media
  useEffect(() => {
    alive.current = true
    preloadArt(songs)
    player.current?.warmDeezer(songs.map((s) => s.deezerId))
    return () => {
      alive.current = false
      // The round is over (or left): its clips stop.
      player.current?.halt()
    }
  }, [songs, player])

  // Cue the clip that plays next, so a tap starts it without a fresh load.
  useEffect(() => {
    // Once every card is up, cue the likely winner (by this device's copy of the views), so the answer's
    // winner starts without a fresh load.
    const likely = songs.reduce((best, s) => ((catalog.byId(songKey(s))?.views ?? 0) > (catalog.byId(songKey(best))?.views ?? 0) ? s : best), songs[0])
    const next1 = revealed < songs.length ? clipOf(songs[revealed]) : likely ? clipOf(likely, WINNER_SECONDS, true) : null
    const next2 = revealed + 1 < songs.length ? clipOf(songs[revealed + 1]) : null
    media.player.current?.prepare(next1, next2)
  }, [revealed, songs, media.player])

  /** Flip the next card and play its clip; when it ends, flip the next. The first one starts inside a tap,
   *  which is what lets iPhone Safari play it. */
  const revealNext = useCallback(
    function next() {
      if (!alive.current || rev.current >= songs.length) return
      const i = rev.current++
      setRevealed(rev.current)
      media.player.current?.play(clipOf(songs[i], CLIP_SECONDS, true), next)
    },
    [songs, media.player],
  )

  // Auto-start the first song immediately when the round begins (just like offline pass-and-play),
  // since the <audio> element was already unlocked on Start/Join/Next.
  useEffect(() => {
    if (!v.paused && rev.current === 0 && songs.length > 0) revealNext()
  }, [v.paused, songs, revealNext])

  useEffect(() => {
    if (!revealed) return
    document.querySelector('.slot.flip')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [revealed])

  const done = revealed >= songs.length
  const urgent = left != null && left <= 20
  const cat = v.players.find((p) => p.id === v.you)?.cat ?? 0

  return (
    <main className="round-main">
      <Board
        year={round.year}
        songs={songs}
        order={order}
        revealed={revealed}
        clip={media.clip}
        unavailable={media.unavailable}
        animateLast={!done}
        selected={selected}
        // allow picking any revealed card right away; once locked, the pick stays highlighted
        onSelect={locked ? () => {} : setSelected}
        onToggle={(i) => toggle(songs[i], !done ? () => alive.current && revealNext() : undefined)}
      />
      <footer className="actions">
        {!done && !locked && (
          <button className="btn skip" onClick={(e) => (e.stopPropagation(), media.player.current?.halt(), revealNext())}>
            Next
          </button>
        )}
        {(done || selected != null || locked) && (
          <button
            className={'btn primary big lock turn' + (selected == null && !locked ? ' waiting' : '')}
            style={{ '--cat': catColor(cat) } as React.CSSProperties}
            disabled={selected == null || locked}
            onClick={() => {
              if (selected == null || locked) return
              media.player.current?.halt()
              send({ type: 'PICK', roundIndex: round.roundIndex, songId: songKey(songs[selected]) })
            }}
          >
            <Cat cat={cat} size={34} />
            <span className="lock-txt">{locked ? 'Locked in' : 'Lock in'}</span>
            {urgent && !locked && <span className="lock-time">{left}</span>}
          </button>
        )}
      </footer>
    </main>
  )
}

// --- the answer -------------------------------------------------------------------

function Reveal({ v, round, media, send, onResults }: RoundProps & { onResults: () => void }) {
  const r = v.reveal!
  const views = useMemo(() => new Map(r.ranking.map((x) => [x.id, x.views])), [r])
  const songs = useMemo(() => round.songs.map((s) => ({ ...songOf(s), views: views.get(s.id) ?? 0 })), [round, views])
  const ids = songs.map(songKey)
  const ranked = r.ranking.map((x) => ids.indexOf(x.id)).filter((i) => i >= 0)
  const result: RoundResult = {
    round: r.roundIndex,
    ...(round.year != null ? { year: round.year } : {}),
    picks: v.players.map((p) => (r.picks[p.id] ? ids.indexOf(r.picks[p.id]) : -1)),
    winners: r.winners.map((id) => ids.indexOf(id)),
  }
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(true), 1500)
    return () => window.clearTimeout(t)
  }, [])
  const toggle = useToggle(media)
  const left = useSecondsLeft(r.nextAtMs)
  const host = v.hostId === v.you
  const last = r.nextAtMs == null
  const hostRef = useRef(host)
  hostRef.current = host
  // The winner plays for 10 s as the answer comes up, then auto-advances once the clip finishes
  // (server ANSWER_MS is a 15 s safety net so load/reveal time never cuts the song short).
  useEffect(() => {
    let alive = true
    const player = media.player.current
    if (ranked.length) {
      player?.play(clipOf(songs[ranked[0]], WINNER_SECONDS, true), () => {
        if (alive && hostRef.current && !last) send({ type: 'NEXT' })
      })
    }
    return () => {
      alive = false
      player?.halt()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs])
  const nextYear = round.year != null && v.mode !== 'h2h' ? yearsFor(v.mode).find((y) => y > round.year!) : undefined

  return (
    <main className="round-main">
      <Board
        year={round.year}
        songs={songs}
        order={ranked}
        revealed={ranked.length}
        clip={media.clip}
        unavailable={media.unavailable}
        onToggle={(i) => toggle(songs[i], undefined, 10)}
        result={result}
        players={v.players.map((p) => p.name)}
        avatars={v.players.map((p) => p.cat)}
        settled={settled}
      />
      <footer className="actions">
        {last ? (
          <button className="btn primary big" onClick={onResults}>
            Finish
          </button>
        ) : (
          <button className="btn primary big" disabled={!host} onClick={() => (media.player.current?.halt(), send({ type: 'NEXT' }))}>
            {(nextYear ? `Next · ${nextYear}` : 'Next') + (left != null ? ` · ${left}` : '')}
          </button>
        )}
      </footer>
    </main>
  )
}

// --- results ----------------------------------------------------------------------

function Results({ v, send, onLeave }: { v: RoomView; send: (m: ClientMsg) => void; onLeave: () => void }) {
  const ranked = [...v.players].sort((a, b) => b.score - a.score)
  const top = ranked[0]?.score ?? 0
  const winners = top > 0 ? ranked.filter((p) => p.score === top).map((p) => p.name) : []
  const host = v.hostId === v.you
  return (
    <main className="end">
      {winners.length ? (
        <h1 className="logo">
          {winners.join(' & ')} <span>{winners.length > 1 ? 'win' : 'wins'}</span>
        </h1>
      ) : (
        <h1 className="logo">
          Nobody <span>scored</span>
        </h1>
      )}
      <ol className="card-panel leader final">
        {ranked.map((p) => (
          <li key={p.id}>
            <Cat cat={p.cat} size={28} />
            <span>{p.name}</span>
            <b>{p.score}</b>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button className="btn ghost" onClick={onLeave}>
          Leave
        </button>
        <button className="btn primary" disabled={!host} onClick={() => send({ type: 'REMATCH' })}>
          {host ? 'Play again' : 'Waiting for host'}
        </button>
      </div>
    </main>
  )
}

// --- when a room can't be used ------------------------------------------------------

const PROBLEMS: Record<string, string> = {
  'not-found': 'Room not found',
  'in-progress': 'That game has already started',
  full: 'Room is full',
  kicked: 'Removed from room',
  expired: 'Room closed',
  replaced: 'Open in another tab',
  'bad-token': 'Seat taken',
}

function Problem({ error, onHome }: { error?: string; onHome: () => void }) {
  return (
    <main className="end">
      <Logo />
      <p className="problem">{PROBLEMS[error ?? ''] ?? 'Something went wrong'}</p>
      <div className="actions">
        <button className="btn primary" onClick={onHome}>
          Home
        </button>
      </div>
    </main>
  )
}

// --- paused when the other player leaves --------------------------------------------

function PauseOverlay({ leftName, onEnd }: { leftName: string; onEnd: () => void }) {
  const [waiting, setWaiting] = useState(false)
  return (
    <div className="pause-veil" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <div className="card-panel pause-card">
        <h2 id="pause-title" className="pause-title">{leftName} left</h2>
        <p className="pause-sub">{waiting ? `Waiting for ${leftName} to rejoin…` : 'Game paused'}</p>
        <div className="pause-acts">
          {!waiting && (
            <button type="button" className="btn primary" onClick={() => setWaiting(true)}>
              Wait for player
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onEnd}>
            End game
          </button>
        </div>
      </div>
    </div>
  )
}

// --- random matchmaking -------------------------------------------------------------

export function QuickMatch({
  name,
  cat,
  mode,
  startYear,
  onMatched,
  onPrivateRoom,
  onCancel,
}: {
  name: string
  cat: number
  mode: Mode
  startYear: number
  onMatched: (code: string) => void
  onPrivateRoom: () => void
  onCancel: () => void
}) {
  const [state, setState] = useState<MatchState>({ status: 'connecting' })
  const [slow, setSlow] = useState(false)
  const connRef = useRef<MatchConn | null>(null)
  const onMatchedRef = useRef(onMatched)
  onMatchedRef.current = onMatched

  useEffect(() => {
    const conn = new MatchConn(name, cat, mode, startYear, setState, (code, token) => {
      saveToken(code, token)
      onMatchedRef.current(code)
    })
    connRef.current = conn
    conn.connect()
    const slowTimer = window.setTimeout(() => setSlow(true), 15_000)
    return () => {
      window.clearTimeout(slowTimer)
      conn.cancel()
    }
  }, [name, cat, mode, startYear])

  const cancel = () => {
    connRef.current?.cancel()
    onCancel()
  }

  return (
    <main className="setup lobby">
      <header className="setup-head lobby-head">
        <button className="home-btn" aria-label="Home" title="Home" onClick={cancel}>
          <Icon name="home" size={22} />
        </button>
        <Logo />
        <button className="btn tiny ghost" onClick={cancel}>
          Cancel
        </button>
      </header>
      <div className="card-panel setup-form match-card">
        <div className="match-cat" style={{ '--cat': catColor(cat) } as React.CSSProperties}>
          <Cat cat={cat} size={56} />
        </div>
        {state.status === 'error' ? (
          <>
            <p className="problem">{state.error === 'replaced' ? 'Open in another tab' : "Can't reach the server"}</p>
            <button type="button" className="btn primary big" onClick={cancel}>
              Back
            </button>
          </>
        ) : (
          <>
            <p className="match-status" role="status" aria-live="polite">
              <span className="match-dot" aria-hidden />
              {state.status === 'connecting' ? 'Connecting…' : 'Finding a player…'}
            </p>
            {slow && (
              <div className="match-fallback">
                <p className="match-sub">No one else in queue right now</p>
                <button
                  type="button"
                  className="btn primary big"
                  onClick={() => {
                    connRef.current?.cancel()
                    onPrivateRoom()
                  }}
                >
                  Create private room
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  )
}

// --- side chat (persists across rounds and post-game Results) -----------------------

function ChatDock({ messages, you, onSend }: { messages: ChatMsg[]; you: string; onSend: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [seen, setSeen] = useState(messages.length)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setSeen(messages.length)
      const el = listRef.current
      if (el) el.scrollTop = el.scrollHeight
    }
  }, [open, messages.length])

  const unread = open ? 0 : Math.max(0, messages.slice(seen).filter((m) => m.playerId !== you).length)
  const last = messages.length > 0 ? messages[messages.length - 1] : null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = text.trim()
    if (!trimmed) return
    onSend(trimmed)
    setText('')
    inputRef.current?.focus()
  }

  return (
    <>
      <div className="chat-strip-wrap">
        <button
          type="button"
          className={'chat-strip' + (unread > 0 ? ' fresh' : '')}
          aria-label={unread ? `Open chat (${unread} unread)` : 'Open chat'}
          aria-expanded={open}
          onClick={() => {
            setSeen(messages.length)
            setOpen(true)
          }}
        >
          {last ? (
            <>
              <Cat cat={last.cat} size={20} />
              <span className="chat-preview">
                <b>{last.playerId === you ? 'You' : last.name}:</b> {last.text}
              </span>
            </>
          ) : (
            <>
              <Icon name="chat" size={17} />
              <span className="chat-preview muted">Chat…</span>
            </>
          )}
          {unread > 0 ? (
            <span className="chat-strip-badge">{unread > 9 ? '9+' : unread}</span>
          ) : (
            last && <Icon name="chat" size={16} />
          )}
        </button>
      </div>
      {open && (
        <div className="chat-backdrop" onClick={() => setOpen(false)}>
          <div className="card-panel chat-drawer" role="dialog" aria-label="Chat" onClick={(e) => e.stopPropagation()}>
            <header className="chat-head">
              <span className="chat-title">Chat</span>
              <button type="button" className="chat-close" aria-label="Close chat" onClick={() => setOpen(false)}>
                <Icon name="close" size={18} />
              </button>
            </header>
            <div className="chat-list" ref={listRef}>
              {messages.length === 0 ? (
                <p className="chat-empty">Say hi</p>
              ) : (
                messages.map((m) => {
                  const mine = m.playerId === you
                  return (
                    <div key={m.id} className={'chat-msg' + (mine ? ' mine' : '')}>
                      {!mine && (
                        <span className="chat-who" style={{ '--cat': catColor(m.cat) } as React.CSSProperties}>
                          <Cat cat={m.cat} size={18} />
                          <span>{m.name}</span>
                        </span>
                      )}
                      <p className="chat-bubble">{m.text}</p>
                    </div>
                  )
                })
              )}
            </div>
            <form className="chat-form" onSubmit={submit}>
              <input
                ref={inputRef}
                type="text"
                value={text}
                maxLength={160}
                placeholder="Message…"
                aria-label="Chat message"
                autoComplete="off"
                autoFocus
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setText(e.target.value)}
              />
              <button type="submit" className="btn primary tiny" disabled={!text.trim()}>
                Send
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
