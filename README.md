# P-21 — Full-Stack Web Edition (Vercel + Supabase Realtime)

Competitive turn-based multiplayer English word strategy game: players place exactly one A–Z letter per turn and score the highest-scoring valid horizontal or vertical word formed (one side only; ties score either side). **5 board presets** (`4×5` to `10×10`), **10 custom themes**, **4-tier AI bot**, **Pass-and-Play offline**, **Spectator mode**, **Elo K=32 Leaderboard**, and the real **125,544-word English dictionary** (`public/p21_words.txt`).

## 1. Deploy Directly to Vercel (5 Minutes)

1. Push this folder to a GitHub repository (or run `npx vercel` inside this folder).
2. Import the repository in [Vercel](https://vercel.com/new) — Vercel auto-detects **Next.js 15** and `vercel.json` (configured for Singapore `sin1` region for low latency from South Asia).
3. Local offline, Pass-and-Play, and AI modes can be previewed without Supabase. Production online rooms, accounts, leaderboard persistence, and atomic match updates require the Supabase environment variables below.

## 2. Enable Full Production Backend (500–1,000+ Concurrent Players)

Because Vercel serverless functions are stateless, persistent storage and live match sync for 500–1,000 concurrent players run on **Supabase PostgreSQL + Realtime**:

1. Create a free project at [Supabase](https://supabase.com).
2. Open **SQL Editor**, paste the entire `supabase/schema.sql`, and click **Run**.
3. Copy your project URL, `anon` key, and `service_role` key from **Project Settings → API**.
4. In **Vercel → Project Settings → Environment Variables**, add:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GUEST_TOKEN_SECRET` (at least 32 random bytes; required in production)
   - `ADMIN_SECRET` (long random secret)
   - `CRON_SECRET` (long random secret)
   - *(Optional for multi-region rate limiting)* `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`
5. Redeploy on Vercel. Check `/api/health` — it should return `"backend": "supabase-postgres"`.

## 3. Local Development

```bash
npm install
npm test
npm run dev
# Open http://localhost:3000
```

See `ANTIGRAVITY_HANDOVER.md` for the full architecture, security rules, scaling notes, and copy-paste prompt for **Google Antigravity**.

## Phase 2 — Database & Multiplayer deployment notes

1. Apply the complete `supabase/schema.sql` in the Supabase SQL Editor (the script is designed to be rerun safely for publication membership and the welcome announcement seed).
2. Matchmaking now requires Supabase `service_role` access and the `find_or_enqueue_match` / `cancel_matchmaking_queue` RPCs. The browser never supplies an Elo rating; the RPC reads `profiles.rating`.
3. `POST /api/matchmake` joins or checks the PostgreSQL queue. `POST /api/matchmake/cancel` removes the caller's queue row.
4. Signed-in users load their profile through `GET /api/profile`; the API ensures a profile row exists without resetting existing Elo/statistics.
5. Public match Realtime events are available to browser clients. Private row events require a Supabase-authenticated participant (`auth.uid()` must be in `matches.player_ids`). Signed guest sessions and invite-only spectators use the authorized server match API fallback instead of direct private-table Realtime access.
6. Upstash Redis remains optional but recommended for distributed rate limiting. Without it, the in-memory limiter is per serverless instance only and is not a global limit.


## Phase 3 — Game & Frontend
- The four offline AI tiers use separate policies: casual randomized play, top-candidate randomized play, positional/threat-aware play, and bounded one-ply reply minimization.
- Active offline matches auto-save and restore through the versioned `p21_offline_match_v1` localStorage snapshot. Invalid snapshots are discarded; starting a fresh offline match or finishing the current match clears the saved state.
- PWA install metadata, PNG/SVG icons, and the Apple touch icon use the Soft Linen palette (`#F6F5F0` / `#2F6F62`).

## Phase 4 — Production release
- Use `DEPLOYMENT_GUIDE.md` for the full local verification, Supabase migration, Vercel environment setup, deployment, and post-deploy smoke-test procedure.
- See `PHASE4_AUDIT.md` for the Phase 2/Phase 3 archive comparison and static audit results. The full Next.js production build must still pass in a dependency-enabled environment before release.
