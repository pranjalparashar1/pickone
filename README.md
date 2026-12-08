# Save One · Hindi songs

A pass-and-play party game. Each round is one year. The year's top 10 Hindi songs flip onto
the board one at a time, each with a 3 second clip, then every player secretly predicts which
one has the **most YouTube views today**.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # game logic tests
npm run build      # static site in dist/, deploy to Vercel or Netlify as-is
```

## Data

The game reads `data/songs.json` (one array, sorted by year then views). Until that file
exists it falls back to `data/songs.sample.json`, which is **made up** (titles, views, no
video ids) so the game can be played end to end. The app shows a striped "Sample data"
banner whenever the sample is in use.

Real data comes only from the YouTube Data API v3, through `scripts/pipeline.ts` (see the top of
that file for every option). It is built to spend as little quota as possible:

1. `npm run pipeline -- index` lists every upload of the label channels in `data/channels.json`
   (1 unit per 50 videos, about 2,000 units once; later runs only read new uploads). The list is
   cached in `data/cache/channels/`.
2. Write `data/candidates/<year>.json`: `films` (the year's top-grossing films plus films with hit
   soundtracks, with lead `cast` to rule out same-name films) and `songs` (non-film songs and any
   film songs worth naming). See `1996.json`.
3. `npm run pipeline -- resolve 1996` matches films and songs against the cached uploads offline,
   looks up views for the matches (1 unit per 50), and only searches YouTube (100 units) for songs
   it can't find. Every lookup and search is cached in `data/cache/`, so re-running costs nothing.
   When a song is on several channels, the single most-viewed upload wins; views are never summed.
4. **Human check** in `data/review/<year>.json`: fix song titles and wrong matches, add singers,
   set `clipStart` (the hook, in seconds; 60 until set), and set `"approved": true`.
5. `npm run pipeline -- snapshot` refetches views for every approved song in one run, keeps the
   top 10 per year, and writes `data/songs.json` plus a frozen copy in `data/snapshots/`.

Each run prints the units it used and logs them to `data/cache/quota-log.jsonl`. The key goes in
`YOUTUBE_API_KEY`; never commit it.

## Clips

Clips play through the YouTube IFrame Player API from the official upload (`start`/`end`
plus our own 3 second timer). Nothing is downloaded or re-hosted. The player is shown as a
200×200 corner dock while a clip plays, because YouTube's Required Minimum Functionality
rules require embedded players of at least 200×200 and do not allow hiding them. If a clip
can't play (embedding off, region block, offline, no video id), the card says "Clip
unavailable" and the round keeps going.

## Decisions taken from the spec's open questions

| # | Choice |
|---|---|
| Q1 | 10 songs per year, 5×2 grid (2×5 on phones) |
| Q2 | Player count stepper (1–8), then one name per player; names are remembered |
| Q3 | Hindi non-film songs (indipop, singles) are included |
| Q4 | Start year, then play on and stop any time; presets for 10 and 5 years |
| Q5 | Random reveal order each round |
| Q6 | 1 point for the top song, no partial credit |
| Q7 | Songs within 1% of the top song's views also count as correct |
| Q8 | 3 second clips; after the answer, ▶ plays 10 seconds |
