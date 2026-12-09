import { endStats } from '../game'
import type { GameState } from '../types'

interface Props {
  game: GameState
  onAgain: () => void
  onSetup: () => void
}

export function EndScreen({ game, onAgain, onSetup }: Props) {
  const st = endStats(game)
  return (
    <main className="end">
      {st.winners.length ? (
        <h1 className="logo">
          {st.winners.join(' & ')} <span>{st.winners.length > 1 ? 'win' : 'wins'}</span>
        </h1>
      ) : (
        <h1 className="logo">{game.results.length ? <>Nobody <span>scored</span></> : 'No rounds played'}</h1>
      )}
      <ol className="card-panel leader final">
        {st.players.map((p, i) => (
          <li key={i}>
            <span>{p.name}</span>
            <b>{p.score}</b>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button className="btn ghost" onClick={onSetup}>
          New game
        </button>
        <button className="btn primary" onClick={onAgain}>
          Play again
        </button>
      </div>
    </main>
  )
}
