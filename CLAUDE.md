@AGENTS.md

# The Kyber Archive

Competitive ranking website for Star Wars: Unlimited (SWU) TCG players in Argentina. Deployed at **tka.ar**.

## Stack

- Next.js 16 (App Router) + TypeScript + Tailwind CSS 4
- Neon Postgres (dev and prod share the same DB)
- melee.gg API + Playwright scraping (localhost only — Vercel scraping was abandoned)
- Deployed to Vercel

## Project structure

- **Pages:** Leaderboard (/), Meta Report (/meta), Tournaments (/tournaments), Teams (/teams, hidden from nav), Player profiles, Tournament detail, Nacional qualification (/nacional, password ORDER66), ELO comparison (/elo), Seasons (/seasons), About (/about), Admin (/admin, PIN-protected)
- **Rating system:** ELO (K=32, start 1500) + Trial of Skill (+2 for beating higher-rated) + Placement bonuses at 50% scale across 6 tiers (Minor to Galactic)
- **Seasons:** Year 0 (pre-Jul 28 2025), Year 1 (Jul 28 2025 - Jul 26 2026), All-Time. Clean 1500 reset per season, 3-event minimum. No seeding, provisional systems, or carry-over.
- **Meta Report:** Score = Kyber 30% + TC 27% + WR 25% + Meta 18%. Period filters. Matchup matrix + picker. 5+ matches to appear.
- **Nacional:** Points-based qualification for TopToys national tournament with cascade logic
- **Admin:** PIN-protected. A single **Recalculate** button runs all steps (ELO -> Nacional -> Meta -> Stamp); there are no per-step buttons, but `POST /api/admin/recalculate?step=<elo|nacional|meta|stamp>` runs one. Rank snapshots only on tournament ingestion
- **Teams:** Auto-detected from username prefix (NT, OTC, CS, PORG, 3MQP)
- **Player aliases:** DB table mapping old usernames, admin UI for management

## SWU terminology

Use community terms, not game aspect names:
- **Splash** = 27HP base, **Force** = 28HP base, **Standard** = 30HP base, **Rare** = by name
- Use colors (Red, Green, Yellow, Blue) not aspect names
- When in doubt about community terms, ask Federico

## Scraping

- Scraping runs on localhost only (Vercel deployment failed due to Chromium bundling limits)
- Two-phase approach: Phase 1 clicks round buttons to discover round IDs, Phase 2 uses `page.evaluate(fetch)` with `length=1000` to get all matches
- Safety check: abort if any swiss round has <70% expected matches
- Standings use melee.gg `Rank` from `scraped_data`, not raw win-diff
- Usage: `node scrape.mjs <melee-url-or-id> <tier>` — needs sandbox disabled (Neon WebSocket + Playwright). Re-running replaces the tournament's matches/placements/decklists and recalculates ratings; still click Recalculate in Admin afterwards for Nacional/Meta
- **Missing Finals standings:** melee sometimes publishes no standings for the last round. The scraper falls back to the last non-empty standings tab (e.g. Semifinals) and applies later rounds' match results (winner takes the better rank, records + 3 pts/win updated). Before this fix it was done by hand in the DB (LUDUS 466082, LAW 469777)
- Tournament date comes from the page header (`MM/DD/YYYY h:mm AM -03`), falling back to standings `DateCreated` — not ingestion time
- Some events have no decklists submitted on melee (e.g. 469777) — "0 with decklists" is not necessarily a scrape bug
- To verify a scraper change, snapshot the tournament's DB rows (tournament, matches, placements, decklists, `scraped_data` standings), re-scrape, and diff

## Decks & colors

- **Base display:** always render `normalizeBase(base).display` (`src/lib/base-normalization.ts`, e.g. Mos Eisley → Yellow 30HP, Coaxium Mine → Splash Blue 27HP; rare bases keep their name). Tournament data exposes it as `baseDisplay` — use `baseDisplay ?? base` in UI
- **Deck colors = leader aspects + base aspect.** Leader aspects come from `LEADER_ASPECTS` in `src/lib/card-images.ts` (generated from card data); base aspect from `base-normalization.ts`
- `aspect_cache` (JSON array string, key `leader||base`) is only a fallback for leaders missing from card data. Some entries from melee are incomplete (e.g. Darth Vader VSL, Thrawn ...How Unfortunate) — harmless since card data wins. Always `JSON.parse` it, never split on commas
- **Manual decklists** (when players didn't submit lists on melee): insert into `decklists` with `decklist_guid = NULL` (UI handles missing link) **and** set `Decklists: [{DecklistName: "Leader - Base", DecklistId: null}]` on each player in `scraped_data.raw_json.standings`, so Admin re-ingest keeps them. A fresh re-scrape wipes them. Leader/base names must match existing DB spelling exactly (case-sensitive) or they split in the Meta Report — check against `SELECT DISTINCT leader/base FROM decklists` first. Done for 469777 on 2026-10-02

## Git & deploy workflow

- **Always use feature branches** — never commit directly to main
- Granular commits, ask before merging, delete branch after merge
- **Only deploy when explicitly asked** — don't auto-deploy after changes

## Deploying to Vercel

1. Build locally first: `npx vercel build` (or `npx vercel build --prod` for production)
2. Deploy the prebuilt output:
   - Preview: `npx vercel deploy --prebuilt`
   - Production: `npx vercel deploy --prebuilt --prod`
3. Environment variables are managed via Vercel dashboard / `vercel env pull` to sync `.env.local`
4. Domain: tka.ar

## Technical gotchas

- **npm registry:** Always use `--registry https://registry.npmjs.org/` — machine defaults to Spotify Artifactory which doesn't work for this personal project
- **CSS animations:** Dynamic color animations must be client components with `useId()` keyframes — SSR/Turbopack break all other approaches
- **CSS gradients in TW4:** Use `<span>` with pure inline styles (not `<p>`, not Tailwind classes) for `background-clip: text` inside cards
- **Kill dev server:** Always `kill -9` — graceful kill gets swallowed by sandbox
- **DB queries from CLI:** Use inline Node.js script reading `.env.local` manually (no `source`, no `dotenv`). Put the temp script in the repo root (so `@neondatabase/serverless` resolves) and delete it after; it needs the sandbox disabled (Neon uses WebSockets, blocked even with the host allowlisted). Wrap writes in a transaction

## References

- **GitHub repo:** srpatatas/kyber-archive (private), main tracks origin/main
- **SWU Card API:** swu-db.com for card data; official card database at `back.starwarsunlimited.com/api/card-database/cards` for images, aspects and set codes (needs Origin/Referer headers; the old `admin.starwarsunlimited.com` API is gone). Static maps generated by `scripts/generate-card-images.mjs`, which keeps existing entries and skips unreleased sets
- **Leader thumbnails:** the new API has no art-only thumbnails, so new leaders' thumbnails are hand-cropped from the deployed-side card art into `public/images/leaders/` (3:1, 500x166, face centered) and referenced from `LEADER_THUMBNAILS`. Never use the full card image as a thumbnail
- **Auth tokens:** `VERCEL_TOKEN` and `NEON_API_KEY` PATs in `.claude/settings.local.json`. `DATABASE_URL` in `.env.local` (pulled from Vercel)
