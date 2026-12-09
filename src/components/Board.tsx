import type { Song } from '../types'
import type { ClipState } from '../youtube'
import { Icon } from './Icon'

interface Props {
  year: number
  songs: Song[]
  order: number[]
  revealed: number
  clip: ClipState
  unavailable: Set<string>
  selected?: number | null
  onSelect?: (song: number) => void
  onPlay: (song: number) => void
  /** Flip the newest card in (reveal phase only). */
  animateLast?: boolean
}

export const songKey = (year: number, i: number) => `${year}:${i}`

export function Board({ year, songs, order, revealed, clip, unavailable, selected, onSelect, onPlay, animateLast }: Props) {
  return (
    <ol className={'board' + (onSelect ? ' picking' : '')} aria-label={`Songs of ${year}`}>
      {order.map((songIdx, slot) => {
        if (slot >= revealed) {
          return (
            <li key={slot} className="slot empty" aria-label="Not revealed yet" />
          )
        }
        const s = songs[songIdx]
        const key = songKey(year, songIdx)
        const playing = clip.key === key && (clip.status === 'playing' || clip.status === 'loading')
        const isNew = animateLast && slot === revealed - 1
        const noClip = unavailable.has(key) || (clip.key === key && clip.status === 'unavailable')
        const face = (
          <>
            <span className="title">{s.title}</span>
            {s.isFilm && <span className="film">{s.film}</span>}
          </>
        )
        return (
          <li key={slot} className={'slot filled' + (isNew ? ' flip' : '') + (selected === songIdx ? ' selected' : '') + (playing ? ' playing' : '')}>
            {onSelect ? (
              <button className="face" aria-pressed={selected === songIdx} onClick={() => onSelect(songIdx)}>
                {face}
              </button>
            ) : (
              <div className="face">{face}</div>
            )}
            <button
              className={'play' + (playing ? ' on' : '') + (noClip ? ' off' : '')}
              aria-label={noClip ? 'Clip unavailable' : `Play clip of ${s.title}`}
              title={noClip ? 'Clip unavailable' : 'Play clip'}
              onClick={(e) => {
                e.stopPropagation()
                onPlay(songIdx)
              }}
            >
              {playing ? <Bars /> : <Icon name="play" size={18} />}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function Bars() {
  return (
    <span className="eq" aria-hidden>
      <i />
      <i />
      <i />
    </span>
  )
}
