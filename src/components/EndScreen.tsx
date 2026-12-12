import { endStats } from '../game'
import type { GameState } from '../types'

interface Props {
  game: GameState
  onAgain: () => void
  onSetup: () => void
}

export function EndScreen({ game, onAgain, onSetup }: Props) {
  const st = endStats(game)
  const solo = game.players.length === 1
  return (
    <main className="end">
      {solo ? (
        <h1 className="logo solo-score" aria-label={`${st.players[0].score} correct out of ${game.results.length}`}>
          {st.players[0].score}
          <span>/{game.results.length}</span>
        </h1>
      ) : st.winners.length ? (
        <h1 className="logo">
          {st.winners.join(' & ')} <span>{st.winners.length > 1 ? 'win' : 'wins'}</span>
        </h1>
      ) : (
        <h1 className="logo">{game.results.length ? <>Nobody <span>scored</span></> : 'No rounds played'}</h1>
      )}
      {!solo && (
      <ol className="card-panel leader final">
        {st.players.map((p, i) => (
          <li key={i}>
            <span>{p.name}</span>
            <b>{p.score}</b>
          </li>
        ))}
      </ol>
      )}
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
