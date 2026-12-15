import type { Catalog, Mode, Song, SongId } from './types'

/** A song's id: its video id, which is unique across both datasets. Songs without a clip (only possible in
 *  hand-made data) fall back to year and title. */
export function songId(s: Song): SongId {
  return s.videoId ?? `${s.year}:${s.title}`
}

function byYear(list: Song[]) {
  const m = new Map<number, Song[]>()
  for (const s of list) m.set(s.year, [...(m.get(s.year) ?? []), s])
  for (const l of m.values()) l.sort((a, b) => b.views - a.views)
  return m
}

/** Builds the catalog from the two datasets. Pure: no bundler features, so a server can call it too. */
export function makeCatalog(classic: Song[], cult: Song[]): Catalog {
  const maps: Record<Mode, Map<number, Song[]>> = { classic: byYear(classic), cult: byYear(cult), h2h: byYear([...classic, ...cult]) }
  const pool = [...maps.h2h.values()].flat().sort((a, b) => b.views - a.views)
  const ids = new Map<SongId, Song>()
  for (const s of pool) ids.set(songId(s), s)
  return {
    years: (mode) => [...maps[mode].keys()].sort((a, b) => a - b),
    songs: (year, mode) => (mode === 'h2h' ? [] : (maps[mode].get(year) ?? [])),
    h2hPool: () => pool,
    byId: (id) => ids.get(id),
  }
}
