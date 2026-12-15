import { useEffect, useState } from 'react'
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
  const last = game.round + 1 >= game.rounds.length
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(true), 1500)
    return () => window.clearTimeout(t)
  }, [])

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
        avatars={game.players.length > 1 ? (game.avatars ?? game.players.map((_, i) => i)) : undefined}
        settled={settled}
      />
      <footer className="actions">
        <button className="btn primary big" onClick={onNext}>
          {last ? 'Finish' : game.mode === 'h2h' ? 'Next' : `Next · ${game.rounds[game.round + 1].year}`}
        </button>
      </footer>
    </main>
  )
}
