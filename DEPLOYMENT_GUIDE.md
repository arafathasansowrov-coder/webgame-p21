# P-21 — Final Production Deployment Guide

This guide assumes the complete Phase 1–3 source tree, a Supabase project, and a Vercel project. Apply the SQL to a staging project first, then repeat against production after review. Keep all service credentials server-side.

## 1. Local verification

Requirements: Node.js `>=22.15.0` and npm.

```bash
npm install
npm run build
node --test tests/engine.test.mjs
```

Before deployment, confirm the production build exits with code `0`, all tests pass, and the generated `.next` directory is not committed. Run the app locally with `npm run dev` and verify `/api/health`.

## 2. Supabase database migration

1. Create a Supabase project and note its Project URL, anon/publishable key, and service-role/secret key.
2. In Supabase Dashboard, open **SQL Editor → New query**.
3. Open `supabase/schema.sql` from this repository and paste the entire file into the editor. Do not run only the Phase 2 additions: the file is the unified schema for the app.
4. Execute the SQL. Resolve every SQL error before proceeding. Take a database backup before applying it to an existing production database.
5. Run the verification queries below in SQL Editor.

```sql
-- Required RPCs must exist.
select proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in (
    'apply_match_move',
    'finalize_match_elo',
    'find_or_enqueue_match',
    'cancel_matchmaking_queue'
  )
order by proname;

-- Matchmaking RPC privileges: service_role should be the only application role
-- with EXECUTE; inspect every returned grantee.
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('find_or_enqueue_match', 'cancel_matchmaking_queue')
order by routine_name, grantee;

-- RLS must be enabled on the matchmaking queue.
select relname, relrowsecurity
from pg_class
where oid = 'public.matchmaking_queue'::regclass;

-- Expected publication members: matches, match_moves, announcements.
select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
  and tablename in ('matches', 'match_moves', 'announcements')
order by tablename;
```

Expected results: four RPC names; matchmaking RPC privileges restricted to `service_role` (not `anon` or `authenticated`); `relrowsecurity = true`; and exactly three Realtime publication rows. Also inspect the Supabase **Database → Policies** page and confirm RLS is enabled for every application table. Do not expose the service-role key to browser code.

Private match rows are intentionally protected by RLS. Direct private Realtime access requires an authenticated Supabase user who is a participant. Signed guest sessions and private spectator invite tokens are verified by server routes; those clients use the API fallback sync path rather than being granted private-table access.

## 3. Vercel environment variables

In Vercel, open **Project → Settings → Environment Variables**. Add the following for Production, and add Preview/Development values where those environments are used.

| Variable | Required | Value / purpose |
|---|---:|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase Project URL, e.g. `https://PROJECT_REF.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anon/publishable client key; public by design, protected by RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service-role/secret key; server-side only, never prefix with `NEXT_PUBLIC_` |
| `GUEST_TOKEN_SECRET` | Yes | At least 32 random bytes for signed guest cookies |
| `ADMIN_SECRET` | Yes | Long random secret for admin-only actions |
| `CRON_SECRET` | Yes | Long random secret for the scheduled expiry endpoint |
| `UPSTASH_REDIS_REST_URL` | Recommended | Upstash Redis REST endpoint for distributed rate limiting |
| `UPSTASH_REDIS_REST_TOKEN` | Recommended | Matching Upstash REST token |
| `ENABLE_ONLINE_DICTIONARY_FALLBACK` | Optional | Set to `true` to enable the external dictionary fallback; otherwise set `false` |

Generate three different secrets locally; do not reuse one value for all variables:

```bash
openssl rand -hex 32   # copy output to GUEST_TOKEN_SECRET
openssl rand -hex 32   # run again; copy to ADMIN_SECRET
openssl rand -hex 32   # run again; copy to CRON_SECRET
```

Do not commit `.env.local`, production credentials, or copied secret output. `.env.example` contains placeholders only. If Upstash is not configured, rate limiting falls back to per-instance memory and is not distributed across Vercel instances; configure Upstash for production traffic.

## 4. Vercel deployment

1. Import the repository into Vercel and select **Next.js** as the framework.
2. Confirm the project root is the repository root and the build command is `npm run build` (Vercel's Next.js default is also acceptable).
3. Set the environment variables above.
4. Keep the configured region in `vercel.json` (`sin1`) unless the project owner intentionally changes the deployment region.
5. Deploy a Preview first. Complete the smoke tests below before promoting to Production.
6. After adding or changing environment variables, trigger a new deployment so the build/runtime receives them.
7. Confirm the Vercel Cron entry for `/api/cron/expire-turns` exists. The endpoint requires `Authorization: Bearer <CRON_SECRET>`; do not invoke it without the configured secret.

## 5. Post-deploy smoke-test checklist

Run these checks on the deployed Preview URL first, then repeat the critical checks on Production.

- [ ] Open the app at 360px, 375px, and 390px viewport widths. Confirm the 10×10 board has no horizontal page overflow, clipped letters, or inaccessible cell controls.
- [ ] Confirm desktop navigation uses the left sidebar and mobile navigation opens through the drawer.
- [ ] Start an offline match, make several moves, reload the page, and confirm the same board, scores, turn, move history, preset, and AI difficulty restore. Start a new match and confirm the previous saved match is cleared; finish a match and confirm it is cleared too.
- [ ] Play a short match against each AI tier: Easy, Normal, Master, and Grandmaster. Confirm every AI move places exactly one legal A–Z letter and Grandmaster remains responsive on 10×10.
- [ ] Register and sign in using email/password. Confirm the Supabase session is restored after reload.
- [ ] In a fresh browser session, call `POST /api/auth/guest` and confirm a guest identity is returned and the `p21_guest_session` cookie is present with `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- [ ] Open two clients and test matchmaking. Confirm the queue can be cancelled and a matched room opens for both players.
- [ ] For authenticated participants with valid Supabase sessions, confirm Realtime match/move events update the board without relying on a six-second polling loop. Guest/private fallback sync is intentionally slower and API-authorized.
- [ ] Create a private room, copy its invite code, and join from the invited client. Confirm a non-invited client cannot read private match data.
- [ ] Test the consecutive timeout rule: P1 times out (turn passes), then P2 times out (P2 forfeits and P1 wins). Confirm a valid move resets the consecutive timeout streak.
- [ ] Confirm `/api/health` reports the database as connected and no required environment variables missing.
- [ ] Check Vercel function logs and browser console for unhandled errors, failed API calls, hydration warnings, or repeated subscription failures.

## 6. Release gate

Do not announce production readiness until the production build, test suite, Supabase SQL verification, and smoke-test checklist all pass. Keep a rollback deployment available. Record the deployed commit SHA, migration date, and test result with the release notes.
