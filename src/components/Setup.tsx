import { useEffect, useRef, useState } from 'react'
import { modes, yearsFor } from '../data'
import { loadPlayers, savePlayers } from '../storage'
import { CATS, Cat, catColor } from './Cat'
import type { GameState, Mode } from '../types'
import { Icon } from './Icon'
import { MODES } from '../modes'

export const MAX_PLAYERS = 8

interface Props {
  mode: Mode
  onMode: (m: Mode) => void
  /** Head to head unlocked (5 taps on the logo toggle it via onSecret). */
  h2h?: boolean
  onSecret?: () => void
  saved: GameState | null
  onResume: () => void
  onDiscard: () => void
  onStart: (players: string[], avatars: number[] | null, startYear: number, mode: Mode) => void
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

export function Setup({ mode, onMode, h2h, onSecret, saved, onResume, onDiscard, onStart }: Props) {
  const shown: Mode[] = h2h ? [...modes, 'h2h'] : modes
  const years = yearsFor(mode)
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
  // The year grid opens in a popup over the start screen, so the screen itself never grows or scrolls.
  const [yearsOpen, setYearsOpen] = useState(false)
  const yearDlg = useRef<HTMLDialogElement>(null)
  const solo = names.length === 1

  useEffect(() => {
    const d = yearDlg.current
    if (!d) return
    if (yearsOpen && !d.open) {
      d.showModal()
      d.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    } else if (!yearsOpen && d.open) d.close()
  }, [yearsOpen])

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

  return (
    <main className="setup">
      <header className="setup-head">
        <Logo onSecret={onSecret} />
      </header>

      {saved && (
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
          savePlayers(names.length, cats)
          onStart(
            names.map((n, i) => n.trim() || `Player ${i + 1}`),
            solo ? null : cats,
            start,
            mode,
          )
        }}
      >
        <div className="field">
          <span className="label">Players</span>
          <div className="stepper">
            <button type="button" className="btn round" aria-label="Fewer players" onClick={() => setCount(names.length - 1)} disabled={names.length <= 1}>
              <Icon name="minus" />
            </button>
            <output aria-live="polite">{names.length}</output>
            <button type="button" className="btn round" aria-label="More players" onClick={() => setCount(names.length + 1)} disabled={names.length >= MAX_PLAYERS}>
              <Icon name="plus" />
            </button>
          </div>
        </div>

        {!solo && (
          // Five or more players sit in two columns, so eight still fit without scrolling.
          <ul className={'players' + (names.length > 4 ? ' two' : '')}>
            {names.map((n, i) => (
              <li key={i} className={choosing === i ? 'choosing' : undefined}>
                <div className="player-row">
                  <button
                    type="button"
                    className={'cat-btn' + (i === 0 && catHint ? ' hinting' : '')}
                    style={{ '--cat': catColor(cats[i]) } as React.CSSProperties}
                    aria-label={`Choose a cat for player ${i + 1}`}
                    aria-expanded={choosing === i}
                    title="Choose a cat"
                    onClick={() => {
                      setChoosing(choosing === i ? null : i)
                      setCatHint(false)
                    }}
                  >
                    <Cat cat={cats[i]} size={40} />
                  </button>
                  {i === 0 && catHint && (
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
                    aria-label={`Player ${i + 1}`}
                    placeholder={`Player ${i + 1}`}
                    value={n}
                    maxLength={16}
                    onFocus={() => (setChoosing(null), setCatHint(false))}
                    onChange={(e) => setNames((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
                  />
                </div>
                {choosing === i && (
                  <div className="cat-choices" role="radiogroup" aria-label={`Cat for player ${i + 1}`}>
                    {CATS.map((c, k) => {
                      const owner = cats.findIndex((x, j) => j !== i && x === k)
                      return (
                        <button
                          type="button"
                          key={c.name}
                          role="radio"
                          aria-checked={cats[i] === k}
                          aria-label={c.name}
                          title={owner >= 0 ? `Swap with ${names[owner].trim() || `Player ${owner + 1}`}` : c.name}
                          className={'cat-choice' + (cats[i] === k ? ' on' : '') + (owner >= 0 ? ' taken' : '')}
                          style={{ '--cat': c.color } as React.CSSProperties}
                          onClick={() => chooseCat(i, k)}
                        >
                          <Cat cat={k} size={48} />
                        </button>
                      )
                    })}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {shown.length > 1 && (
          <div className="field mode-field">
            <div className={'modes' + (shown.length > 2 ? ' three' : '')} role="radiogroup" aria-label="Game mode">
              {shown.map((m) => (
                <button
                  type="button"
                  key={m}
                  role="radio"
                  aria-checked={mode === m}
                  aria-describedby="mode-desc"
                  className={'mode-btn mode-' + m + (mode === m ? ' on' : '')}
                  onClick={() => onMode(m)}
                >
                  <Icon name={m === 'cult' ? 'disc' : m === 'h2h' ? 'play' : 'star'} size={18} />
                  {MODES[m].name}
                </button>
              ))}
            </div>
            {/* the chosen mode's description stays on screen (pranjal's wording) */}
            <p id="mode-desc" key={mode} className="mode-desc" aria-live="polite">
              {MODES[mode].tip}
            </p>
          </div>
        )}

        {/* head to head draws pairs from every year, so it has no start year */}
        {mode !== 'h2h' && (
          <div className="field">
            <span className="label">Start year</span>
            <button
              type="button"
              className={'year-pick' + (yearsOpen ? ' open' : '')}
              aria-expanded={yearsOpen}
              aria-controls="year-grid"
              aria-haspopup="dialog"
              aria-label={`Start year ${start}`}
              onClick={() => setYearsOpen(!yearsOpen)}
            >
              {start}
              <Icon name="chevron" size={18} />
            </button>
          </div>
        )}

        <button type="submit" className="btn primary big">
          Start
        </button>
      </form>

      <dialog
        ref={yearDlg}
        id="year-grid"
        className="year-dlg"
        aria-label="Start year"
        onCancel={(e) => (e.preventDefault(), setYearsOpen(false))}
        // a tap on the dimmed backdrop (the dialog element itself, outside its panel) closes it
        onClick={(e) => e.target === e.currentTarget && setYearsOpen(false)}
      >
        <div className="year-panel">
          <div className="year-grid" role="radiogroup" aria-label="Start year">
            {years.map((y, i) => (
              <button
                type="button"
                key={y}
                role="radio"
                aria-checked={y === start}
                className={'year-chip' + (y === start ? ' on' : '')}
                // first year sits in its own column so every row starts on a round year
                style={i === 0 ? ({ '--c5': (y % 5) + 1 } as React.CSSProperties) : undefined}
                onClick={() => {
                  setStartYear(y)
                  setYearsOpen(false)
                }}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </main>
  )
}

/** Taps on the logo within this long of each other count toward the 5 that toggle head to head. */
const SECRET_GAP_MS = 1500

export function Logo({ onSecret }: { onSecret?: () => void }) {
  const taps = useRef({ n: 0, at: 0 })
  const tap = () => {
    const t = taps.current
    const now = Date.now()
    t.n = now - t.at < SECRET_GAP_MS ? t.n + 1 : 1
    t.at = now
    if (t.n >= 5) {
      t.n = 0
      onSecret?.()
    }
  }
  return (
    <h1 className="logo" aria-label="pickone" onClick={onSecret ? tap : undefined}>
      pick<span>one</span>
    </h1>
  )
}
