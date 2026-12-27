# P-21 Phase 2 — Supabase SQL Editor checklist

## Before running
- Take a Supabase database backup or confirm point-in-time recovery is available.
- Confirm the project has the `supabase_realtime` publication (standard Supabase projects create it by default).
- Keep `SUPABASE_SERVICE_ROLE_KEY` server-side only; never add it to a `NEXT_PUBLIC_` variable.

## Apply
1. Open Supabase Dashboard → SQL Editor → New query.
2. Open the project's `supabase/schema.sql` from this ZIP.
3. Paste the **entire file**, including the existing Phase 1 functions/RLS and the Phase 2 additions, into the SQL Editor.
4. Run it once and confirm the query completes without errors. It is designed to be rerunnable: policies are dropped/recreated, publication membership is checked before adding, and the welcome announcement uses a fixed ID with `ON CONFLICT DO NOTHING`.

## Verify in SQL Editor
Run the following read-only checks:

```sql
-- The new RPCs should exist.
select proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in ('find_or_enqueue_match', 'cancel_matchmaking_queue', 'finalize_match_elo', 'apply_match_move')
order by proname;

-- Only service_role should have EXECUTE on the new matchmaking RPCs.
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('find_or_enqueue_match', 'cancel_matchmaking_queue');

-- Queue table should have RLS enabled and no browser-role policies.
select relname, relrowsecurity
from pg_class
where oid = 'public.matchmaking_queue'::regclass;

-- Publication membership should contain each table once.
select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
  and tablename in ('matches', 'match_moves', 'announcements')
order by tablename;
```

Expected: all four RPCs exist; matchmaking RPC EXECUTE is granted to `service_role` (not `anon`/`authenticated`); queue RLS is enabled; publication query returns exactly three rows.

## Private Realtime access model
- Public match rows can be selected by `anon`/`authenticated` under the public-match policy.
- Private match and move rows are selectable only when the requesting Supabase JWT is authenticated and `auth.uid()` is a player ID in the match.
- Signed guest cookies and private spectator invite tokens are verified by server routes, not by Supabase RLS. Such clients must use the API sync fallback and must not be granted direct private-table access.
- The service-role key is used only by server routes and bypasses RLS; protect it as a secret.

## Deployment variables
No new Phase 2 environment variables are required. Keep Phase 1 variables, and configure `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` if distributed rate limiting is required across Vercel instances.
