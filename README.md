# Picks web app

Vanilla JS front end backed by a small Express API. Three URL routes share one
shell and client-side routing: `/login`, `/picks`, `/leaderboard`.

## Run

```bash
npm install
npm start
# open http://127.0.0.1:3000 → /login
```

## Deploy as static site

- Set `config.js` `apiBaseUrl` to your API origin.
- For GitHub Pages project URL hosting (`https://<user>.github.io/<repo>/`), set `basePath` to `/<repo>` (or leave empty to auto-detect on `github.io`).
- GitHub Pages SPA support: `404.html` + the redirect-restore script in `index.html` preserve `/login`, `/picks`, `/leaderboard` deep links.


Demo accounts from the sample seed sign in by display name: `Ava Pickens`,
`Ben Ziffer`, `Carla Lines`, `Devin Ormsby`, and `Elena Streak`. Existing
databases also accept the placeholder phones `0000000001`–`0000000007` assigned
during the phone-identity migration. They are absent after a data wipe; use the
Signup link to add a new user.

## Pages

- **`/login`** — a `Welcome to NFL Picks !!!` banner in place of the normal topbar
  and its bottom rule, a phone-or-display-name entry, a Login button, a Signup
  link that reveals a form for adding a user to `nfl.app_user`, and a rail of all
  32 team logos.
  Sign-in accepts a US phone number or a display name. Pressing Login or Enter
  with an unknown identifier opens the signup panel and asks for a phone number
  and display name. New users are signed in automatically after signup; a
  uniqueness re-check then runs first and reverts the new account to the login
  screen if the phone or display name is already in use.
- **`/picks`** — a horizontal week strip with the current week auto-selected,
  and the selected week's games listed vertically below it. Week chips are
  season-aware (`Pre N`, `Week N`, `Playoffs N`); the default week is the one
  after the latest completed week, so it advances through the playoffs. Each
  matchup shows both teams' abbreviations, logos, and win/loss records.
  Selecting a game expands the three-pick form (spread, total, moneyline)
  directly under that game row; saved or queued picks for the game appear
  inline in the dropdown. Wagers are chosen in $5 increments. Requires a cached
  user. The signed-in user's current balance is shown at the top.
- **`/leaderboard`** — the same season-aware week selector as `/picks`, a
  weekly standings table for the selected week (top three plus you), and the
  Overall standings table. Requires a signed-in user (same idle timeout as
  `/picks`). The signed-in user's current balance is shown at the top, and the
  signed-in user is always listed in the Overall table and in the selected week
  when they have a row.
- An **Odds Calculator** button sits to the right of the Leaderboard link in the
  header on the Picks and Leaderboard pages; it opens a dismissible dialog with
  the odds and payout calculator.
- The header avatar (first letter of the display name) opens an account menu
  for changing the display name, changing the phone number, and opting into
  text reminders (`beta`). The reminder preference is stored, but no messages
  are sent yet.
- A rounded **Help** button beside the avatar opens a dialog explaining the
  three pick types, where the odds come from, and the week/leaderboard flow.
- A first visit to `/login` shows a full-screen welcome gate with the $100,000
  starting balance, a short app description, an entertainment-only disclaimer,
  and a claim button. Claiming stores `nfl_welcome_claimed` in `localStorage`.

Highlights show `Avg Bet` immediately after `Wins–Losses`. Overall highlights show
current balance (starting at $100,000 plus settled pick results).
The API also rejects wagers that are not multiples of $5 for new picks.
The normal topbar uses `Login` for the sign-in route and `Picks` when signed in;
`/login` replaces it with the welcome banner. When signed in, `Refresh` fetches
latest scores/odds into Postgres, settles completed games, and syncs the latest
data to the browser cache.
Logging out clears only `currentUser`; cached picks and standings remain.

## Activity panel

Below the header on every page, a collapsible Activity panel shows what the app
is currently doing. Steps are grouped by goal (account, picks, scores, pending
uploads, logos) and only the running step is bold; completed steps get a check
mark. Starting a new operation resets the panel, and the expanded/collapsed
choice is remembered in `localStorage`. The summary reads `Processing · …` while
work is running and ends with `Idle · …` once it settles; the status dot is blue
and pulsing while running, green when idle, and red when something failed.

## Team logos

Source logo PNGs (128×128 web size) live in `web/logos/`. `db/import_team_logos.js`
loads them into `nfl.team.logo_image` / `logo_mime_type` in Postgres, and
`node db/generate_logo_manifest.js` writes `web/logos/manifest.json` mapping each
team to its PNG.

On boot the web app loads the manifest from the same origin as the app, fetches
the logo images, and stores them in IndexedDB as blobs. If the manifest or any
images are unavailable, it falls back to `GET /api/team-logos` (the same images
served from Postgres). UI components render logos from the cached blobs, with
abbreviation fallbacks when a logo is missing. The login rail uses cached teams
when available and falls back to a built-in 32-team list when the teams table is
empty.

Source: `/home/charlesr/Downloads/NFL_logos` (32 transparent 512×512 PNGs).
To regenerate the 128×128 web copies:

```bash
for f in /home/charlesr/Downloads/NFL_logos/*.png; do
  magick "$f" -resize 128x128 "web/logos/$(basename "$f")"
done
```

## What is stored in IndexedDB

Database: `nfl_picks_cache`, version 6.

- `currentUser` — the logged-in user's id, phone number, and display name. Session only;
  only one session row is kept.
- `users` — all active demo users.
- `picks` — picks cached in this browser, persisted across logout and user
  switch. The picks page shows only the signed-in user's picks.
- `games`, `teams`, `oddsQuotes` — public schedule and current odds.
- `teamLogos` — NFL logo image blobs downloaded once from Postgres and reused
  across sessions.
- `leaderboard` — all rows from `nfl.leaderboard` (`week`, `season`, `all_time`).
- `syncMeta` — schema version, last sync time, and server revision.

The first load takes one full snapshot. Later loads request only rows changed
since the stored revision. If games are cached but teams are missing, the client
refetches a full snapshot because team rows are not sent incrementally; full
snapshots preserve the active session when that user still exists. New picks are
posted to the server; the server returns the saved rows and a fresh leaderboard
snapshot, which the client merges locally.
The full leaderboard and the compact highlights are both queries over the same
`leaderboard` store.

## API

- `POST /api/login` — `{ identifier }`; matches a US phone number or display name
- `POST /api/users` — `{ phoneNumber, displayName }`; creates a new active user
- `PATCH /api/users/:id` — `{ displayName?, phoneNumber?, smsReminders? }`; updates an active user
- `POST /api/users/scrub` — `{ userId }`; re-checks phone/display uniqueness and
  deletes the freshly created account on a collision
- `GET /api/bootstrap` — full snapshot without a session user
- `GET /api/me/bootstrap?userId=...` — full snapshot with a session user
- `GET /api/changes?since=<revision>&userId=...` — changed/new rows, tombstones, and leaderboard (`/api/sync` is kept as an alias)
- `GET /api/team-logos` — team logo images (base64) for one-time IndexedDB caching
- `POST /api/picks` — `{ userId, gameId, picks: [...] }`; returns saved rows
- `POST /api/picks/batch` — `{ userId, items: [...] }`; uploads queued picks by week. Safe to retry: identical picks already saved on the server return success (`alreadySavedGames`), while a different saved selection returns `409` with `existingGameIds`/`conflictingGameIds`
- `POST /api/settle` — runs `nfl.settle_completed_games()`

Set `DATABASE_URL` to point at a different Postgres/Neon database. Migrations
use the direct/unpooled URL; the app should use the pooled URL on Neon.
