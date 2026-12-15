> **Amended 15 Dec 2026:** the static site is hosted on Cloudflare Pages at `pickonesong.pages.dev`, and the Durable Objects live in a companion Worker. See "Hosting" in [`PROGRESS.md`](../PROGRESS.md). The rest of this document is unchanged.

# pickone: Combined Audit & Multiplayer Migration Handover

**Date:** 15 December 2026
**Repository:** `pranjalparashar1/pickone` (public), `main` at commit `8adbf72` (PR 46)
**Purpose:** Execution-agent handover for migrating `pickone` off GitHub Pages to a unified Cloudflare Workers host and adding true online multiplayer (private rooms + random Head-to-Head matchmaking) while keeping pass-and-play intact.

## 1. Executive Summary & Core Architecture Decision

Move **both** the Vite 8 + React 19 static frontend and the multiplayer backend onto a **single Cloudflare Worker (Static Assets + SQLite-backed Durable Objects)**, replacing GitHub Pages completely.

- **Why Cloudflare Workers (Static Assets) instead of Cloudflare Pages or a split GitHub Pages + Worker setup:**
  - Cloudflare now steers all new projects to Workers with Static Assets rather than Pages, and Pages cannot define Durable Object classes in the same project.
  - Keeping the frontend on GitHub Pages while hosting a separate Worker forces hash-based URLs (`#/r/CODE`), cross-origin WebSocket config, separate build environment variables, and two deploy pipelines that can drift out of sync.
  - A unified Worker gives **one repo, one `wrangler.jsonc`, one `npm run dev` (via `@cloudflare/vite-plugin`), one atomic deploy, clean `/r/CODE` URLs, and same-origin WebSockets**.
  - **Cost at hobby scale (\$0/month):** Static asset requests on Workers are free and unlimited (bypassing Worker compute). SQLite-backed Durable Objects are included on the Workers Free tier (100,000 requests/day, 13,000 GB-s/day compute, 5M SQLite row reads/day, 100k row writes/day, 5 GB storage), and incoming WebSocket messages are billed 20:1 with near-zero idle compute under WebSocket Hibernation.
- **Zero duplicated game logic:** `src/game.ts` is already a pure TypeScript reducer. After removing client-trusted inputs and UI-side randomness, the exact same game module runs inside the Durable Object on the server and locally for pass-and-play.
- **Async playback, server-authoritative clock:** Never attempt lockstep YouTube playback across devices. Pre-roll ads vary per viewer and iPhone Safari blocks audio not triggered inside a user tap. Instead, the server deals identical songs and owns round deadlines via Durable Object Alarms, while each device plays clips locally through the existing `ClipPlayer` (`src/youtube.ts`) unchanged.
- **Pass-and-play stays untouched:** Local play keeps working offline with bundled JSON and its existing `localStorage` save. If the online backend is unreachable, pass-and-play still works cleanly.

## 2. Consolidated Audit Findings (Baseline: `main` @ `8adbf72`)

### Verified Healthy
- **Datasets:** 450 classic songs (10/year, 1981–2025) and 180 cult songs (10/year, 1997–2014), single snapshot date (`2026-12-14`), every song has a unique `videoId`, zero exact view ties, zero overlap between cult and classic in any year.
- **Secrets hygiene:** No `YOUTUBE_API_KEY` found in tracked files, the 47 commits on `main`, or gzipped caches.
- **2004 "Hum Tum" nuance:** `data/review/2004.json` still points at "Aaj Hum Tum O Sanam" (Saathi), dropping the real "Hum Tum" (~78M views). Because 2004's #10 classic song sits at 197.5M views, Classic 2004 is unaffected; this only matters if "Hum Tum" is ever added to Cult or H2H.
- **Known open items (deferred unless noted):** 230/450 classic and 14/180 cult songs still on default 60s `clipStart` (owner will supply manual timestamps); `singers: []` on 169 classic and 63 cult film-derived songs (not displayed yet).

### Actionable Gaps to Fix

| Priority | Finding | Location | Required Action |
|---|---|---|---|
| **Blocker (Owner)** | GitHub's default branch is still stale v1 `claude/project-thread-5lbbqu` (`64b920d`, "Save One"), not `main`. | GitHub Repo Settings | Owner sets default branch to `main` and deletes stale `claude/*` branches. |
| **Critical** | `lock` action trusts `views` passed in by the caller and scores with them. | `src/game.ts`, `src/App.tsx` | Look up views strictly by song ID inside the reducer/server; ignore any client-supplied view counts. |
| **Critical** | Song order and H2H pairs use `Math.random()` inside the UI and pass results into actions. | `src/App.tsx` (`start`, `newOrder`, `nextOrder`) | Extract pure seeded `deal()` into `src/game/`; server calls it for rooms, local mode calls it client-side. |
| **Critical** | `lock` assumes sequential turn-based seat order (`picker`), incompatible with simultaneous online picks. | `src/game.ts` | Add an order-independent online pick action keyed by `playerId`. |
| **Critical** | Reveal chain (`revealNext`) is driven by `ClipPlayer` clip-end callbacks, making the local video player the game clock. | `src/App.tsx` | Keep for local pass-and-play; decouple online mode so each client reveals locally while the server owns round deadlines. |
| **High** | H2H fills its 8 rounds with fake years (`1981`–`1988`), corrupting `endStats` year range and hardest year. | `src/App.tsx`, `src/game.ts` | Key H2H rounds by round index (`0..7`) with the dealt pair stored directly on the round. |
| **High** | `vite.config.ts` uses `base: './'` for GitHub Pages subpath hosting, which breaks direct room URLs like `/r/CODE`. | `vite.config.ts` | Switch to `base: '/'` and enable SPA fallback (`not_found_handling: "single-page-application"`) in `wrangler.jsonc`. |
| **High** | Answer screen overflows at `375×548` (iPhone SE Safari), violating the no-scroll rule on the primary multiplayer device. | `src/components/Answer.tsx`, `src/index.css` | Fix compact vertical spacing before adding online opponent pick badges. |
| **High** | View counts ship in the static client bundle and sit in the public GitHub repo. | `data/songs.json`, `data/cult/songs.json` | Strip `views` from all `ROUND_START` WebSocket payloads (reveal only on `ROUND_REVEAL`). Accept public repo visibility for casual play; keep a server-only private snapshot later if ranked play is added. |
| **Medium** | `singers` contains raw Wikipedia link markup (e.g., `[[KK (singer)`) on 15 classic and 18 cult songs (284 strings across 41 review years). | `scripts/tracklists.mjs`, `data/` | Strip `[[...]]` markup in `scripts/tracklists.mjs`, clean shipped JSONs, and add a data test failing on any `[[`. |
| **Medium** | Test & CI gaps: H2H pair test barely verifies the 2x ratio rule; no classic dataset test; CI doesn't run `oxlint` and only runs on push to `main`. | `src/game.test.ts`, `src/data.test.ts`, `.github/workflows/` | Tighten H2H pair test, add classic dataset integrity tests, and add `ci.yml` running `oxlint`, `npm test`, and `npm run build` on every PR. |
| **Low** | Legacy naming & stale docs: `package.json` is `save-one-hindi`; storage keys are `save-one-hindi:game:v1` & `save-one-hindi:names:v1`; README & comments still cite 3s clips, 1% tie, Vercel/Netlify, and "views never boosted". | `package.json`, `src/storage.ts`, `src/types.ts`, `scripts/pipeline.ts`, `README.md` | Rename `package.json` to `pickone`, fix comments and README. **Do not rename `save-one-hindi:game:v1`** (preserves existing local saves); use `pickone:online:v1` for online reconnect tokens. |

## 3. Target Hosting & Repo Structure

### Single-Worker Deployment (`wrangler.jsonc`)

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "pickone",
  "main": "worker/index.ts",
  "compatibility_date": "2026-12-15",
  "assets": {
    "directory": "./dist",
    "not_found_handling": "single-page-application",
    "binding": "ASSETS"
  },
  "durable_objects": {
    "bindings": [
      { "name": "GAME_ROOM", "class_name": "GameRoom" },
      { "name": "MATCHMAKER", "class_name": "Matchmaker" }
    ]
  },
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameRoom", "Matchmaker"] }
  ]
}
```

- **Local dev:** Add `@cloudflare/vite-plugin` to `vite.config.ts` so `npm run dev` runs Vite 8 HMR and local `workerd` Durable Objects in one terminal.
- **Bundle hygiene:** Only `data/songs.json` and `data/cult/songs.json` are imported by `worker/`. Never bundle `data/cache/`, `data/snapshots/`, or `data/review/`.
- **Dependencies to add (requires owner approval):** `wrangler`, `@cloudflare/vite-plugin`, `@cloudflare/vitest-pool-workers`, and optionally `partyserver` + `partysocket` (Cloudflare's thin WebSocket/reconnect wrapper over Durable Objects; raw Hibernation API is also viable with zero runtime deps).

### Proposed Directory Additions

| Path | Responsibility |
|---|---|
| `src/game/` | Shared pure core: `reducer.ts`, `deal.ts` (seeded PRNG + H2H pair picker), `scoring.ts` (ID-based view lookup), `types.ts`. Imported by both `src/` and `worker/`. |
| `worker/index.ts` | Worker fetch router: enforces same-origin check on WebSocket upgrades, routes `/api/room/:code`, `/api/matchmake`, `/api/status`, and lets static assets handle everything else. |
| `worker/room.ts` | `GameRoom` Durable Object (WebSocket Hibernation, SQLite persistence, Alarm scheduler, authoritative game loop). |
| `worker/matchmaker.ts` | Global singleton `Matchmaker` Durable Object (H2H queue, live waiting count, Ghost match archive in SQLite). |
| `src/online/` | Client WebSocket hook/reconnect manager (`pickone:online:v1`), URL routing (`/r/:code`, `/h2h`), and online views (`OnlineLobby`, `OnlineBoard`, `OnlineAnswer`, `QuickMatch`). |

## 4. Multiplayer Architecture & Rules

### 4.1 `GameRoom` Durable Object (1 Instance per Room)

- **Room codes:** 5-character codes generated from a 31-character unambiguous alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789` — ~28.6M combinations, preventing brute-force guessing). Shareable URL: `https://<domain>/r/K7M2P`.
- **Supported modes:**
  - **Private Rooms (2–8 players):** Host chooses Classic (with start year), Cult (with start year), or Head-to-Head (8 rounds). Lobby shows connected seats, cat avatars, and a 1-tap **Copy link** button. Host can kick idle players or start the game.
  - **Random H2H Rooms (2 players):** Created automatically by `Matchmaker` and jumps straight to Round 1 with no lobby.
- **Server-authoritative state (persisted in DO SQLite):**
  - Seats (`playerId`, `name`, `cat`, `connected`, `reconnectToken`, `score`), `hostId`, `phase` (`lobby | playing | reveal | ended`), `mode`, `roundIndex`, dealt songs for the round, secret `picks` map, and `deadlineMs`.
  - Uses WebSocket Hibernation (`ctx.acceptWebSocket` + `setWebSocketAutoResponse("ping", "pong")`) with `ws.serializeAttachment({ playerId })` so rooms sleep between messages without losing connections.
- **Timings (driven by a single Durable Object Alarm):**
  - **10-song round (Classic / Cult):** `150s` pick deadline (covers ten 7s clips + pre-roll ads). Closes early the instant all connected players lock in.
  - **H2H round (2 songs):** `45s` pick deadline. Closes early when both players lock in.
  - **Answer screen hold:** `15s` auto-advance (host may click **Next** early in private rooms).
  - **Host handover:** If the host disconnects for `> 30s`, promote the next connected player automatically.
  - **Random H2H forfeit:** If an opponent disconnects for `> 60s`, award the match and close cleanly.
  - **Room TTL:** Wipe DO storage and close sockets `30 minutes` after the last activity.
- **Zero-auth reconnect:** Joining generates a persistent `clientId` + per-room `reconnectToken` stored in `pickone:online:v1`. Refreshing or waking a phone reclaims the player's seat, score, and current phase snapshot automatically. Disconnected players are marked away and never block a round from finishing.

### 4.2 `Matchmaker` Durable Object (Global Singleton: `idFromName("global-h2h")`)

- **Instant pairing:** Tapping **Quick H2H** opens a WebSocket to `/api/matchmake`. The moment two distinct `clientId`s are waiting, `Matchmaker` pops both, generates a 5-char room code, initializes `GameRoom` via DO-to-DO RPC, and sends `{ type: "MATCHED", roomCode }` to both clients.
- **Solving low-concurrency hobby traffic (zero dead-queue feeling):**
  - **Live queue pulse:** `/api/status` (or initial WS message) exposes a lightweight indicator (`1 waiting`) on the online entry when someone is currently in queue.
  - **15-second fallback (instead of a 60s dead wait):** After 15 seconds alone in queue, surface two compact actions directly on the waiting screen without leaving the queue:
    1. **Share link** — converts the waiting session into a 1-tap H2H invite link (`/r/CODE`) to send a friend.
    2. **Play a Ghost** *(optional, gated on owner approval)* — launches an 8-round H2H match against an anonymized past human player's recorded picks and lock-in timings stored in `Matchmaker`'s SQLite table.
- **Optional v1.1 high-leverage addition — Daily H2H:** Deterministically seed 8 H2H pairs from the UTC date (`YYYY-MM-DD`). Everyone gets the same 8 matchups each day with a shareable emoji result grid and zero matchmaking wait.

### 4.3 Wire Protocol (JSON over WebSocket)

| Direction | Message Type | Payload & Rule |
|---|---|---|
| C → S | `JOIN` | `{ clientId, reconnectToken?, name, cat }` — trims name (max 16 chars), strips control chars, applies short blocklist in random H2H. |
| C → S | `CONFIG` | `{ mode, startYear? }` — host only, lobby phase only. |
| C → S | `START` / `NEXT` / `REMATCH` | Host only (or both players in H2H rematch). |
| C → S | `PICK` | `{ roundIndex, songId }` — validated against current round's dealt song IDs; accepted once per player before `deadlineMs`. |
| S → C | `ROOM_STATE` | Full sanitized snapshot on connect/reconnect (`roomCode`, `phase`, `hostId`, `players`, `scores`, `roundIndex`, `deadlineMs`, current stripped songs or reveal data). |
| S → C | `ROUND_START` | `{ roundIndex, year?, songs: StrippedSong[], deadlineMs }` — **no `views` field**. |
| S → C | `PLAYER_LOCKED` | `{ playerId, lockedCount, totalConnected }` — broadcasts lock-in state without revealing which song was chosen. |
| S → C | `ROUND_REVEAL` | `{ ranking: FullSongWithViews[], picks: Record<playerId, songId>, winners: songId[], scores, nextAtMs }`. |
| S → C | `GAME_OVER` | `{ finalScores, summary }`. |

### 4.4 Playback, iOS Safari & UI Rules

- **Strict adherence to `youtube.ts` ToS & PR 36/38 lessons:** Reuse `ClipPlayer` unchanged—always visible, `>= 200×200`, never muted, never stop-and-reload on suspected refusal.
- **iOS Safari online flow:**
  - Replace the automatic 3-2-1 countdown in online rounds with a per-device **Start Round** tap that triggers the first clip *synchronously inside the tap gesture*, avoiding iOS Safari's ~1s post-gesture autoplay block.
  - Because `ROUND_REVEAL` arrives via WebSocket (not a user tap), display the winning song ready to play on a single tap instead of attempting unprompted autoplay.
  - Test both flows on a **real iPhone** before merging PR 4.
- **Strict adherence to owner UI rules:**
  - Flat dark theme (Wada #298 Classic, #313 Cult, #299 Cats), zero gradients, zero card borders, zero outlined buttons, SVG icons only, no scrolling, no smaller fonts, minimal text.
  - **Zero extra chrome:** Existing cat avatars double as live status indicators during picks (dimmed = thinking, lit = locked in) and appear beside each song row on the Answer screen to show who picked what.
  - Opening `/r/CODE` auto-unlocks H2H on that device if the room is H2H and drops the player straight into the name/cat join screen.

### 4.5 Security, Abuse & Operational Guardrails

- **Same-origin WebSocket enforcement:** Reject any WS upgrade whose `Origin` header does not match the deployed host (plus `localhost` in dev).
- **Rate limits:** Cap incoming WebSocket messages at ~10/sec per connection; throttle room creation and room joins per IP (`CF-Connecting-IP`) to block code brute-forcing.
- **Name hygiene:** Trim whitespace, cap at 16 characters, strip control/zero-width characters, and apply a compact profanity blocklist in random H2H.
- **Fairness transparency:** Views are stripped from `ROUND_START`, preventing casual DevTools inspection. Because `data/songs.json` is public on GitHub and YouTube views are public, round deadlines limit manual lookups; true ranked integrity later would require a private server-only snapshot (e.g., stored in Cloudflare R2). Note also that `songViews()` applies a `1.5x` multiplier when two uploads are within 20%, which is great for ranking but worth noting if ranked players ever compare numbers against YouTube.

## 5. Step-by-Step Phased PR Plan (with Approval Gates)

Every PR is independently shippable and must leave pass-and-play working identically.

| PR | Scope & Deliverables | Automated & Manual Verification |
|---|---|---|
| **PR 0: Housekeeping & Pre-Migration Fixes** | Add `.github/workflows/ci.yml` (`oxlint`, `npm test`, `npm run build` on PRs). Rename `package.json` to `pickone`. Fix stale comments (`src/types.ts`, `scripts/pipeline.ts`) and rewrite `README.md`. Strip `[[...]]` Wikipedia markup in `scripts/tracklists.mjs` and clean JSONs. Tighten H2H 2x-ratio test and add classic dataset integrity tests. Fix `375×548` Answer screen overflow. *(Owner separately sets GitHub default branch to `main` and deletes stale `claude/*` branches.)* | CI green on PR; data test fails on any `[[` in singers; Playwright screenshot check at `375×548` shows zero overflow; pass-and-play unchanged. |
| **PR 1: Shared Pure Game Core** | Refactor `src/game.ts` into `src/game/` (`reducer.ts`, `deal.ts`, `scoring.ts`, `types.ts`). Move `Math.random()` dealing out of `App.tsx` into seeded `deal()`. Make scoring look up `views` by song ID (never trust caller views). Key H2H rounds by index instead of fake years `1981`–`1988`. Add order-independent `pickOnline(playerId, songId)` action. | Unit tests: identical seed produces identical deal; H2H pairs obey 2x cap with zero repeats; scoring ignores spoofed views; cult never overlaps classic. Manual pass-and-play check on desktop + real iPhone. |
| **PR 2: Host Migration to Cloudflare Workers** | Switch `vite.config.ts` to `base: '/'` and add `@cloudflare/vite-plugin`. Add `wrangler.jsonc` with Static Assets + SPA fallback (`not_found_handling: "single-page-application"`). Replace GitHub Pages deploy in `.github/workflows/pages.yml` with `cloudflare/wrangler-action` (gated on lint + test + build). | **Approval Gate 1 (Owner):** Verify existing pass-and-play (Classic, Cult, H2H, saved local games, audio playback) works identically on the Cloudflare URL on desktop and real iPhone Safari before any multiplayer code lands. |
| **PR 3: `GameRoom` DO Skeleton & Game Loop** | Implement `worker/index.ts` and `worker/room.ts` with WebSocket Hibernation, SQLite persistence, Alarm deadlines (`150s` / `45s` / `15s`), host handover (`30s`), room TTL (`30m`), reconnect tokens, same-origin check, and message rate caps. Strip `views` from `ROUND_START`. | Vitest suite on `@cloudflare/vitest-pool-workers` with manual alarm stepping: early close on all-locked, deadline close on timeout, late pick rejection, mid-round reconnect preserves score, host disconnect handover. |
| **PR 4: Online Client (Private Rooms)** | Add `src/online/` (`useRoom`, `/r/:code` routing, `pickone:online:v1` storage). Add minimal Setup toggle (`Pass & Play` / `Room`), Create & Copy Link lobby, cat-avatar lock-in indicators, per-round Start tap (iOS-safe), and tap-to-play Answer screen with cat pick badges. | Playwright 2-window E2E against local `vite dev` using `scripts/shots.mjs` stand-in player. **Approval Gate 2 (Owner):** Live 3-device playtest (real iPhone + Android + laptop) confirming ad tolerance, mid-round refresh reconnect, and zero scroll. |
| **PR 5: Random H2H Matchmaking (`Matchmaker` DO)** | Implement `worker/matchmaker.ts` singleton DO, Quick H2H queue, live waiting pulse, `60s` opponent forfeit, and `15s` fallback (**Share invite link** + optional **Play a Ghost**). Auto-unlock H2H on direct `/r/:code` or `/h2h` links. | Workers Vitest tests for pairing, duplicate-`clientId` guard, queue leave, concurrent pairs, and Ghost replay; 2-phone live match test. |
| **PR 6: Hardening, Load Test & Optional Daily H2H** | Add IP join throttling, random-match name blocklist, graceful offline banner when server is unreachable (while keeping local play active), and a 50-room simulation script. *(Optional: UTC-seeded Daily H2H mode.)* | **Approval Gate 3 (Owner):** Run 50-room load script against deployed Worker, inspect Cloudflare dashboard usage vs. Free tier limits, and approve public launch. |

## 6. Decisions Required from Owner Before PR 0 / PR 2

- [ ] **GitHub settings (now):** Set default branch to `main` and delete stale `claude/*` branches.
- [ ] **Cloudflare account (before PR 2):** Create account, decide whether to use `*.workers.dev` or a custom domain, and add `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` as GitHub repo secrets.
- [ ] **Dependency approval:** Approve adding `wrangler`, `@cloudflare/vite-plugin`, `@cloudflare/vitest-pool-workers`, and decide whether to use `partyserver`/`partysocket` or raw Durable Object Hibernation API.
- [ ] **H2H visibility:** Promote Head-to-Head to a visible mode in online play (recommended for Quick Match), or keep it hidden behind the 5-tap Easter egg except via direct links?
- [ ] **Launch scope:** Ship Private Rooms + Random H2H together, or ship Private Rooms (PR 4) to friends first and turn on Random H2H (PR 5) after Gate 2?
- [ ] **Empty-queue & Daily features:** Include **15s Ghost opponent fallback** in PR 5 and **Daily H2H** in PR 6, or keep PR 5 strictly to the 15s "Share invite link" fallback?
- [ ] **Deadlines & views:** Confirm `150s` (10-song) / `45s` (H2H) / `15s` (answer hold) timers, and confirm casual public-repo view counts are acceptable for v1 (deferring private server-only snapshots to ranked play).
