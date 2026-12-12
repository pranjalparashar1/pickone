import type { GameState, Song } from '../types'
import type { ClipState } from '../youtube'
import { Board } from './Board'

interface Props {
  game: GameState
  songs: Song[]
  clip: ClipState
  unavailable: Set<string>
  onToggle: (song: number) => void
  onNext: () => void
}

export function Answer({ game, songs, clip, unavailable, onToggle, onNext }: Props) {
  const result = game.results[game.results.length - 1]
  const ranked = songs.map((_, i) => i).sort((a, b) => songs[b].views - songs[a].views)
  const last = game.round + 1 >= game.years.length

  return (
    <main className="round-main">
      <Board
        year={result.year}
        songs={songs}
        order={ranked}
        revealed={ranked.length}
        clip={clip}
        unavailable={unavailable}
        onToggle={onToggle}
        result={result}
        players={game.players.length === 1 ? ['Picked'] : game.players}
      />
      <footer className="actions">
        <button className="btn primary big" onClick={onNext}>
          {last ? 'Finish' : `Next · ${game.years[game.round + 1]}`}
        </button>
      </footer>
    </main>
  )
}
