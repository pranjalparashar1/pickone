import { useEffect, useState } from 'react'
import type { GameState, Song } from '../types'
import type { ClipState } from '../youtube'
import { Board } from './Board'

interface Props {
  game: GameState
  /** The winner is playing and its title is still held back; the rest of the ranking waits too. */
  hush: boolean
  songs: Song[]
  clip: ClipState
  unavailable: Set<string>
  onToggle: (song: number) => void
  onNext: () => void
}

export function Answer({ game, hush, songs, clip, unavailable, onToggle, onNext }: Props) {
  const result = game.results[game.results.length - 1]
  const ranked = songs.map((_, i) => i).sort((a, b) => songs[b].views - songs[a].views)
  const last = game.round + 1 >= game.years.length
  const [settled, setSettled] = useState(false)
  // The ranking lands once the title is out; losing cards step back after that.
  useEffect(() => {
    if (hush) return
    const t = window.setTimeout(() => setSettled(true), 1500)
    return () => window.clearTimeout(t)
  }, [hush])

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
        settled={settled && !hush}
        hush={hush}
      />
      <footer className="actions">
        <button className="btn primary big" onClick={onNext}>
          {last ? 'Finish' : `Next · ${game.years[game.round + 1]}`}
        </button>
      </footer>
    </main>
  )
}
