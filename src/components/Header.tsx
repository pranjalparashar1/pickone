import { useState } from 'react'
import { Icon } from './Icon'

interface Props {
  year: number
  round: number
  totalRounds: number
  players: string[]
  scores: number[]
  /** Rounds scored so far (solo shows correct/rounds). */
  played: number
  volume: number
  onVolume: (v: number) => void
  onEnd: () => void
}

export function Header({ year, round, totalRounds, players, scores, played, volume, onVolume, onEnd }: Props) {
  const [confirm, setConfirm] = useState(false)
  const [lastOn, setLastOn] = useState(volume || 80)
  const solo = players.length === 1
  return (
    <header className="game-head">
      <span className="year" aria-label={`Year ${year}, round ${round + 1} of ${totalRounds}`} title={`Round ${round + 1} of ${totalRounds}`}>
        {year}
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
              <li key={i} title={p}>
                <span className="pn">{p}</span>
                <b>{scores[i]}</b>
              </li>
            ))
          )}
        </ul>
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
            style={{ ['--v' as string]: `${volume}%` }}
            onChange={(e) => onVolume(Number(e.target.value))}
          />
        </div>
        <button
          className={'btn tiny' + (confirm ? ' danger' : ' ghost')}
          onClick={() => (confirm ? onEnd() : setConfirm(true))}
          onBlur={() => setConfirm(false)}
        >
          {confirm ? 'Yes, end' : 'End'}
        </button>
      </div>
    </header>
  )
}
