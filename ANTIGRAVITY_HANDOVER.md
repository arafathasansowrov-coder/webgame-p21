# P-21 Web Project — Complete Handover & Antigravity Prompt

This document gives **Google Antigravity** (or any senior full-stack engineer) everything needed to take the bundled **Next.js 15 + TypeScript + Supabase Realtime** project (`p21-vercel-fullstack.zip`) from MVP to a hardened production deployment capable of handling **500–1,000 concurrent players** on **$0–$25/mo** infrastructure.

---

## 1. Ready-to-Copy Prompt for Google Antigravity

Copy everything inside the code block below and paste it directly into **Antigravity** after opening the extracted `p21-vercel` project folder:

```text
You are taking over the P-21 Multiplayer English Word Strategy Web App (Next.js 15 App Router, React 19, TypeScript, Tailwind CSS v4, deployed on Vercel + Supabase PostgreSQL & Realtime).

Target Scale: 500–1,000 concurrent players with low latency from Bangladesh/South Asia (Vercel region: sin1).

Inspect the existing files first (`src/lib/engine.ts`, `src/lib/dictionary.ts`, `src/lib/store.ts`, `src/lib/themes.ts`, `src/app/api/**`, `src/components/P21App.tsx`, `supabase/schema.sql`, `public/p21_words.txt`, `vercel.json`).

Complete the following production hardening tasks in order, keeping all existing rules and 10 themes intact:

1. **Full Supabase Auth + Realtime Subscription Wiring:**
   - Replace the 2.5s polling loop in `src/components/P21App.tsx` with live `supabase.channel('match:' + match.id).on('postgres_changes', ...)` subscriptions when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured (keeping polling as a clean fallback).
   - Use Email/Password authentication and one-click Guest Play.
   - Verify authenticated JWTs inside `/api/matches/**`, `/api/profile`, and `/api/reports` so clients cannot spoof another player's `playerId`.

2. **Atomic Concurrency & Turn-Timer Persistence (500–1,000 Concurrent Users):**
   - Convert move submission in `src/app/api/matches/[id]/move/route.ts` to use optimistic locking (`WHERE id = $1 AND version = $2`) or a PostgreSQL RPC function in `supabase/schema.sql` so two simultaneous requests can never overwrite board state or double-score.
   - Add a scheduled Vercel Cron route (`/api/cron/expire-turns`) or lazy deadline check on `GET /api/matches/[id]` so expired `turn_deadline_at` turns automatically pass or forfeit even across serverless cold starts.
   - Wire Elo K=32 rating updates into `profiles` atomically when a match finishes (`board_full`, `resignation`, or `timeout`).

3. **Move Validation & Security Hardening:**
   - Add unit + integration tests covering: P-21 highest-side multi-direction scoring, tie handling, standalone `A`/`I` scoring, idempotent `clientMoveId`, private match `403` enforcement, and spectator read-only enforcement.
   - Upgrade profanity filtering in `src/lib/dictionary.ts` with a configurable blocklist table in Supabase (`dictionary_overrides`).
   - Confirm `public/sw.js` never caches `/api/*` or Supabase responses.
   - Run `npm run build` and verify zero TypeScript, ESLint, or hydration errors, then test mobile layout on 360×740 viewport including the 10×10 board.

4. **Deployment Checklist:**
   - Output the exact Vercel Environment Variables needed, Supabase SQL verification check, and a step-by-step live smoke test script for verifying 2-player real-time play + 1 spectator.
```

---

## 2. Project Requirements & Rules Summary

- **Single P-21 Ruleset:** Players place exactly one English letter (`A–Z`) into an empty cell per turn. Horizontal and vertical words passing through that cell are evaluated; only the highest-scoring valid side is counted. If both sides tie, either one side may be selected, never both. Standalone `A` and `I` score one point; other isolated letters score zero.
- **Board Presets:** `4×5` (Quick Blitz), `5×6` (Compact), `6×6` (Standard P-21), `8×8` (Tactical), `10×10` (Grand Board).
- **End Conditions:** Board full (highest score wins), resignation, mutual end agreement (draw), or timer expiration.
- **AI Bot Tiers:** `Easy`, `Normal`, `Master`, `Grandmaster`.
- **Dictionary:** Bundled real `public/p21_words.txt` (**125,544 English words**) + optional `api.dictionaryapi.dev` fallback.
- **Rating System:** Elo `K=32` (default starting rating `1200`).
- **Themes (All 10 Included):** Classic Slate, Naruto, DOOM, Miraculous Ladybug, Iron Man, Thor, Spider-Man, Sung Jin-Woo, Cyber Tokyo, Daylight Paper + 4 tile styles (`Rounded`, `Sharp`, `Tactile`, `HUD`).

---

## 3. Why Vercel + Supabase Handles 500–1,000 Concurrent Players

| Layer | Technology | Why It Scales |
| :--- | :--- | :--- |
| Frontend & CDN | Vercel Next.js 15 (`sin1` region) | Edge-cached static assets, instant mobile loads in Bangladesh |
| Authoritative API | Vercel Serverless Functions (`/api/*`) | Auto-scales horizontally with zero manual server management |
| Database | Supabase PostgreSQL (`supabase/schema.sql`) | Indexed `(visibility, status, updated_at)`, `(rating, wins)`, `(turn_deadline_at)` + RLS |
| Live Sync | Supabase Realtime (WebSockets over Phoenix) | Offloads persistent socket connections from Vercel Serverless |
| Rate Limiting | Upstash Redis REST (optional env vars) | Prevents spam/move-flooding across serverless instances |
| Offline Resilience | PWA Service Worker + Local 125K Dictionary | Pass-and-Play and AI work with zero backend dependency |

---

## 4. Environment Variables (Vercel)

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
ADMIN_SECRET=long-random-string
UPSTASH_REDIS_REST_URL=optional
UPSTASH_REDIS_REST_TOKEN=optional
ENABLE_ONLINE_DICTIONARY_FALLBACK=true
```

## Phase 2 — Database & Multiplayer
- Matchmaking uses `public.matchmaking_queue` through service-role-only transactional RPCs `find_or_enqueue_match` and `cancel_matchmaking_queue`; the server obtains rating from `profiles.rating` and ignores client rating claims.
- `POST /api/matchmake/cancel` cancels queue membership. The client polls the same transactional RPC every 10 seconds while queued; duplicate requests return an existing active match rather than creating a second queue entry.
- Signed-in profile statistics load through `GET /api/profile`. Elo finalization ensures missing profile rows inside the same transaction and marks `elo_applied` only after both profile updates succeed.
- Realtime subscription suppresses fallback polling while subscribed; disconnected clients use a 20-second API sync plus visibility/reconnect sync. Private table Realtime is available only to authenticated participants through RLS; signed guests and invite-only spectators use server API synchronization.
- Redis rate-limit increments and TTL repair execute atomically in one Lua script. The in-memory fallback is per-instance only.
- Timeout winner interpretation: the handover says the first timeout passes the turn and the second forfeits. Therefore if P1 times out first and P2 times out second, P2 forfeits and P1 wins; the higher score is not used for this timeout-forfeit result.


## Phase 3 — Game & Frontend
- AI policies are intentionally distinct: Easy chooses casual lower-value moves, Normal randomizes within a short high-value shortlist, Master adds positional and local-reply-threat evaluation, and Grandmaster performs capped one-ply reply minimization.
- AI search is bounded to the top 10 candidate moves and an 8-letter reply alphabet for Grandmaster, including on the 10×10 board.
- Active offline matches are stored under `p21_offline_match_v1` with schema version 1 and validated board, preset, score, turn, move-history, timeout, AI-tier, and timestamp data. Invalid snapshots are discarded; new games and completed games clear the saved state.
- The PWA uses the Soft Linen colors (`#F6F5F0` background and `#2F6F62` theme), 192×192 / 512×512 PNG and SVG icons, and a dedicated 180×180 Apple touch icon.
- Mobile board tiles use constrained grid tracks and clipped, non-wrapping letter cells to keep the 10×10 board within narrow viewports.


## Phase 4 — Final audit and deployment
- Exact Phase 2/Phase 3 archive comparison found no missing Phase 2 files; all 41 Phase 2 regular files are present in Phase 3. See `PHASE4_AUDIT.md` for entry/file counts and intentional cleanup.
- `DEPLOYMENT_GUIDE.md` is the canonical local verification, Supabase migration, Vercel environment, deployment, and post-deploy smoke-test runbook.
- Server-only guards protect the Supabase service store, guest-token authentication, filesystem dictionary, and rate limiter modules.
- The countdown clock is updated in an effect rather than reading the wall clock during render.
- Automated tests pass 15/15. A full Next.js production build remains an external release gate because dependency installation timed out in the packaging environment; do not treat this package as production-build verified until `npm run build` passes.
