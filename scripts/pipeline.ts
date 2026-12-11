#!/usr/bin/env node
// Data pipeline for data/songs.json. Every view count and video id comes from
// the YouTube Data API v3. Nothing here guesses or invents them.
//
// Quota costs: search.list 100 units; playlistItems.list, videos.list and
// channels.list 1 unit per call (up to 50 items). Default quota: 10,000/day.
// So this pipeline avoids search wherever it can:
//
//   node scripts/pipeline.ts index [--full]
//     Lists every upload of the label channels in data/channels.json
//     (1 unit per 50 videos) into data/cache/channels/. Re-running only reads
//     new uploads until it reaches ones it already has. --full re-reads all.
//
//   node scripts/pipeline.ts resolve <year...> [--force] [--no-search] [--budget 9000]
//     For each song in data/candidates/<year>.json:
//       1. match it against the channel index offline (free),
//       2. look up views for the matches (1 unit per 50 videos, cached),
//       3. only if nothing matches, search YouTube (100 units, cached forever).
//     The same song is often on several channels (label, film channel,
//     re-uploads). All matching uploads are compared and the single most-viewed
//     one is kept as the canonical upload; views are never summed.
//     Writes data/review/<year>.json for a person to check and approve.
//     Approved entries are left alone unless --force.
//
//   node scripts/pipeline.ts snapshot [--top 10] [--as-of YYYY-MM-DD] [--include-unreviewed]
//     Refetches views for every approved song in one run (one snapshot date),
//     keeps the top N per year, writes data/songs.json and a frozen copy in
//     data/snapshots/.
//
// Every run prints the units it used per call type and appends them to
// data/cache/quota-log.jsonl. Set YOUTUBE_API_KEY in the environment.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

const ROOT = new URL('..', import.meta.url).pathname
const DATA = join(ROOT, 'data')
const CACHE = join(DATA, 'cache')
const API = 'https://www.googleapis.com/youtube/v3'
// Placeholder until a person sets the hook by ear: most songs are past the intro by 1:00.
const DEFAULT_CLIP_START = 60

interface Candidate {
  title: string
  film: string | null
  isFilm: boolean
  singers: string[]
  composer?: string | null
  /** Optional custom search query, used only if the channel index has no match. */
  query?: string
  /** Search YouTube too, even when the channel index has a match (100 units). For big songs whose main upload may be outside the index. */
  alsoSearch?: boolean
  /** Optional shorter title to match against upload titles (e.g. the hook line uploads use). */
  matchTitle?: string
  /** Other spellings of the film name (filled in from the films list). */
  filmAliases?: string[]
  /** Optional: a video id found by hand. Still compared with other matches. */
  videoId?: string
  clipStart?: number
}

interface VideoInfo {
  videoId: string
  title: string
  channel: string
  views: number
  embeddable: boolean
  fetchedAt?: string
}

interface ReviewEntry extends Candidate {
  year: number
  videoId: string | null
  channel: string | null
  videoTitle: string | null
  /** Views when resolved, for review only. The snapshot refetches them. */
  viewsAtResolve: number | null
  /** How the match was found: channel index, search, or a hand-pasted id. */
  source?: 'index' | 'search' | 'manual'
  alternatives: VideoInfo[]
  clipStart: number | undefined
  approved: boolean
  note?: string
}

// ---------- args, API, quota ledger ----------

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const key = process.env.YOUTUBE_API_KEY
const COST: Record<string, number> = { search: 100, videos: 1, playlistItems: 1, channels: 1 }
const used: Record<string, { calls: number; units: number }> = {}
const totalUnits = () => Object.values(used).reduce((s, u) => s + u.units, 0)

async function api(path: string, params: Record<string, string>) {
  if (!key) throw new Error('Set YOUTUBE_API_KEY')
  const url = `${API}/${path}?${new URLSearchParams({ ...params, key })}`
  const res = await fetch(url)
  const u = (used[path] ??= { calls: 0, units: 0 })
  u.calls++
  u.units += COST[path] ?? 1
  if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`)
  return res.json() as Promise<any>
}

function report(cmd: string) {
  const parts = Object.entries(used).map(([k, v]) => `${k}: ${v.calls} calls = ${v.units} units`)
  console.log(`\nQuota used by this run: ${totalUnits()} units${parts.length ? ` (${parts.join('; ')})` : ''}`)
  if (totalUnits() > 0) {
    mkdirSync(CACHE, { recursive: true })
    appendFileSync(join(CACHE, 'quota-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), cmd, total: totalUnits(), used }) + '\n')
  }
}

// ---------- files and caches ----------

const readJson = <T,>(p: string, d: T): T => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : d)
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
const readGz = <T,>(p: string, d: T): T => (existsSync(p) ? (JSON.parse(gunzipSync(readFileSync(p)).toString('utf8')) as T) : d)
const writeGz = (p: string, v: unknown) => writeFileSync(p, gzipSync(JSON.stringify(v)))

mkdirSync(join(CACHE, 'channels'), { recursive: true })
const VIDEOS_PATH = join(CACHE, 'videos.json.gz')
const SEARCH_PATH = join(CACHE, 'search.json.gz')
const videoCache = readGz<Record<string, VideoInfo>>(VIDEOS_PATH, {})
const searchCache = readGz<Record<string, string[]>>(SEARCH_PATH, {})
const saveCaches = () => {
  writeGz(VIDEOS_PATH, videoCache)
  writeGz(SEARCH_PATH, searchCache)
}

/** Video details, from cache unless `fresh`. 1 unit per 50 uncached ids. */
async function videos(ids: string[], fresh = false): Promise<VideoInfo[]> {
  const uniq = [...new Set(ids)]
  const need = fresh ? uniq : uniq.filter((id) => !videoCache[id])
  const now = new Date().toISOString().slice(0, 10)
  for (let i = 0; i < need.length; i += 50) {
    const batch = need.slice(i, i + 50)
    const j = await api('videos', { part: 'snippet,statistics,status', id: batch.join(','), maxResults: '50' })
    for (const v of j.items ?? []) {
      videoCache[v.id] = {
        videoId: v.id,
        title: v.snippet.title,
        channel: v.snippet.channelTitle,
        views: Number(v.statistics.viewCount ?? 0),
        embeddable: v.status?.embeddable !== false,
        fetchedAt: now,
      }
    }
  }
  return uniq.map((id) => videoCache[id]).filter(Boolean)
}

/** Search, cached forever by query. 100 units when not cached. */
async function search(q: string): Promise<string[]> {
  if (searchCache[q]) return searchCache[q]
  const s = await api('search', { part: 'id', type: 'video', q, maxResults: '25', regionCode: 'IN', relevanceLanguage: 'hi' })
  searchCache[q] = (s.items ?? []).map((it: any) => it.id.videoId).filter(Boolean)
  return searchCache[q]
}

// ---------- channel index ----------

interface Channel {
  name: string
  uploads: string
}
interface ChannelIndex {
  fetchedAt: string
  items: [videoId: string, title: string][]
}
const channels = readJson<Channel[]>(join(DATA, 'channels.json'), [])
const indexPath = (c: Channel) => join(CACHE, 'channels', `${c.uploads}.json.gz`)

async function index() {
  const full = flag('full')
  for (const ch of channels) {
    const prev = readGz<ChannelIndex>(indexPath(ch), { fetchedAt: '', items: [] })
    const known = new Set(full ? [] : prev.items.map((i) => i[0]))
    const fresh: ChannelIndex['items'] = []
    let page: string | undefined
    let reachedKnown = false
    do {
      const j = await api('playlistItems', { part: 'snippet', playlistId: ch.uploads, maxResults: '50', ...(page ? { pageToken: page } : {}) })
      for (const it of j.items ?? []) {
        const id = it.snippet.resourceId.videoId
        if (known.has(id)) {
          reachedKnown = true
          break
        }
        fresh.push([id, it.snippet.title])
      }
      page = j.nextPageToken
    } while (page && !reachedKnown)
    const items = full ? fresh : [...fresh, ...prev.items]
    writeGz(indexPath(ch), { fetchedAt: new Date().toISOString().slice(0, 10), items })
    console.log(`${ch.name.padEnd(24)} ${String(items.length).padStart(6)} uploads (${fresh.length} new)`)
  }
}

// ---------- matching ----------

// Uploads that are not "the song itself".
const NOT_THE_SONG = /\b(cover|remix|reprise|lofi|lo-fi|slowed|reverb|karaoke|instrumental|jukebox|mashup|unplugged|8d|ringtone|status|whatsapp|dj|full album|all songs|nonstop|non-stop|medley|jhankar|revibe|recreated|recreation|female version|remake|2\.0|reaction|teaser|trailer|making of|behind the scenes|dialogue|scene|scenes|full movie|full movies|hindi movie|fight|movie in parts|birthday special|shorts|ytshorts)\b/i
const NEW_VERSION = /\bnew\b/i

const OFFICIAL = new RegExp(
  '^(' +
    [...channels.map((c) => c.name), 'Tips Music', 'Eros Now Music', 'Shemaroo Filmi Gaane', 'Times Music', 'Speed Records', 'Goldmines Gaane Sune Ansune', 'Bollywood Classics', "90's Gaane", 'Saregama Bollywood Classics', 'Venus']
      .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|') +
    '|.*VEVO)$',
  'i',
)

/** Lowercase, strip punctuation, fold common Hinglish spelling variants. */
export function norm(t: string) {
  return t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .replace(/(.)\1+/g, '$1')
        .replace(/(?<=..)h$/, '')
        .replace(/(?<=..[aeiou])n$/, '')
        .replace(/z/g, 'j')
        .replace(/w/g, 'v')
        .replace(/ph/g, 'f')
        .replace(/sh/g, 's')
        .replace(/e/g, 'i')
        .replace(/o/g, 'u'),
    )
    .join(' ')
}

const words = (t: string) => norm(t).split(' ').filter((w) => w.length > 1)

/** Share of `needle`'s words that appear in the normalised haystack. */
function overlap(needle: string, hayNorm: string) {
  const ws = words(needle)
  const hay = new Set(hayNorm.split(' '))
  return ws.filter((w) => hay.has(w)).length / Math.max(1, ws.length)
}

function titleOk(c: Candidate, videoTitle: string) {
  const hay = norm(videoTitle)
  if (overlap(c.matchTitle ?? c.title, hay) < 0.75) return false
  // For film songs the film name should appear too: catches same-title songs from other films.
  if (c.isFilm && c.film && [c.film, ...(c.filmAliases ?? [])].every((f) => overlap(f, hay) < 0.5)) return false
  // Non-film songs have no film name to check, so the singer must appear instead.
  if (!c.isFilm && c.singers[0] && overlap(c.singers[0], hay) < 0.5) return false
  const bad = videoTitle.match(NOT_THE_SONG)
  if (bad && !NOT_THE_SONG.test(c.title)) return false
  if (NEW_VERSION.test(videoTitle) && !NEW_VERSION.test(c.title)) return false
  return true
}

const plausible = (c: Candidate, v: VideoInfo) => v.embeddable && titleOk(c, v.title)

/**
 * The canonical upload: the single most-viewed plausible upload across every
 * channel it appears on, official or not. Unofficial picks get a review note.
 */
function pick(c: Candidate, found: VideoInfo[]) {
  const ok = found.filter((v) => plausible(c, v)).sort((a, b) => b.views - a.views)
  // The person chose "biggest upload, any channel" (Dec 2026): official channels get no preference.
  return { best: ok[0], ok }
}

// ---------- films ----------

interface FilmCandidate {
  film: string
  /** Other spellings uploads use, e.g. "Agnisakshi" for "Agni Sakshi". */
  aliases?: string[]
  /**
   * Lead actors. When given, an upload must name one of them too. This stops
   * short or common film names ("Ajay", "Krishna") and remakes with the same
   * name from pulling in other songs.
   */
  cast?: string[]
}
interface CandidateFile {
  /** The year's top-grossing films plus films with hit soundtracks. */
  films?: FilmCandidate[]
  /** Individual songs: non-film songs, and film songs worth naming explicitly. */
  songs?: Candidate[]
}

const MAX_PER_FILM = 8
/** Singer and composer names that upload titles put where a song name would be. */
const ARTISTS = ['Sonu Nigam', 'Udit Narayan', 'Alka Yagnik', 'Kumar Sanu', 'Nadeem Shravan', 'Anu Malik', 'Lata Mangeshkar', 'Asha Bhosle', 'Kavita Krishnamurthy', 'Abhijeet', 'Jatin Lalit', 'Anand Milind', 'Sadhana Sargam', 'Vinod Rathod', 'Poornima', 'Hariharan', 'A R Rahman', 'AR Rahman', 'Kishore Kumar', 'Mohammed Rafi', 'Rajesh Roshan', 'Viju Shah', 'Himesh Reshammiya', 'Shaan', 'KK', 'Sukhwinder Singh', 'Sudesh Bhosle', 'Jaspinder Narula', 'Kamaal Khan', 'Sapna Awasthi', 'Lata', 'Alka', 'Udit', 'Ila Arun', 'Anuradha Paudwal', 'Kavita Paudwal', 'Babul Supriyo', 'Mohammed Aziz', 'Shabbir Kumar', 'Amit Kumar', 'Suresh Wadkar', 'Shailendra Singh', 'Laxmikant Pyarelal', 'Laxmikant-Pyarelal', 'R D Burman', 'RD Burman', 'Bappi Lahiri', 'Kalyanji Anandji', 'Anand Bakshi', 'Kishore', 'Rafi', '80s', '80 s', '90s', '90 s']
const MIN_FILM_VIEWS = 100_000
const SEP = /\s*(?:\||｜|–|—|\s-\s|:|\(|\)|\[|\]|,|\bfrom\b|\bft\.?|\bfeat\.?)\s*/i
const FILLER = /\b(full|video|song|songs|lyrical|lyric|lyrics|audio|official|hd|4k|1080p|720p|movie|film|with lyrics|evergreen|hindi|bollywood|romantic|superhit|hit|hits|80s|80 s|90s|90 s|old|classic|music)\b/gi
const clean = (seg: string) => seg.replace(FILLER, ' ').replace(/\b(19|20)\d\d\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s\-–—.:|!]+$/, '')
const segments = (title: string) => title.split(SEP).map((x) => x.trim()).filter(Boolean)

/** True when a segment of the upload title is the film name (not just contains a word of it). */
export function filmIn(film: string, title: string) {
  const f = norm(film)
  const multi = f.includes(' ')
  return segments(title).some((seg) => {
    const x = norm(clean(seg))
    return x === f || (multi && ` ${x} `.includes(` ${f} `))
  })
}

/** The song name from an upload title: the first segment that isn't the film name. */
export function songTitleOf(f: FilmCandidate, title: string) {
  const names = [f.film, ...(f.aliases ?? [])]
  for (const seg of segments(title)) {
    const c = clean(seg)
    if (!c || names.some((n) => filmIn(n, c))) continue
    // Skip segments that are just actor names or labels, not the song.
    if (f.cast?.some((a) => overlap(c, norm(a)) === 1 || overlap(a, norm(c)) === 1)) continue
    if (/^(version|album|popular|original lp recording|best of\b.*|.*\bjukebox)$/i.test(c)) continue
    if (ARTISTS.some((a) => norm(a) === norm(c))) continue
    // Segments made only of singer/composer names, e.g. "Udit Narayan & Alka Yagnik".
    const artistWords = new Set(ARTISTS.flatMap((a) => words(a)))
    if (words(c).every((w) => artistWords.has(w))) continue
    if (/^title (track|song)$/i.test(c)) return f.film
    return c
  }
  return null
}

/**
 * Group a film's uploads by song. The same song is often on several channels
 * or under slightly different titles; each group is sorted most-viewed first,
 * so group[0] is the canonical upload. Views are never summed.
 */
function groupBySong(f: FilmCandidate, vids: VideoInfo[]) {
  const groups: { key: string[]; vids: VideoInfo[] }[] = []
  for (const v of vids.filter((v) => v.embeddable).sort((a, b) => b.views - a.views)) {
    const key = words(songTitleOf(f, v.title) ?? f.film)
    if (!key.length) continue
    const g = groups.find((g) => {
      const [a, b] = g.key.length <= key.length ? [g.key, key] : [key, g.key]
      const [ja, jb] = [a.join(''), b.join('')]
      return (a.length >= Math.min(2, b.length) && a.every((w) => b.includes(w))) || ja === jb || (ja.length >= 10 && jb.startsWith(ja))
    })
    if (g) g.vids.push(v)
    else groups.push({ key, vids: [v] })
  }
  return groups.map((g) => g.vids).sort((a, b) => b[0].views - a[0].views)
}

// ---------- resolve ----------

async function resolve(years: number[]) {
  const budget = Number(opt('budget', '9000'))
  const allowSearch = !flag('no-search')
  mkdirSync(join(DATA, 'review'), { recursive: true })

  // Load the channel index once, pre-normalised.
  const idx: { id: string; title: string; n: string }[] = []
  for (const ch of channels) for (const [id, title] of readGz<ChannelIndex>(indexPath(ch), { fetchedAt: '', items: [] }).items) idx.push({ id, title, n: '' })
  for (const e of idx) e.n = norm(e.title)
  if (!idx.length) console.warn('Channel index is empty. Run `index` first or every song will need a search.')

  for (const year of years) {
    const file = readJson<Candidate[] | CandidateFile>(join(DATA, 'candidates', `${year}.json`), [])
    const cands = Array.isArray(file) ? file : (file.songs ?? [])
    const films = Array.isArray(file) ? [] : (file.films ?? [])
    for (const c of cands) c.filmAliases ??= films.find((f) => f.film === c.film)?.aliases
    if (!cands.length && !films.length) {
      console.warn(`No candidates for ${year}`)
      continue
    }
    const reviewPath = join(DATA, 'review', `${year}.json`)
    const prev = new Map(readJson<ReviewEntry[]>(reviewPath, []).map((r) => [`${r.title}|${r.film}`, r]))
    const todo = cands.filter((c) => flag('force') || !prev.get(`${c.title}|${c.film}`)?.approved)

    // 1. Offline match against the channel index.
    const localIds = new Map<Candidate, string[]>()
    for (const c of todo) {
      const ids = idx.filter((e) => titleOk(c, e.title)).map((e) => e.id)
      if (c.videoId) ids.push(c.videoId)
      localIds.set(c, ids)
    }
    // 2. Views for every match, batched across the whole year.
    await videos([...localIds.values()].flat())

    // Keep approved entries; everything else is rebuilt so stale guesses do not linger.
    const out = new Map([...prev].filter(([, e]) => e.approved && !flag("force")))
    for (const c of todo) {
      const id = `${c.title}|${c.film}`
      let found = await videos(localIds.get(c)!)
      let { best, ok } = pick(c, found)
      let source: ReviewEntry['source'] = c.videoId && best?.videoId === c.videoId ? 'manual' : 'index'
      // 3. Search only when the index has nothing (or a cached search exists: it's free).
      const q = c.query ?? [c.title, c.film ?? '', c.isFilm ? 'song' : c.singers[0] ?? ''].join(' ').replace(/\s+/g, ' ').trim()
      if (!best || c.alsoSearch || searchCache[q]) {
        if (!searchCache[q] && (!allowSearch || totalUnits() + 101 > budget)) {
          console.log(`${year}  ${c.title.padEnd(36)} → no index match; search skipped (${allowSearch ? 'budget' : '--no-search'})`)
        } else {
          found = [...found, ...(await videos(await search(q)))]
          const r = pick(c, found)
          if (r.best && r.best !== best) source = 'search'
          ;({ best, ok } = r)
        }
      }
      const old = prev.get(id)
      out.set(id, {
        ...c,
        year,
        videoId: best?.videoId ?? null,
        channel: best?.channel ?? null,
        videoTitle: best?.title ?? null,
        viewsAtResolve: best?.views ?? null,
        source: best ? source : undefined,
        alternatives: ok.filter((v) => v !== best).slice(0, 6),
        clipStart: old?.clipStart ?? c.clipStart,
        approved: false,
        note: !best
          ? 'No plausible upload found. Paste a videoId by hand.'
          : !OFFICIAL.test(best.channel.trim())
            ? `Not a known official channel (${best.channel}). Check it.`
            : ok[0] && ok[0] !== best && ok[0].views > 2 * best.views
              ? `Unofficial upload ${ok[0].videoId} on ${ok[0].channel} has ${ok[0].views.toLocaleString()} views vs ${best.views.toLocaleString()} official.`
              : undefined,
      })
      const also = new Set(ok.filter((v) => v !== best).map((v) => v.channel))
      console.log(
        `${year}  ${c.title.padEnd(36)} → ${best ? `${best.views.toLocaleString().padStart(13)}  [${best.channel}] via ${source}${also.size ? `; also on ${[...also].join(', ')}` : ''}` : 'NOT FOUND'}`,
      )
      saveCaches()
    }

    // Films: every upload in the index that names the film, grouped by song.
    if (films.length) {
      const taken = new Set([...out.values()].flatMap((e) => [e.videoId, ...e.alternatives.map((a) => a.videoId)]).filter(Boolean))
      const perFilm = films.map((f) => ({
        f,
        hits: idx.filter(
          (e) =>
            [f.film, ...(f.aliases ?? [])].some((n) => filmIn(n, e.title)) &&
            (!f.cast?.length || f.cast.some((a) => overlap(a, e.n) === 1) || e.title.includes(String(year))) &&
            !NOT_THE_SONG.test(e.title) &&
            !NEW_VERSION.test(e.title),
        ),
      }))
      await videos(perFilm.flatMap((p) => p.hits.map((h) => h.id)))
      for (const { f, hits } of perFilm) {
        const groups = groupBySong(f, await videos(hits.map((h) => h.id)))
        const named = cands.filter((c) => c.film === f.film)
        const dup = (g: VideoInfo[]) => {
          const t = norm(songTitleOf(f, g[0].title) ?? '')
          return named.some((c) => overlap(c.matchTitle ?? c.title, t) >= 0.75 || overlap(t, norm(c.title)) >= 0.75)
        }
        const kept = groups.filter((g) => !g.some((v) => taken.has(v.videoId)) && !dup(g) && g[0].views >= MIN_FILM_VIEWS).slice(0, MAX_PER_FILM)
        if (!hits.length) console.log(`${year}  [film] ${f.film.padEnd(30)} → no uploads in the channel index`)
        for (const g of kept) {
          const best = g[0]
          const title = songTitleOf(f, best.title) ?? f.film
          const id = `${title}|${f.film}`
          if (prev.get(id)?.approved && !flag('force')) continue
          out.set(id, {
            title,
            film: f.film,
            isFilm: true,
            singers: [],
            composer: null,
            year,
            videoId: best.videoId,
            channel: best.channel,
            videoTitle: best.title,
            viewsAtResolve: best.views,
            source: 'index',
            alternatives: g.slice(1, 7),
            clipStart: prev.get(id)?.clipStart,
            approved: false,
            note: 'Found from the film. Check the song title and add singers.',
          })
          const also = new Set(g.slice(1).map((v) => v.channel))
          console.log(`${year}  [film] ${title.padEnd(30)} ${f.film.padEnd(20)} ${best.views.toLocaleString().padStart(13)}  [${best.channel}]${also.size ? `; also on ${[...also].join(', ')}` : ''}`)
        }
      }
    }

    // Two songs resolving to the same upload means one match is wrong.
    const byVideo = new Map<string, ReviewEntry[]>()
    for (const e of out.values()) if (e.videoId) byVideo.set(e.videoId, [...(byVideo.get(e.videoId) ?? []), e])
    for (const [vid, es] of byVideo) {
      if (es.length > 1) {
        for (const e of es) e.note = `Same upload (${vid}) as: ${es.filter((x) => x !== e).map((x) => x.title).join(', ')}. One match is wrong.`
        console.warn(`Duplicate match ${vid}: ${es.map((e) => e.title).join(' / ')}`)
      }
    }
    const all = [...out.values()].sort((a, b) => (b.viewsAtResolve ?? 0) - (a.viewsAtResolve ?? 0))
    writeJson(reviewPath, all)
    console.log(`Wrote ${reviewPath} (${all.length} songs).`)
  }
  saveCaches()
}

// ---------- snapshot ----------

async function snapshot() {
  const top = Number(opt('top', '10'))
  const asOf = opt('as-of', new Date().toISOString().slice(0, 10))
  const includeUnreviewed = flag('include-unreviewed')
  const dir = join(DATA, 'review')
  const entries: ReviewEntry[] = readdirSync(dir)
    .filter((f) => /^\d{4}\.json$/.test(f))
    .flatMap((f) => readJson<ReviewEntry[]>(join(dir, f), []))
  const usable = entries.filter((e) => e.videoId && (e.approved || includeUnreviewed))
  const skipped = entries.length - usable.length
  if (skipped) console.warn(`Skipping ${skipped} songs that are not approved or have no videoId.`)
  const stats = new Map((await videos(usable.map((e) => e.videoId!), true)).map((v) => [v.videoId, v]))
  saveCaches()
  const byYear = new Map<number, any[]>()
  const seen = new Set<string>()
  for (const e of usable) {
    const v = stats.get(e.videoId!)
    if (!v) {
      console.warn(`Video gone: ${e.year} ${e.title} (${e.videoId})`)
      continue
    }
    if (seen.has(v.videoId)) {
      console.warn(`Skipping ${e.year} ${e.title}: same upload as another song (${v.videoId}).`)
      continue
    }
    seen.add(v.videoId)
    if (e.clipStart == null) console.warn(`No clipStart yet: ${e.year} ${e.title}. Using ${DEFAULT_CLIP_START}s.`)
    const rec = {
      year: e.year,
      title: e.title,
      film: e.film,
      isFilm: e.isFilm,
      singers: e.singers,
      composer: e.composer ?? null,
      videoId: v.videoId,
      channel: v.channel,
      views: v.views,
      viewsAsOf: asOf,
      clipStart: e.clipStart ?? DEFAULT_CLIP_START,
    }
    byYear.set(e.year, [...(byYear.get(e.year) ?? []), rec])
  }
  const songs = [...byYear.keys()]
    .sort((a, b) => a - b)
    .flatMap((y) => {
      const list = byYear.get(y)!.sort((a, b) => b.views - a.views)
      if (list.length < top) console.warn(`${y}: only ${list.length} songs, wanted ${top}.`)
      return list.slice(0, top)
    })
  mkdirSync(join(DATA, 'snapshots'), { recursive: true })
  writeJson(join(DATA, 'songs.json'), songs)
  writeJson(join(DATA, 'snapshots', `songs-${asOf}.json`), songs)
  console.log(`Wrote data/songs.json: ${songs.length} songs, ${byYear.size} years, views as of ${asOf}.`)
}

// ---------- main ----------

const valued = /^--(budget|top|as-of)$/
const [cmd, ...rest] = args.filter((a, i) => !a.startsWith('--') && !valued.test(args[i - 1] ?? ''))
try {
  if (cmd === 'index') await index()
  else if (cmd === 'resolve') await resolve(rest.map(Number).filter(Boolean))
  else if (cmd === 'snapshot') await snapshot()
  else console.log('Usage: node scripts/pipeline.ts index | resolve <year...> | snapshot   (see the top of this file)')
} finally {
  if (cmd) report([cmd, ...rest].join(' '))
}
