import { useState } from 'react'
import { Cat, catColor } from './Cat'
import { HowToPlayModal } from './HowToPlay'
import { Icon } from './Icon'

interface Props {
  year: number
  /** Head to head: show the round, not a year (pairs come from any years). */
  byRound?: boolean
  round: number
  totalRounds: number
  players: string[]
  avatars?: number[]
  /** Player whose turn it is to pick, if any. */
  picker?: number | null
  scores: number[]
  /** Rounds scored so far (solo shows correct/rounds). */
  played: number
  volume: number
  onVolume: (v: number) => void
  onEnd: () => void
  onHome: () => void
  /** Online: who has locked in this round (lit) and who hasn't (dimmed). */
  lit?: boolean[]
  /** Online: players whose device has dropped out. */
  away?: boolean[]
  /** Online: the End button leaves the room. */
  endLabel?: string
}

export function Header({ year, byRound, round, totalRounds, players, avatars, picker, scores, played, volume, onVolume, onEnd, onHome, lit, away, endLabel = 'End' }: Props) {
  const [confirm, setConfirm] = useState(false)
  const [help, setHelp] = useState(false)
  const [lastOn, setLastOn] = useState(volume || 80)
  const solo = players.length === 1
  return (
    <header className="game-head">
      <button className="home-btn" aria-label="Home" title="Home" onClick={onHome}>
        <Icon name="home" size={22} />
      </button>
      <span className="year" aria-label={byRound ? `Round ${round + 1} of ${totalRounds}` : `Year ${year}, round ${round + 1} of ${totalRounds}`} title={`Round ${round + 1} of ${totalRounds}`}>
        {byRound ? `${round + 1}/${totalRounds}` : year}
      </span>
      <div className="head-right">
        <ul className="strip" aria-label="Scores">
          {solo ? (
            <li title="Correct / rounds">
              <b>
                {scores[0]}/{played}
              </b>
            </li>
          ) : (
            players.map((p, i) => (
              <li
                key={i}
                title={p}
                className={[picker === i || lit?.[i] ? 'turn' : '', lit && !lit[i] ? 'dim' : '', away?.[i] ? 'away' : ''].filter(Boolean).join(' ') || undefined}
                style={avatars ? ({ '--cat': catColor(avatars[i]) } as React.CSSProperties) : undefined}
              >
                {avatars && <Cat cat={avatars[i]} size={22} />}
                <span className="pn">{p}</span>
                <b>{scores[i]}</b>
              </li>
            ))
          )}
        </ul>
        <div className="head-ctl">
        <button
          type="button"
          className="help-btn"
          aria-label="How to play"
          title="How to play"
          onClick={() => setHelp(true)}
        >
          ?
        </button>
        <div className="vol">
          <button
            className="vol-btn"
            aria-label={volume ? 'Mute' : 'Unmute'}
            title={volume ? 'Mute' : 'Unmute'}
            onClick={() => {
              if (volume) setLastOn(volume)
              onVolume(volume ? 0 : lastOn)
            }}
          >
            <Icon name={volume ? 'volume' : 'mute'} size={20} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={volume}
            aria-label="Volume"
            onChange={(e) => onVolume(Number(e.target.value))}
          />
        </div>
        <button
          className={'btn tiny' + (confirm ? ' danger' : ' ghost')}
          onClick={() => (confirm ? onEnd() : setConfirm(true))}
          onBlur={() => setConfirm(false)}
        >
          {confirm ? `Yes, ${endLabel.toLowerCase()}` : endLabel}
        </button>
        </div>
      </div>
      {help && <HowToPlayModal dismissible onPlay={() => setHelp(false)} />}
    </header>
  )
}
