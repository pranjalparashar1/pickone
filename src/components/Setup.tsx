import { useEffect, useState } from 'react'
import { modes, yearsFor } from '../data'
import { loadPlayers, savePlayers } from '../storage'
import { CATS, Cat, catColor } from './Cat'
import type { GameState, Mode } from '../types'
import { Icon } from './Icon'
import { ModePicker, YearPicker } from './Pickers'
import { cleanCode, isRoomCode } from '../online/net'

export const MAX_PLAYERS = 8

interface Props {
  mode: Mode
  onMode: (m: Mode) => void
  saved: GameState | null
  onResume: () => void
  onDiscard: () => void
  onStart: (players: string[], avatars: number[] | null, startYear: number, mode: Mode) => void
  /** Online: the Pass & play / Online switch is shown when onOnline is given. */
  online?: boolean
  onOnline?: (on: boolean) => void
  /** Online: this device's player, remembered from the last room. */
  me?: { name: string; cat: number }
  /** Online: make a room (start screen) or take a seat in one (a room link: `join`). */
  onCreate?: (name: string, cat: number, mode: Mode, startYear: number) => void
  join?: boolean
  onJoin?: (name: string, cat: number) => void
  /** Online: join a friend's room by its code (start screen). */
  onJoinCode?: (code: string, name: string, cat: number) => void
  /** Online: jump into the random matchmaking queue for the selected mode. */
  onRandom?: (name: string, cat: number, mode: Mode, startYear: number) => void
  /** Number of players currently waiting in the random queue (for the live badge). */
  waiting?: number
  /** Online: waiting on the server, and what went wrong if it failed. */
  busy?: boolean
  error?: string | null
}

/** Default cats: each player gets the first cat nobody else has (repeats only past four players). */
function fillCats(n: number, prev: number[]): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const p = prev[i]
    if (p != null && p >= 0 && p < CATS.length && (!out.includes(p) || out.length >= CATS.length)) out.push(p)
    else out.push([...CATS.keys()].find((c) => !out.includes(c)) ?? i % CATS.length)
  }
  return out
}

export function Setup({ mode, onMode, saved, onResume, onDiscard, onStart, online, onOnline, me, onCreate, join, onJoin, onJoinCode, onRandom, waiting = 0, busy, error }: Props) {
  const shown: Mode[] = modes.filter((m) => m !== 'h2h')
  const years = yearsFor(mode)
  // Online (or joining by a link) there is one player on this device: you.
  const single = !!(online || join)
  const [myName, setMyName] = useState(me?.name ?? '')
  const [myCat, setMyCat] = useState(me?.cat ?? 0)
  const [code, setCode] = useState('')
  const [onlineTab, setOnlineTab] = useState<'create' | 'join'>('create')
  const joinCode = () => {
    if (busy || !isRoomCode(code)) return
    onJoinCode?.(code, myName.trim() || CATS[myCat].name, myCat)
  }
  const [init] = useState(loadPlayers)
  // Names start blank (placeholders say Player 1, 2, ...): no name carries over from an earlier game.
  const [names, setNames] = useState<string[]>(() => Array(Math.max(1, Math.min(MAX_PLAYERS, init.count))).fill(''))
  const [cats, setCats] = useState<number[]>(() => fillCats(names.length, init.avatars))
  const [choosing, setChoosing] = useState<number | null>(null)
  const [startYear, setStartYear] = useState(years[0] ?? 1980)
  // Cult classic covers fewer years: a start year outside the mode's range moves to its nearest end.
  const start = years.length ? Math.min(Math.max(startYear, years[0]), years[years.length - 1]) : startYear
  // "Pick a color!" bubble beside the first cat whenever the game goes multiplayer, until a cat or name is tapped.
  const [catHint, setCatHint] = useState(() => init.count > 1)
  const solo = names.length === 1

  // The cat picker floats over the list; a tap anywhere else (or Escape) closes it.
  useEffect(() => {
    if (choosing == null) return
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.cat-choices, .cat-btn')) setChoosing(null)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setChoosing(null)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [choosing])

  const setCount = (c: number) => {
    const n = Math.max(1, Math.min(MAX_PLAYERS, c))
    if (names.length === 1 && n > 1) setCatHint(true)
    if (n === 1) setCatHint(false)
    setNames((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? ''))
    setCats((prev) => fillCats(n, prev.slice(0, n)))
    setChoosing(null)
  }

  /** Give player i a cat; whoever had it takes player i's old cat. */
  const chooseCat = (i: number, cat: number) => {
    setCats((prev) => {
      const next = [...prev]
      const other = prev.findIndex((c, j) => j !== i && c === cat)
      if (other >= 0) next[other] = prev[i]
      next[i] = cat
      return next
    })
    setChoosing(null)
  }

  if (years.length === 0) {
    return (
      <main className="setup">
        <Logo />
        <p>No song data found. Add data/songs.json (see README).</p>
      </main>
    )
  }

  /** One player's row: their cat (tap to choose another) and their name. */
  const row = (i: number, name: string, cat: number, setName: (v: string) => void, setCat: (c: number) => void, others: number[], placeholder: string) => (
    <li key={i} className={choosing === i ? 'choosing' : undefined}>
      <div className="player-row">
        <button
          type="button"
          className={'cat-btn' + (i === 0 && catHint && !single ? ' hinting' : '')}
          style={{ '--cat': catColor(cat) } as React.CSSProperties}
          aria-label={`Choose a cat for ${placeholder.toLowerCase()}`}
          aria-expanded={choosing === i}
          title="Choose a cat"
          onClick={() => {
            setChoosing(choosing === i ? null : i)
            setCatHint(false)
          }}
        >
          <Cat cat={cat} size={40} />
        </button>
        {i === 0 && catHint && !single && (
          <span className="cat-hint" role="status">
            Pick a color!
          </span>
        )}
        {/* Not called a "name" anywhere the browser looks (label, name, id), and autocomplete off:
            Chrome read "Name of player 1" as a person's full-name field and offered saved addresses. */}
        <input
          type="text"
          name={`pickone-player-${i + 1}`}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="words"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          data-form-type="other"
          aria-label={placeholder}
          placeholder={placeholder}
          value={name}
          maxLength={16}
          onFocus={() => (setChoosing(null), setCatHint(false))}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {choosing === i && (
        <div className="cat-choices" role="radiogroup" aria-label={`Cat for ${placeholder.toLowerCase()}`}>
          {CATS.map((c, k) => {
            const owner = others.indexOf(k)
            return (
              <button
                type="button"
                key={c.name}
                role="radio"
                aria-checked={cat === k}
                aria-label={c.name}
                title={owner >= 0 ? `Swap with ${names[owner]?.trim() || `Player ${owner + 1}`}` : c.name}
                className={'cat-choice' + (cat === k ? ' on' : '') + (owner >= 0 ? ' taken' : '')}
                style={{ '--cat': c.color } as React.CSSProperties}
                onClick={() => (setCat(k), setChoosing(null))}
              >
                <Cat cat={k} size={48} />
              </button>
            )
          })}
        </div>
      )}
    </li>
  )

  return (
    <main className="setup">
      <header className="setup-head">
        <Logo />
      </header>

      {!join && saved && (
        <div className="resume row">
          <button className="btn primary" onClick={onResume} title={saved.players.join(', ')}>
            Resume {saved.mode === 'h2h' ? `round ${saved.round + 1}` : saved.rounds[saved.round]?.year}
          </button>
          <button className="btn ghost" onClick={onDiscard}>
            New game
          </button>
        </div>
      )}

      <form
        className="card-panel setup-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (busy) return
          // A blank name online becomes the cat's name, so nobody has to type to play.
          const mine = myName.trim() || CATS[myCat].name
          if (join) return onJoin?.(mine, myCat)
          if (online && onlineTab === 'join' && onJoinCode) return joinCode()
          if (online) return onRandom ? onRandom(myName.trim(), myCat, mode, start) : onCreate?.(mine, myCat, mode, start)
          savePlayers(names.length, cats)
          onStart(
            names.map((n, i) => n.trim() || `Player ${i + 1}`),
            solo ? null : cats,
            start,
            mode,
          )
        }}
      >
        {onOnline && !join && (
          <div className="where where-full" role="radiogroup" aria-label="Where you play">
            <button type="button" role="radio" aria-checked={!online} className={!online ? 'on' : undefined} onClick={() => onOnline(false)}>
              Pass & play
            </button>
            <button type="button" role="radio" aria-checked={!!online} className={online ? 'on' : undefined} onClick={() => onOnline(true)}>
              Online
            </button>
          </div>
        )}

        {online && !join && onJoinCode && !onRandom && (
          <div className="where where-sub" role="radiogroup" aria-label="Online">
            <button type="button" role="radio" aria-checked={onlineTab === 'create'} className={onlineTab === 'create' ? 'on' : undefined} onClick={() => setOnlineTab('create')}>
              Create room
            </button>
            <button type="button" role="radio" aria-checked={onlineTab === 'join'} className={onlineTab === 'join' ? 'on' : undefined} onClick={() => setOnlineTab('join')}>
              Join
            </button>
          </div>
        )}

        {!single && (
          <div className="field">
            <span className="label">Players</span>
            <div className="stepper" role="group" aria-label="Players">
              <button type="button" className="btn round" aria-label="Fewer players" onClick={() => setCount(names.length - 1)} disabled={names.length <= 1}>
                <Icon name="minus" />
              </button>
              <output aria-live="polite">{names.length}</output>
              <button type="button" className="btn round" aria-label="More players" onClick={() => setCount(names.length + 1)} disabled={names.length >= MAX_PLAYERS}>
                <Icon name="plus" />
              </button>
            </div>
          </div>
        )}

        {single ? (
          <ul className="players">{row(0, myName, myCat, setMyName, setMyCat, [], 'Your name')}</ul>
        ) : (
          !solo && (
            // Five or more players sit in two columns, so eight still fit without scrolling.
            <ul className={'players' + (names.length > 4 ? ' two' : '')}>
              {names.map((n, i) =>
                row(
                  i,
                  n,
                  cats[i],
                  (v) => setNames((prev) => prev.map((p, j) => (j === i ? v : p))),
                  (k) => chooseCat(i, k),
                  cats.map((x, j) => (j === i ? -1 : x)),
                  `Player ${i + 1}`,
                ),
              )}
            </ul>
          )
        )}

        {online && !join && onJoinCode && !onRandom && onlineTab === 'join' ? (
          <>
            <div className="join-code join-code-solo">
              <input
                value={code}
                onChange={(e) => setCode(cleanCode(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    joinCode()
                  }
                }}
                placeholder="Room code"
                aria-label="Room code"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
              />
            </div>
            <button type="submit" className="btn primary big" disabled={busy || !isRoomCode(code)}>
              Join
            </button>
          </>
        ) : (
          <>
            {!join && shown.length > 1 && <ModePicker modes={shown} mode={mode} onMode={onMode} />}

            {/* head to head draws pairs from every year, so it has no start year; the row keeps its space
                (hidden) so switching modes only changes colours, never moves the text */}
            {!join && <YearPicker years={years} value={start} onChange={setStartYear} placeholder={mode === 'h2h'} />}

            {online && !join && onRandom ? (
              <>
                <button type="submit" className="btn primary big" disabled={busy}>
                  <span>Play random</span>
                  {waiting > 0 && <span className="waiting-pill">{waiting} waiting</span>}
                </button>
                <button
                  type="button"
                  className="btn secondary big"
                  disabled={busy}
                  onClick={() => onCreate?.(myName.trim() || CATS[myCat].name, myCat, mode, start)}
                >
                  Create private room
                </button>
              </>
            ) : (
              <button type="submit" className="btn primary big" disabled={busy}>
                {join ? 'Join' : online ? 'Create room' : 'Start'}
              </button>
            )}
            {online && !join && onJoinCode && onRandom && (
              <div className="join-code">
                <input
                  value={code}
                  onChange={(e) => setCode(cleanCode(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      joinCode()
                    }
                  }}
                  placeholder="Room code"
                  aria-label="Room code"
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                />
                <button type="button" className="btn primary" disabled={busy || !isRoomCode(code)} onClick={joinCode}>
                  Join
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </main>
  )
}

export function Logo() {
  return (
    <h1 className="logo" aria-label="pickone">
      pick<span>one</span>
    </h1>
  )
}
