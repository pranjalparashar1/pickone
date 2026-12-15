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
//     one is kept as the canonical upload. Views are never summed: the song's
//     count is that upload's, times 1.5 when the second-biggest upload is
//     within 20% of it (see songViews).
//     Writes data/review/<year>.json for a person to check and approve.
//     Approved entries are left alone unless --force.
//
//   node scripts/pipeline.ts snapshot [--top 10] [--as-of YYYY-MM-DD] [--include-unreviewed]
//     Refetches views for every approved song in one run (one snapshot date),
//     keeps the top N per year, writes data/songs.json and a frozen copy in
//     data/snapshots/.
//
//   node scripts/pipeline.ts cult [--fresh]
//     Builds data/cult/songs.json for cult classic mode from the picks in
//     data/cult/picks.json (main-upload video ids per year). Views follow the
//     same rule as the snapshot. Uses cached views unless --fresh (1 unit per
//     50 videos). Fails if a pick is in that year's top 10 in data/songs.json.
//
// Every run prints the units it used per call type and appends them to
// data/cache/quota-log.jsonl. Set YOUTUBE_API_KEY in the environment.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { cleanSingers } from './tracklists.mjs'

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
  /** The uploads whose views make up the song's views (see songViews). */
  uploads?: string[]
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
  // --offline: use only cached views (for testing matching without a key or quota).
  const need = flag('offline') ? [] : fresh ? uniq : uniq.filter((id) => !videoCache[id])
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

/**
 * The playlists read for each channel. YouTube lists only a channel's newest
 * 20,000 uploads, so old hits fall off big label channels. The long-form list
 * (UULF, no Shorts) reaches further back, and the popular list (UULP, most
 * viewed first) catches old hits directly. Both cost 1 unit per 50 videos.
 */
const lists = (c: Channel) => [
  { id: c.uploads, path: indexPath(c), full: false },
  { id: `UULF${c.uploads.slice(2)}`, path: indexPath(c).replace('.json.gz', '-LF.json.gz'), full: false },
  { id: `UULP${c.uploads.slice(2)}`, path: indexPath(c).replace('.json.gz', '-LP.json.gz'), full: true },
]

async function index() {
  const full = flag('full')
  for (const ch of channels) {
    for (const list of lists(ch)) {
      // The long-form list only adds anything when the uploads list hit YouTube's 20,000 cap.
      if (list.id.startsWith('UULF') && readGz<ChannelIndex>(indexPath(ch), { fetchedAt: '', items: [] }).items.length < 19_000) continue
      const prev = readGz<ChannelIndex>(list.path, { fetchedAt: '', items: [] })
      // The popular list reorders as views change, so it is always re-read whole.
      const whole = full || list.full
      const known = new Set(whole ? [] : prev.items.map((i) => i[0]))
      const fresh: ChannelIndex['items'] = []
      let page: string | undefined
      let reachedKnown = false
      try {
        do {
          const j = await api('playlistItems', { part: 'snippet', playlistId: list.id, maxResults: '50', ...(page ? { pageToken: page } : {}) })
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
      } catch (e) {
        // Not every channel has every list (a channel with no Shorts may have no UULF).
        if (list.id === ch.uploads) throw e
        console.log(`${ch.name.padEnd(28)} ${list.id.slice(0, 4)} not available (${String(e).slice(0, 60)})`)
        continue
      }
      const items = whole ? fresh : [...fresh, ...prev.items]
      writeGz(list.path, { fetchedAt: new Date().toISOString().slice(0, 10), items })
      console.log(`${ch.name.padEnd(28)} ${list.id.slice(0, 4)} ${String(items.length).padStart(6)} videos (${fresh.length} new)`)
    }
  }
}

/**
 * Adds channels to data/channels.json by name, using a video of theirs already
 * in the cache to find the channel id (1 unit). Then run `index`.
 */
async function addChannels(names: string[]) {
  const list = readJson<Channel[]>(join(DATA, 'channels.json'), [])
  for (const name of names) {
    if (list.some((c) => c.name === name)) continue
    const v = Object.values(videoCache).find((x) => x.channel === name)
    if (!v) {
      console.log(`${name}: no cached video from this channel, skipped`)
      continue
    }
    const j = await api('videos', { part: 'snippet', id: v.videoId })
    const cid: string | undefined = j.items?.[0]?.snippet?.channelId
    if (!cid) continue
    list.push({ name, uploads: `UU${cid.slice(2)}` })
    console.log(`${name}: UU${cid.slice(2)}`)
  }
  writeJson(join(DATA, 'channels.json'), list)
}

// ---------- matching ----------

// Uploads that are not "the song itself".
const NOT_THE_SONG = /\b(cover|remix|reprise|lofi|lo-fi|slowed|reverb|karaoke|instrumental|jukebox|mashup|unplugged|8d|ringtone|status|whatsapp|dj|full album|all songs|nonstop|non-stop|medley|jhankar|revibe|recreated|recreation|female version|remake|2\.0|reaction|teaser|trailer|making of|behind the scenes|dialogue|scene|scenes|full movie|full movies|hindi movie|fight|movie in parts|birthday special|shorts|ytshorts|years of|magic of|taught us|honeymoon|comedy|best moments|climax|interview|making|promo)\b/i
const NEW_VERSION = /\bnew\b/i

const OFFICIAL = new RegExp(
  '^(' +
    [...channels.map((c) => c.name), 'Tips Music', 'Eros Now Music', 'Shemaroo Filmi Gaane', 'Times Music', 'Speed Records', 'Goldmines Gaane Sune Ansune', 'Bollywood Classics', "90's Gaane", 'Saregama Bollywood Classics', 'Venus']
      .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|') +
    '|.*VEVO)$',
  'i',
)

// Devanagari to Hinglish, so uploads titled in Hindi script match English song
// names ("सड्डी गली" -> "saddi gali"). Loose on purpose: norm() folds spelling after.
const DV_VOWEL: Record<string, string> = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e' }
const DV_MATRA: Record<string, string> = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' }
const DV_CONS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
}
for (const [cp, r] of [[0x958, 'q'], [0x959, 'kh'], [0x95a, 'g'], [0x95b, 'z'], [0x95c, 'd'], [0x95d, 'dh'], [0x95e, 'f'], [0x95f, 'y']] as const) DV_CONS[String.fromCharCode(cp)] = r
const DV_NUKTA: Record<string, string> = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'd', 'ढ': 'dh', 'फ': 'f', 'य': 'y' }

export function translit(t: string) {
  if (!/[ऀ-ॿ]/.test(t)) return t
  return t.replace(/[ऀ-ॿ]+/g, (word) => {
    // Units: a consonant with its vowel, or a lone vowel. `inh` = vowel is the inherent schwa.
    const u: { c: string; v: string; inh: boolean }[] = []
    const cs = [...word]
    for (let i = 0; i < cs.length; i++) {
      const ch = cs[i]
      if (DV_CONS[ch] !== undefined) {
        let c = DV_CONS[ch]
        if (cs[i + 1] === '़') (c = DV_NUKTA[ch] ?? c), i++
        u.push({ c, v: 'a', inh: true })
      } else if (DV_MATRA[ch] && u.length) {
        const last = u[u.length - 1]
        last.v = DV_MATRA[ch]
        last.inh = false
      } else if (ch === '्' && u.length) {
        u[u.length - 1].v = ''
        u[u.length - 1].inh = false
      } else if (DV_VOWEL[ch]) u.push({ c: '', v: DV_VOWEL[ch], inh: false })
      else if (ch === 'ं' || ch === 'ँ') u.push({ c: 'n', v: '', inh: false })
      else if (ch === 'ः') u.push({ c: 'h', v: '', inh: false })
      else if (/[०-९]/.test(ch)) u.push({ c: String(ch.charCodeAt(0) - 0x966), v: '', inh: false })
    }
    // Schwa deletion: drop the word-final inherent "a", then medial ones between vowels (V C a C V).
    const last = u.length - 1
    if (last > 0 && u[last].inh) u[last].v = ''
    for (let i = last - 1; i >= 1; i--) {
      if (u[i].inh && u[i - 1].v && u[i + 1].c && u[i + 1].v) {
        u[i].v = ''
        i--
      }
    }
    return u.map((x) => x.c + x.v).join('')
  })
}

/** Lowercase, strip punctuation, fold common Hinglish spelling variants. */
export function norm(t: string) {
  return translit(t)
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
        .replace(/q/g, 'k')
        .replace(/w/g, 'v')
        .replace(/ph/g, 'f')
        .replace(/sh/g, 's')
        // A nasal before a consonant is often left out (jhonka/jhoka, chanda/chada).
        .replace(/(?<=.[aeiou])n(?=[^aeiouy])/g, '')
        .replace(/e/g, 'i')
        .replace(/o/g, 'u')
        // Hinglish writes the schwa as u or a (bum/bam, mujh/majh), so fold them.
        .replace(/u/g, 'a'),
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
function pick(c: Candidate, found: VideoInfo[], f?: FilmCandidate, year?: number, others: string[] = []) {
  const ok = [...new Map(found.map((v) => [v.videoId, v])).values()]
    .filter((v) => plausible(c, v))
    // With the film's lead cast known, an upload must name one of them (or the year): stops remakes and sequels.
    .filter((v) => !f || !year || !sequel(f, v.title))
    // A song named like its film collides with remakes of the film: there an upload must name a lead actor or the year.
    .filter((v) => !f || !year || !isTitleTrack(c.title, f) || castHit(f, norm(v.title), v.title, year))
    .filter((v) => !f || !isTitleTrack(c.title, f) || leadsWith(c.matchTitle ?? c.title, v.title))
    // Title tracks are left out: every upload names the film, so it would always look like two songs.
    .filter((v) => namesSong(c.matchTitle ?? c.title, v.title) && !compilation(others.filter((o) => !f || !isTitleTrack(o, f)), v.title))
    .sort((a, b) => b.views - a.views)
  // The person chose "biggest upload, any channel" (Dec 2026): official channels get no preference.
  return { best: ok[0], ok }
}

/**
 * A song's views (person's rule, Dec 2026): its biggest upload, times VIEWS_MULT (1.5)
 * when the second-biggest upload is within 20% of it (two real uploads of the same
 * song, e.g. 72M and 65M -> 108M). Otherwise the biggest alone (75M and 25M -> 75M).
 * Remixes, covers and jukeboxes never count.
 */
const VIEWS_MULT = Number(process.env.VIEWS_MULT ?? 1.5)
export function songViews(views: number[]) {
  const [a = 0, b = 0] = [...views].sort((x, y) => y - x)
  return Math.round(b >= 0.8 * a && b > 0 ? a * VIEWS_MULT : a)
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
const ARTISTS = ['Millind Gaba', 'Tulsi Kumar', 'Neha Kakkar', 'Jubin Nautiyal', 'Badshah', 'Yo Yo Honey Singh', 'Guru Randhawa', 'Darshan Raval', 'B Praak', 'Asees Kaur', 'Dhvani Bhanushali', 'Sachin Jigar', 'Pritam', 'Vishal Shekhar', 'Vishal Dadlani', 'Shekhar Ravjiani', 'Shankar Ehsaan Loy', 'Shankar Mahadevan', 'Prasoon Joshi', 'Javed Akhtar', 'Gulzar', 'Sameer', 'Salim Sulaiman', 'Amit Trivedi', 'Mithoon', 'Sajid Wajid', 'Ismail Darbar', 'Ram Sampath', 'Shreya Ghoshal', 'Sunidhi Chauhan', 'Atif Aslam', 'Mohit Chauhan', 'Arijit Singh', 'Palak Muchhal', 'Irshad Kamil', 'Kumaar', 'Amitabh Bhattacharya', 'Anvita Dutt', 'Sandeep Nath', 'Neeraj Shridhar', 'Kailash Kher', 'Rahat Fateh Ali Khan', 'Javed Ali', 'Benny Dayal', 'Ankit Tiwari', 'Jeet Gannguli', 'Anand Raj Anand', 'Daler Mehndi', 'Sukhwinder Singh', 'Lucky Ali', 'Adnan Sami', 'Shaan', 'Mika Singh', 'Vishal Bhardwaj', 'Sachin Jigar', 'Tanishk Bagchi', 'Monty Sharma', 'Anu Malik', 'Sonu Nigam', 'Udit Narayan', 'Alka Yagnik', 'Kumar Sanu', 'Nadeem Shravan', 'Anu Malik', 'Lata Mangeshkar', 'Asha Bhosle', 'Kavita Krishnamurthy', 'Abhijeet', 'Jatin Lalit', 'Anand Milind', 'Sadhana Sargam', 'Vinod Rathod', 'Poornima', 'Hariharan', 'A R Rahman', 'AR Rahman', 'Kishore Kumar', 'Mohammed Rafi', 'Rajesh Roshan', 'Viju Shah', 'Himesh Reshammiya', 'Shaan', 'KK', 'Sukhwinder Singh', 'Sudesh Bhosle', 'Jaspinder Narula', 'Kamaal Khan', 'Sapna Awasthi', 'Lata', 'Alka', 'Udit', 'Ila Arun', 'Anuradha Paudwal', 'Kavita Paudwal', 'Babul Supriyo', 'Mohammed Aziz', 'Shabbir Kumar', 'Amit Kumar', 'Suresh Wadkar', 'Shailendra Singh', 'Laxmikant Pyarelal', 'Laxmikant-Pyarelal', 'R D Burman', 'RD Burman', 'Bappi Lahiri', 'Kalyanji Anandji', 'Anand Bakshi', 'Kishore', 'Rafi', '80s', '80 s', '90s', '90 s']
/** Singer names from the year's track lists, filled in by resolve(). */
const YEAR_ARTISTS: string[] = []
const MIN_FILM_VIEWS = 100_000
const SEP = /\s*(?:\||｜|–|—|\s-\s|:|\(|\)|\[|\]|,|\bfrom\b|\bft\.?|\bfeat\.?)\s*/i
const FILLER = /\b(full|video|song|songs|lyrical|lyric|lyrics|audio|official|hd|4k|1080p|720p|movie|film|with lyrics|evergreen|hindi|bollywood|romantic|superhit|hit|hits|80s|80 s|90s|90 s|old|classic|music)\b/gi
const clean = (seg: string) => seg.replace(FILLER, ' ').replace(/\b(19|20)\d\d\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s\-–—.:|!]+$/, '')
/** Composer duos written with a dash ("Sachin - Jigar") must not split into a fake "Jigar" segment. */
const DUOS = /\b(Sachin|Vishal|Salim|Jatin|Nadeem|Sajid|Anand|Laxmikant|Kalyanji|Shiv|Shankar|Ehsaan|Anu|Meet|Shekhar|Sulaiman|Lalit|Shravan|Wajid|Milind|Pyarelal|Anandji|Hari)\s*[-–]\s*(?=(Jigar|Shekhar|Sulaiman|Lalit|Shravan|Wajid|Milind|Pyarelal|Anandji|Hari|Ehsaan|Loy)\b)/gi
const segments = (title: string) => title.replace(DUOS, '$1 ').replace(/(\w):(?=\d)/g, '$1 ').split(SEP).map((x) => x.trim()).filter(Boolean)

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
  // "SANAM RE Title Song FULL VIDEO | ..." is the title track, whatever names follow.
  if (/\btitle\s+(track|song)\b/i.test(title) && segments(title).some((seg) => /\btitle\s+(track|song)\b/i.test(seg) && names.some((n) => overlap(n, norm(seg)) >= 0.75))) return f.film
  for (const seg of segments(title)) {
    const c = clean(seg)
    if (!c || names.some((n) => filmIn(n, c))) continue
    // Skip segments that are just actor names or labels, not the song.
    if (f.cast?.some((a) => overlap(c, norm(a)) === 1 || overlap(a, norm(c)) === 1)) continue
    if (/^(humming|version|album|popular|original lp recording|best of\b.*|.*\bjukebox)$/i.test(c)) continue
    if ([...ARTISTS, ...YEAR_ARTISTS].some((a) => norm(a) === norm(c))) continue
    // Segments made only of singer/composer names, e.g. "Udit Narayan & Alka Yagnik".
    const artistWords = new Set(ARTISTS.flatMap((a) => words(a)))
    if (words(c).every((w) => artistWords.has(w))) continue
    if (/^title (track|song)$/i.test(c)) return f.film
    return c.replace(/[^\p{L}\p{N})!?.']+$/u, '').trim() || null
  }
  return null
}

/**
 * Group a film's uploads by song. The same song is often on several channels
 * or under slightly different titles; each group is sorted most-viewed first,
 * so group[0] is the canonical upload. songViews turns the group into the song's views.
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

// ---------- tracks ----------

/**
 * The name a player sees: no quotes around it, no "(Happy)" or "(Kahin Mujhe ...)" tail,
 * and a long refrain after a comma cut ("Pyar Kabhi Kam Nahi Karna, Koi Sitam Kar Lena").
 */
export function displayTitle(t: string) {
  let x = t.replace(/^['"“‘]+|['"”’]+$/g, '').replace(/\s*\([^)]*\)\s*$/, '').trim()
  const [head] = x.split(',')
  if (head !== x && head.trim().split(/\s+/).length >= 3) x = head.trim()
  return x || t
}

interface Track {
  title: string
  singers: string[]
}
/** Track names that are other versions of a song, not songs of their own. */
const VERSION_TRACK = /\b(remix|reprise|version|mix|theme|instrumental|unplugged|female|male|sad|dialogue|karaoke|club|lounge|duet|solo|encore|extended|medley)\b/i

/** The film's tracks, one per song: versions dropped, repeats merged. */
export function cleanTracks(tracks: Track[]) {
  const seen = new Set<string>()
  const out: Track[] = []
  for (const t of tracks) {
    let title = t.title.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/[\[\]]/g, '').replace(/^["“']|["”']$/g, '').replace(/\s*\((?:from|title|original)[^)]*\)/gi, '').trim()
    const t2 = title
      .replace(/["“”]/g, '')
      .replace(/\s*[-–(]?\s*\b(part|pt)\.?\s*(\d+|i{1,3}|iv)\)?\s*$/i, '')
      .replace(/\s+-?\s*\d\s*$/, '')
      .replace(/[^\p{L}\p{N})!?.']+$/u, '')
      .trim()
    if (!t2 || VERSION_TRACK.test(t2)) continue
    title = t2
    const k = words(title).join(' ')
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push({ title, singers: cleanSingers(t.singers) })
  }
  // "Taal Se Taal" and "Taal Se Taal Mila" are one song: keep the longer name.
  const ws = out.map((t) => words(t.title))
  const sk = (w: string) => w.replace(/[aeiouy]/g, '')
  return out.filter((_, i) => !ws.some((b, j) => j !== i && (b.length > ws[i].length || (b.length === ws[i].length && j < i)) && ws[i].every((w, k) => sk(b[k] ?? '') === sk(w))))
}

/** The track an upload title is most likely of: most of its words present, the longest match winning. */
export function bestTrack(tracks: Track[], videoTitle: string, f?: FilmCandidate) {
  const hay = new Set(norm(videoTitle).split(' '))
  let best: Track | undefined
  let bestScore = 0
  for (const t of tracks) {
    const ws = words(t.title)
    if (!ws.length) continue
    const m = ws.filter((w) => hay.has(w)).length
    const share = m / ws.length
    if (share < 0.75 || (ws.length === 1 && m < 1)) continue
    if (!namesSong(t.title, videoTitle)) continue
    // A title track's name is the film's name, which every upload of the film carries.
    if (f && isTitleTrack(t.title, f) && !leadsWith(t.title, videoTitle)) continue
    const score = m + share
    if (score > bestScore) (best = t), (bestScore = score)
  }
  if (best) return best
  // An upload naming only the opening words of a track: "Dholi Taaro" for "Dholi Taro Dhol Baaje".
  const head = words(firstSeg(videoTitle))
  if (head.length < 2) return undefined
  const hits = tracks.filter((t) => {
    const ws = words(t.title)
    return ws.length > head.length && head.every((w, i) => ws[i] === w) && !(f && isTitleTrack(t.title, f))
  })
  return hits.length === 1 ? hits[0] : undefined
}

/** The first real segment of an upload title, e.g. "Dilnashin Dilnashin" in "Dilnashin Dilnashin Lyrical | Aashiq Banaya Aapne". */
const firstSeg = (title: string) => segments(title).map(clean).find((x) => words(x).length) ?? ''
const isTitleTrack = (song: string, f: FilmCandidate) => [f.film, ...(f.aliases ?? [])].some((n) => overlap(n, norm(song)) >= 0.75 && overlap(song, norm(n)) >= 0.75)
/** True when the upload title opens with the song's name (or calls itself the title track). */
const leadsWith = (song: string, title: string) => {
  const head = words(firstSeg(title))
  const ws = words(song)
  return (head.slice(0, 2).includes(ws[0]) && overlap(song, head.slice(0, ws.length + 1).join(' ')) >= 0.75) || /title (track|song)/i.test(title)
}

/**
 * The segment of an upload title that names the song: it must start with the
 * song's words ("Pehli Nazar Mein Kaise Jaado Kar Diya" for "Pehli Nazar Mein").
 * A song merely listed inside a longer title (medleys, "Hits of ...") does not count.
 */
export function namesSong(song: string, title: string) {
  const ws = words(song)
  if (!ws.length) return false
  // "Prem! Prem! Prem!" or "Bani Bani": one word repeated must open a segment, not just sit in one.
  if (new Set(ws).size === 1) return segments(title).some((seg) => words(clean(seg))[0] === ws[0])
  // Rajshri style: "Salman, Saif & Karishma in Chhote Chhote Bhaiyon Ke".
  const segs = segments(title).flatMap((seg) => [seg, ...(/ in /i.test(seg) ? [seg.split(/ in /i).pop()!] : [])])
  // The song's words in order inside the first segment: "Aye Meri Natkhati College Ki Ladkiyon".
  const first = ` ${words(firstSeg(title)).join(' ')} `
  if (ws.length >= 2 && first.includes(` ${ws.join(' ')} `)) return true
  return segs.some((seg) => {
    const head = new Set(words(clean(seg)).slice(0, ws.length + 1))
    return ws.filter((w) => head.has(w)).length / ws.length >= 0.75
  })
}

/** An upload naming two or more of the film's songs is a compilation, not one song. */
const compilation = (songs: string[], title: string) => {
  const hit = [...new Set(songs.filter((t) => namesSong(t, title)).map((t) => words(t).join(' ')))]
  // "Taal Se Taal" inside "Taal Se Taal Mila" is one song listed twice, not two songs.
  return hit.filter((a) => !hit.some((b) => b !== a && b.split(' ').length > a.split(' ').length && a.split(' ').every((w) => b.split(' ').includes(w)))).length >= 2
}

/** An upload of a sequel or remake: "Rock On 2" for "Rock On!!". */
const plain = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const sequel = (f: FilmCandidate, title: string) =>
  [f.film, ...(f.aliases ?? [])].some((n) => new RegExp(`\\b${plain(n).replace(/ /g, '\\s+')}\\s+(2|3|4|ii|iii|returns|reloaded)\\b`).test(plain(title)))

/** True when an upload names the film (and a lead actor, or the year, when cast is listed). */
function filmHit(f: FilmCandidate, e: { id: string; title: string; n: string }, year: number) {
  return (
    [f.film, ...(f.aliases ?? [])].some((n) => filmIn(n, e.title)) &&
    castHit(f, e.n, e.title, year)
  )
}

/** The upload names a lead actor (first name or surname is enough: "Akshay K") or the year. True when no cast is listed. */
export function castHit(f: FilmCandidate, n: string, title: string, year: number) {
  if (!f.cast?.length || title.includes(String(year))) return true
  const hay = new Set(n.split(' '))
  // The full name anywhere ("Shah Rukh Khan" normalises to short words the rule below skips).
  if (f.cast.some((a) => ` ${n} `.includes(` ${norm(a)} `))) return true
  // Common surnames ("Tulsi Kumar", "Bhushan Kumar") say nothing about the cast.
  return f.cast.some((a) => words(a).some((w) => w.length > 3 && !/^(kamar|sig|sarma|divi|kapar)$/.test(w) && hay.has(w)))
}

// ---------- resolve ----------

async function resolve(years: number[]) {
  const budget = Number(opt('budget', '9000'))
  const allowSearch = !flag('no-search')
  mkdirSync(join(DATA, 'review'), { recursive: true })

  // Load the channel index once, pre-normalised.
  const idx: { id: string; title: string; n: string }[] = []
  const inIndex = new Set<string>()
  for (const ch of channels)
    for (const list of lists(ch))
      for (const [id, title] of readGz<ChannelIndex>(list.path, { fetchedAt: '', items: [] }).items) if (!inIndex.has(id)) inIndex.add(id), idx.push({ id, title, n: '' })
  for (const e of idx) e.n = norm(e.title)
  // Every upload we know: the index plus every video already looked up (searches included).
  const inIdx = new Set(idx.map((e) => e.id))
  const pool: { id: string; title: string; n: string }[] = [...idx, ...Object.values(videoCache).filter((v) => !inIdx.has(v.videoId)).map((v) => ({ id: v.videoId, title: v.title, n: norm(v.title) }))]
  // Uploads by word, to find a film's uploads without scanning the whole pool.
  const byWord = new Map<string, typeof pool>()
  for (const e of pool) for (const w of new Set(e.n.split(' '))) if (w.length > 1) byWord.set(w, [...(byWord.get(w) ?? []), e])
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
    const tl = readJson<Record<string, { page: string | null; tracks: { title: string; singers: string[] }[] }>>(join(DATA, 'tracklists', `${year}.json`), {})
    YEAR_ARTISTS.length = 0
    for (const x of Object.values(tl)) for (const t of x.tracks) for (const n of t.singers) for (const a of n.split(/,|&| and /)) if (a.trim().length > 3) YEAR_ARTISTS.push(a.trim())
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
      const cf = films.find((x) => x.film === c.film)
      const others = [c.matchTitle ?? c.title, ...cleanTracks(tl[c.film ?? '']?.tracks ?? []).map((t) => t.title), ...cands.filter((x) => x.film === c.film && x !== c).map((x) => x.title)]
      let { best, ok } = pick(c, found, cf, year, others)
      let source: ReviewEntry['source'] = c.videoId && best?.videoId === c.videoId ? 'manual' : 'index'
      // 3. Search only when the index has nothing (or a cached search exists: it's free).
      const q = c.query ?? [c.title, c.film ?? '', c.isFilm ? 'song' : c.singers[0] ?? ''].join(' ').replace(/\s+/g, ' ').trim()
      if (!best || c.alsoSearch || searchCache[q]) {
        if (!searchCache[q] && (!allowSearch || totalUnits() + 101 > budget)) {
          console.log(`${year}  ${c.title.padEnd(36)} → no index match; search skipped (${allowSearch ? 'budget' : '--no-search'})`)
        } else {
          found = [...found, ...(await videos(await search(q)))]
          const r = pick(c, found, cf, year, others)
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
        viewsAtResolve: best ? songViews(ok.map((v) => v.views)) : null,
        uploads: ok.slice(0, 2).map((v) => v.videoId),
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

    // Films: every known upload that names the film (channel index plus every
    // video we have looked up), grouped by song. Song names come from the film's
    // Wikipedia track list where there is one (scripts/tracklists.mjs).
    if (films.length) {
      const taken = new Set([...out.values()].flatMap((e) => [e.videoId, ...e.alternatives.map((a) => a.videoId)]).filter(Boolean))
      const perFilm = films.map((f) => ({
        f,
        hits: [...new Set([f.film, ...(f.aliases ?? [])].flatMap((n) => byWord.get(words(n).sort((a, b) => b.length - a.length)[0] ?? '') ?? []))].filter((e) => filmHit(f, e, year)),
      }))
      await videos(perFilm.flatMap((p) => p.hits.map((h) => h.id)))
      for (const { f, hits } of perFilm) {
        const named = [...out.values()].filter((e) => e.film === f.film)
        const vids = (await videos(hits.map((h) => h.id))).filter((v) => v.embeddable)
        const tracks = cleanTracks(tl[f.film]?.tracks ?? [])
        if (!hits.length) console.log(`${year}  [film] ${f.film.padEnd(30)} → no known uploads`)
        const add = (raw: string, g: VideoInfo[], note: string, singers: string[] = []) => {
          const title = displayTitle(raw)
          g.sort((a, b) => b.views - a.views)
          const id = `${title}|${f.film}`
          if (prev.get(id)?.approved && !flag('force')) return
          const best = g[0]
          const old = prev.get(id) ?? [...prev.values()].find((e) => e.videoId === best.videoId)
          out.set(id, {
            title,
            film: f.film,
            isFilm: true,
            singers,
            composer: null,
            year,
            videoId: best.videoId,
            channel: best.channel,
            videoTitle: best.title,
            viewsAtResolve: songViews(g.map((v) => v.views)),
            uploads: g.slice(0, 2).map((v) => v.videoId),
            source: 'index',
            alternatives: g.slice(1, 7),
            clipStart: old?.clipStart,
            approved: false,
            note,
          })
          const also = new Set(g.slice(1).map((v) => v.channel))
          console.log(`${year}  [film] ${title.padEnd(30)} ${f.film.padEnd(20)} ${songViews(g.map((v) => v.views)).toLocaleString().padStart(13)}  [${best.channel}]${also.size ? `; also on ${[...also].join(', ')}` : ''}`)
        }
        if (!tracks.length) {
          // No track list: fall back to song names read from upload titles.
          const groups = groupBySong(f, vids.filter((v) => !NOT_THE_SONG.test(v.title) && !NEW_VERSION.test(v.title) && !sequel(f, v.title)))
          const dup = (g: VideoInfo[]) => {
            const t = norm(songTitleOf(f, g[0].title) ?? '')
            return named.some((c) => overlap(c.matchTitle ?? c.title, t) >= 0.75 || overlap(t, norm(c.title)) >= 0.75)
          }
          // A name read in Hindi script is almost always a scene clip ("मोती ने ..."), not a song.
          const hindi = (g: VideoInfo[]) => /[\u0900-\u097F]/.test(songTitleOf(f, g[0].title) ?? '')
          for (const g of groups.filter((g) => !g.some((v) => taken.has(v.videoId)) && !dup(g) && !hindi(g) && g[0].views >= MIN_FILM_VIEWS).slice(0, MAX_PER_FILM))
            add(songTitleOf(f, g[0].title) ?? f.film, g, 'No Wikipedia track list: song name read from the upload title. Check it.')
          continue
        }
        // Each upload goes to the track whose name it matches best.
        const byTrack = new Map<Track, VideoInfo[]>(tracks.map((t) => [t, []]))
        const extra: VideoInfo[] = []
        for (const v of vids) {
          if (sequel(f, v.title) || compilation(tracks.filter((x) => !isTitleTrack(x.title, f)).map((x) => x.title), v.title)) continue
          const t = bestTrack(tracks, v.title, f)
          if (t && NOT_THE_SONG.test(v.title) && !NOT_THE_SONG.test(t.title)) continue
          if (t) byTrack.get(t)!.push(v)
          else if (!NOT_THE_SONG.test(v.title) && !NEW_VERSION.test(v.title)) extra.push(v)
        }
        // Tracks with no upload at all: search, within the budget (100 units each).
        for (const t of tracks) {
          // Off unless asked (--track-search): one search per missing track adds up fast.
          if (byTrack.get(t)!.length || !allowSearch || !flag('track-search')) continue
          const q = `${t.title} ${f.film} song`
          if (!searchCache[q] && totalUnits() + 101 > budget) continue
          for (const v of await videos(await search(q))) {
            if (v.embeddable && filmHit(f, { id: v.videoId, title: v.title, n: norm(v.title) }, year) && bestTrack(tracks, v.title, f) === t && !byTrack.get(t)!.includes(v)) byTrack.get(t)!.push(v)
          }
          saveCaches()
        }
        for (const t of tracks) {
          const g = byTrack.get(t)!.filter((v) => !taken.has(v.videoId))
          if (!g.length) {
            console.log(`${year}  [film] ${t.title.padEnd(30)} ${f.film.padEnd(20)} no upload found`)
            continue
          }
          // A song also named in the candidates file: pool the uploads into that entry.
          const sk = (x: string) => words(x).map((w) => w.replace(/[aeiouy]/g, '')).join(' ')
          const skOver = (a: string, b: string) => { const h = new Set(sk(b).split(' ')); const ws = sk(a).split(' '); return ws.filter((w) => h.has(w)).length / ws.length }
          const same = named.find((e) => skOver(e.matchTitle ?? e.title, t.title) >= 0.75 || skOver(t.title, e.title) >= 0.75)
          if (same) {
            const all = [...new Map([...(same.videoId ? [videoCache[same.videoId]] : []), ...same.alternatives, ...g].filter(Boolean).map((v) => [v.videoId, v])).values()].sort((a, b) => b.views - a.views)
            // A candidate title padded with actor names ("Monish Behl & Karishma in Chote Chote ...") takes the track's name.
            const tw = new Set(words(t.title))
            if (words(same.title).filter((w) => !tw.has(w)).length >= 2 && overlap(t.title, norm(same.title)) >= 0.75) same.title = t.title
            Object.assign(same, {
              videoId: all[0].videoId,
              channel: all[0].channel,
              videoTitle: all[0].title,
              viewsAtResolve: songViews(all.map((v) => v.views)),
              uploads: all.slice(0, 2).map((v) => v.videoId),
              alternatives: all.slice(1, 7),
              note: 'Matched to the Wikipedia track list.',
            })
            continue
          }
          add(t.title, g, 'From the Wikipedia track list.', t.singers)
        }
        // Big uploads naming the film but no track: songs the track list lacks, or junk. Flag them.
        const extraGroups = groupBySong(f, extra.filter((v) => castHit(f, norm(v.title), v.title, year))).filter((g) => g[0].views >= 1_000_000 && !/[\u0900-\u097F]/.test(songTitleOf(f, g[0].title) ?? '') && !g.some((v) => taken.has(v.videoId)))
        // Uploads of a song already listed ("SANAM RE Title Song" for the title track) join that entry.
        const fresh: VideoInfo[][] = []
        for (const g of extraGroups) {
          const e = out.get(`${displayTitle(songTitleOf(f, g[0].title) ?? f.film)}|${f.film}`)
          if (!e) {
            fresh.push(g)
            continue
          }
          const all = [...new Map([...(e.videoId ? [videoCache[e.videoId]] : []), ...e.alternatives, ...g].filter(Boolean).map((v) => [v.videoId, v])).values()].sort((a, b) => b.views - a.views)
          Object.assign(e, { videoId: all[0].videoId, channel: all[0].channel, videoTitle: all[0].title, viewsAtResolve: songViews(all.map((v) => v.views)), uploads: all.slice(0, 2).map((v) => v.videoId), alternatives: all.slice(1, 7) })
        }
        for (const g of fresh.slice(0, 3))
          add(songTitleOf(f, g[0].title) ?? f.film, g, 'Not in the Wikipedia track list. Check it is a real song of this film.')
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
  const stats = new Map((await videos(usable.flatMap((e) => [e.videoId!, ...(e.uploads ?? [])]), true)).map((v) => [v.videoId, v]))
  saveCaches()
  const byYear = new Map<number, any[]>()
  const seen = new Set<string>()
  for (const e of usable) {
    // The song's uploads, biggest first: the first is the one the game plays.
    const ups = [...new Set([e.videoId!, ...(e.uploads ?? [])])].map((id) => stats.get(id)).filter((x): x is VideoInfo => !!x).sort((a, b) => b.views - a.views)
    const v = ups[0]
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
      singers: cleanSingers(e.singers),
      composer: e.composer ?? null,
      videoId: v.videoId,
      channel: v.channel,
      views: songViews(ups.map((u) => u.views)),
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

// ---------- cult classics ----------

async function cult() {
  const picks = readJson<{ years: Record<string, string[]> }>(join(DATA, 'cult', 'picks.json'), { years: {} }).years
  const top10 = new Set(readJson<{ year: number; videoId: string }[]>(join(DATA, 'songs.json'), []).map((s) => `${s.year}:${s.videoId}`))
  const out: any[] = []
  const problems: string[] = []
  for (const [y, ids] of Object.entries(picks)) {
    const year = Number(y)
    const review = readJson<ReviewEntry[]>(join(DATA, 'review', `${year}.json`), [])
    const entries = ids.map((id) => {
      const m = review.filter((e) => e.videoId === id || e.uploads?.includes(id))
      if (m.length !== 1) problems.push(`${year} ${id}: ${m.length} review entries match`)
      return m[0]
    })
    const found = entries.filter((e): e is ReviewEntry => !!e)
    // Without a key, cached views only.
    const want = found.flatMap((e) => [e.videoId!, ...(e.uploads ?? [])])
    const stats = new Map((process.env.YOUTUBE_API_KEY ? await videos(want, flag('fresh')) : want.map((id) => videoCache[id]).filter(Boolean)).map((v) => [v.videoId, v]))
    for (const e of found) {
      if (!e.approved) problems.push(`${year} ${e.title}: not approved`)
      const ups = [...new Set([e.videoId!, ...(e.uploads ?? [])])].map((id) => stats.get(id)).filter((x): x is VideoInfo => !!x).sort((a, b) => b.views - a.views)
      // An upload found by search after the last snapshot may not be cached yet: fall back to its views at resolve.
      const cached = stats.has(e.videoId!)
      const views = cached ? songViews(ups.map((u) => u.views)) : e.viewsAtResolve
      const videoId = cached ? ups[0].videoId : e.videoId
      const top = cached ? ups[0] : undefined
      if (!views || !videoId) {
        problems.push(`${year} ${e.title}: no views`)
        continue
      }
      if (top10.has(`${year}:${videoId}`)) problems.push(`${year} ${e.title}: in the year's top 10`)
      if (e.clipStart == null) console.warn(`No clipStart yet: ${year} ${e.title}. Using ${DEFAULT_CLIP_START}s.`)
      out.push({
        year,
        title: e.title,
        film: e.film,
        isFilm: e.isFilm,
        singers: cleanSingers(e.singers),
        composer: e.composer ?? null,
        videoId,
        channel: top?.channel ?? e.channel ?? null,
        views,
        viewsAsOf: top?.fetchedAt ?? new Date().toISOString().slice(0, 10),
        clipStart: e.clipStart ?? DEFAULT_CLIP_START,
      })
    }
  }
  saveCaches()
  if (problems.length) throw new Error('Cult picks need fixing:\n  ' + problems.join('\n  '))
  out.sort((a, b) => a.year - b.year || b.views - a.views)
  writeJson(join(DATA, 'cult', 'songs.json'), out)
  console.log(`Wrote data/cult/songs.json: ${out.length} songs, ${new Set(out.map((s) => s.year)).size} years.`)
}

// ---------- main ----------

const valued = /^--(budget|top|as-of)$/
const [cmd, ...rest] = args.filter((a, i) => !a.startsWith('--') && !valued.test(args[i - 1] ?? ''))
try {
  if (cmd === 'index') await index()
  else if (cmd === 'channels') await addChannels(rest)
  else if (cmd === 'resolve') await resolve(rest.map(Number).filter(Boolean))
  else if (cmd === 'snapshot') await snapshot()
  else if (cmd === 'cult') await cult()
  else console.log('Usage: node scripts/pipeline.ts index | resolve <year...> | snapshot   (see the top of this file)')
} finally {
  if (cmd) report([cmd, ...rest].join(' '))
}
