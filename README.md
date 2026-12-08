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

Real data comes only from the YouTube Data API v3, through `scripts/pipeline.ts`:

1. Write a candidate list per year in `data/candidates/<year>.json` (titles, film, singers;
   see `data/candidates/README.md`). `1995.json` is a first draft.
2. `YOUTUBE_API_KEY=... npm run pipeline -- resolve 1995` searches YouTube, keeps the
   most-viewed embeddable upload that isn't a cover, remix, lofi or jukebox, and writes
   `data/review/1995.json` with alternatives.
3. **Human check:** open the review file, fix wrong matches, set `clipStart` (the hook, in
   seconds) and set `"approved": true`.
4. `YOUTUBE_API_KEY=... npm run pipeline -- snapshot` refetches every approved song's views
   in one run, keeps the top 10 per year, and writes `data/songs.json` plus a frozen copy in
   `data/snapshots/`. All records share one `viewsAsOf` date.

`search.list` costs 100 quota units; the default quota is 10,000 a day, so `resolve` stops
at `--budget 9000` and picks up where it left off the next day.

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
