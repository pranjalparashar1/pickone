# pickone

pickone is a pass-and-play party game about Hindi film songs. Each round is one year. The year's
ten songs flip onto the board one at a time, each playing a 7 second clip from its official
YouTube upload, and then every player, in turn on the same device, secretly picks the song they
think has the **most YouTube views today**. Picking the top song scores a point.

```bash
npm install
npm run dev        # http://localhost:5173
npm run lint       # oxlint
npm test           # game logic and dataset tests (vitest)
npm run build      # site and Worker deploy config in dist/
npm run preview    # serves dist/ through the Worker locally
```

The site runs on a Cloudflare Worker that serves the build as static assets (`wrangler.jsonc`).
`npm run dev` and `npm run preview` run that Worker locally through `@cloudflare/vite-plugin`, so
links such as `/r/K7M2P` fall back to the app the same way they do in production.

Pushes to `main` deploy to Cloudflare through `.github/workflows/pages.yml`, which runs lint, the
tests and the build first. The deploy needs the repository secrets `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`. Every pull request runs lint, tests and the build through
`.github/workflows/ci.yml`.

## How a game works

- **Players:** 1 to 8 on one device. Each player has a name and, in games with more than one
  player, a cat avatar in its own colour. The player count and cats from the last game are
  remembered; names start blank.
- **Rounds:** pick a start year and the game plays every year from there to the last one. You can
  end the game at any time from the header, and an unfinished game can be resumed from the start
  screen.
- **Reveal:** after a 3-2-1 countdown the cards flip in a random order, each playing its clip
  (Next skips ahead). Once every card is up, Start picking hands the device round: players pick one
  at a time, and the lock button shows whose turn it is.
- **Answer:** the board re-sorts by views, shows who picked what, and the winning song plays for
  15 seconds. Tapping any card on the answer screen plays 10 seconds of it.
- **Scoring:** 1 point for picking the song with the most views. Only an exact tie on the top view
  count shares the win (the datasets have no such ties today). There is no partial credit.

### Modes

| Mode | Songs | Years |
|---|---|---|
| Classic | The year's top 10 songs by views | 1981–2025 |
| Cult classic | Ten cult classics of the year, none of them in that year's top 10 | 1997–2014 |
| Head to head | Two songs from any year, at most 2x apart in views; 8 rounds | Any |

Head to head is hidden: five taps on the pickone logo on the start screen show it (and hide it
again). It ignores the start year and deals fresh pairs every game from all 630 classic and cult
songs, never pairing two songs with the same views and never using a song twice in one game.

### Saved data on the device

Games in progress, player names, players and cats, the chosen mode, the head to head switch and
the volume are kept in `localStorage`. The game and names keys still use the project's old name
(`save-one-hindi:game:v1`, `save-one-hindi:names:v1`) so saves made before the rename keep working.
A saved game now records every round as dealt (each round's song ids and reveal order); games saved
in the older shape are converted when they load, so a game in progress carries over.

## Game logic

All game rules live in `src/game/`, which imports nothing from the rest of the app, so the same files can
run in the browser and, later, on a server for online rooms:

- `deal.ts` deals a whole game up front from one 32-bit seed (a seeded PRNG plus the head to head pair
  picker), so the same seed and data always give the same game. The app's only randomness is the seed.
- `scoring.ts` scores a round from the catalog's views, looked up by song id; a pick never carries views.
- `reducer.ts` is the game's state machine: `lock` for pass-and-play turns, and `pickOnline` for online
  picks keyed by player id, which can arrive in any order.
- `catalog.ts` builds the song lookup from the two datasets; `migrate.ts` converts older saves.

## Data

The game reads `data/songs.json` (classic, sorted by year then views) and `data/cult/songs.json`
(cult classic). Every record in a dataset shares one snapshot date. If
`data/songs.json` is missing, the app falls back to `data/songs.sample.json`, which is made up so
the game can be played end to end, and shows a striped "Sample data" banner.

Real data comes only from the YouTube Data API v3, through `scripts/pipeline.ts` (the top of that
file lists every option). It is built to spend as little quota as possible:

1. `npm run pipeline -- index` lists every upload of the label channels in `data/channels.json`
   (1 unit per 50 videos, about 2,000 units once; later runs only read new uploads). The list is
   cached in `data/cache/channels/`.
2. Write `data/candidates/<year>.json`: `films` (the year's top-grossing films plus films with hit
   soundtracks, with lead `cast` to rule out same-name films) and `songs` (non-film songs and any
   film songs worth naming). See `1996.json`. `node scripts/tracklists.mjs <year>` fetches each
   film's track list from English Wikipedia into `data/tracklists/`, which the resolver uses for
   song names and singers (`--refresh` fetches films that already have one again).
3. `npm run pipeline -- resolve 1996` matches films and songs against the cached uploads offline,
   looks up views for the matches (1 unit per 50), and only searches YouTube (100 units) for songs
   it can't find. Every lookup and search is cached in `data/cache/`, so re-running costs nothing.
4. **Human check** in `data/review/<year>.json`: fix song titles and wrong matches, add singers,
   set `clipStart` (the hook, in seconds; 60 until set), and set `"approved": true`.
5. `npm run pipeline -- snapshot` refetches views for every approved song in one run, keeps the
   top 10 per year, and writes `data/songs.json` plus a frozen copy in `data/snapshots/`.
   `npm run pipeline -- cult` builds `data/cult/songs.json` from the picks in `data/cult/picks.json`
   and refuses any pick that is in that year's top 10.

A song's views are those of its most-viewed upload on any channel. When the second-biggest upload
of the same song is within 20% of the biggest, the count is multiplied by 1.5 (two real uploads,
for example 72M and 65M, give 108M); otherwise the biggest upload counts alone. Views are never
summed, and remixes, covers and jukeboxes never count (`songViews` in `scripts/pipeline.ts`).

Each run prints the units it used and logs them to `data/cache/quota-log.jsonl`. The key goes in
`YOUTUBE_API_KEY`; never commit it.

## Clips

Clips play through the YouTube IFrame Player API from the official upload. Nothing is downloaded
or re-hosted. YouTube's Required Minimum Functionality rules require embedded players of at least
200×200 that are never hidden or muted, so the player sits exactly over the artwork of the card
that is playing while its clip is on. To start the next clip faster, a spare player only cues the
next video off screen, which plays nothing and shows no ad. If a clip can't play (embedding off,
region block, offline, no video id), the card is marked "Clip unavailable", tapping it does
nothing, and the round carries on.

Artwork is the film's poster from Wikipedia (`scripts/posters.mjs` writes `data/posters.json`), or
the YouTube thumbnail of the clip's video when there is no poster.
