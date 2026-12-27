-- =============================================================================
-- P-21 — Production PostgreSQL Schema (Supabase + Realtime)
-- Designed for 500–1,000+ concurrent players with Vercel Serverless API Routes
-- Run this entire script in the Supabase SQL Editor.
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. PROFILES (extends Supabase auth.users or guest accounts)
create table if not exists public.profiles (
  id text primary key,
  username text not null unique,
  username_lower text not null unique,
  avatar text not null default '⚔️',
  role text not null default 'player' check (role in ('player', 'admin')),
  rating integer not null default 1200,
  wins integer not null default 0,
  losses integer not null default 0,
  draws integer not null default 0,
  games_played integer not null default 0,
  is_suspended boolean not null default false,
  is_guest boolean not null default false,
  theme_id text not null default 'classic',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_rating on public.profiles (rating desc, wins desc);
create index if not exists idx_profiles_username_lower on public.profiles (username_lower);

-- 2. MATCHES (Authoritative state — only server service_role writes)
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  mode text not null default 'p21' check (mode = 'p21'),
  visibility text not null default 'private' check (visibility in ('public', 'private')),
  allow_spectators boolean not null default true,
  rows integer not null default 6 check (rows between 4 and 10),
  cols integer not null default 6 check (cols between 4 and 10),
  turn_timer_seconds integer not null default 60 check (turn_timer_seconds in (0, 30, 45, 60, 90, 120)),
  turn_deadline_at timestamptz,
  board jsonb not null,
  player_ids jsonb not null default '[]'::jsonb,
  player_names jsonb not null default '{}'::jsonb,
  scores jsonb not null default '{}'::jsonb,
  current_turn_player_id text,
  spectator_ids jsonb not null default '[]'::jsonb,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'completed')),
  winner_id text,
  is_draw boolean not null default false,
  end_reason text,
  end_offer_by text,
  used_words jsonb not null default '[]'::jsonb,
  processed_move_ids jsonb not null default '[]'::jsonb,
  consecutive_timeouts jsonb not null default '{}'::jsonb,
  elo_applied boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.matches add column if not exists elo_applied boolean not null default false;
alter table public.matches add column if not exists consecutive_timeouts jsonb not null default '{}'::jsonb;
alter table public.matches add column if not exists spectator_token_hash text;
alter table public.matches drop constraint if exists matches_mode_check;
update public.matches set mode = 'p21' where mode <> 'p21';
alter table public.matches add constraint matches_mode_check check (mode = 'p21');
alter table public.matches alter column mode set default 'p21';

create index if not exists idx_matches_room_code on public.matches (room_code);
create index if not exists idx_matches_public_active on public.matches (visibility, status, updated_at desc);
create index if not exists idx_matches_turn_deadline on public.matches (status, turn_deadline_at) where status = 'active' and turn_deadline_at is not null;

-- 3. MATCH MOVES (Ordered replay history)
create table if not exists public.match_moves (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches(id) on delete cascade,
  move_number integer not null,
  player_id text not null,
  word text not null,
  start_row integer not null,
  start_col integer not null,
  direction text not null check (direction in ('H', 'V', 'S')),
  points_earned integer not null default 0,
  base_points integer not null default 0,
  intersection_bonus integer not null default 0,
  length_bonus integer not null default 0,
  formation_bonus integer not null default 0,
  formed_words jsonb not null default '[]'::jsonb,
  newly_placed_cells jsonb not null default '[]'::jsonb,
  intersecting_cells jsonb not null default '[]'::jsonb,
  client_move_id text,
  created_at timestamptz not null default now(),
  unique (match_id, move_number)
);

create index if not exists idx_match_moves_match on public.match_moves (match_id, move_number asc);
create unique index if not exists idx_match_moves_idempotency on public.match_moves (match_id, client_move_id) where client_move_id is not null;

-- 4. DICTIONARY OVERRIDES (Admin-controlled blocklist / allowlist)
create table if not exists public.dictionary_overrides (
  word text primary key,
  action text not null check (action in ('block', 'allow')),
  reason text,
  updated_at timestamptz not null default now()
);

-- 5. MATCHMAKING QUEUE
create table if not exists public.matchmaking_queue (
  id bigint generated always as identity primary key,
  player_id text not null unique references public.profiles(id) on delete cascade,
  rating integer not null default 1200,
  mode text not null default 'p21' check (mode = 'p21'),
  board_preset text not null default '6x6',
  turn_timer_seconds integer not null default 60,
  enqueued_at timestamptz not null default now()
);

alter table public.matchmaking_queue drop constraint if exists matchmaking_queue_mode_check;
update public.matchmaking_queue set mode = 'p21' where mode <> 'p21';
alter table public.matchmaking_queue add constraint matchmaking_queue_mode_check check (mode = 'p21');
alter table public.matchmaking_queue alter column mode set default 'p21';

create index if not exists idx_queue_mode_rating on public.matchmaking_queue (mode, board_preset, rating, enqueued_at);
create index if not exists idx_queue_candidate_order on public.matchmaking_queue (mode, board_preset, turn_timer_seconds, enqueued_at);

-- 6. FRIENDSHIPS & NOTIFICATIONS
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id text not null references public.profiles(id) on delete cascade,
  addressee_id text not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  unique (requester_id, addressee_id)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(id) on delete cascade,
  kind text not null default 'info',
  title text not null,
  body text not null,
  meta jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user on public.notifications (user_id, is_read, created_at desc);

-- 7. ANNOUNCEMENTS, REPORTS & ADMIN LOGS
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  severity text not null default 'info' check (severity in ('info', 'event', 'maintenance')),
  active boolean not null default true,
  created_by text not null default 'admin',
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id text not null,
  target_id text,
  match_id uuid references public.matches(id) on delete set null,
  reason text not null,
  details text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

create table if not exists public.admin_logs (
  id bigint generated always as identity primary key,
  admin_id text not null,
  action text not null,
  target text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- =============================================================================
-- ATOMIC PL/pgSQL RPCs (Optimistic Locking + Race-Free Elo K=32 Updates)
-- =============================================================================

create or replace function public.apply_match_move(
  p_match_id uuid, p_expected_version integer, p_patch jsonb, p_move jsonb default null
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_updated integer;
begin
  if p_patch ? 'status' and p_patch->>'status' not in ('waiting','active','completed') then raise exception 'Invalid match status'; end if;
  if (p_patch - array['board','player_ids','player_names','spectator_ids','scores','current_turn_player_id','status','winner_id','is_draw','end_reason','end_offer_by','used_words','processed_move_ids','consecutive_timeouts','turn_deadline_at']) <> '{}'::jsonb then raise exception 'Patch contains unsupported fields'; end if;
  update public.matches set
    board = coalesce(p_patch->'board', board),
    player_ids = coalesce(p_patch->'player_ids', player_ids),
    player_names = coalesce(p_patch->'player_names', player_names),
    spectator_ids = coalesce(p_patch->'spectator_ids', spectator_ids),
    scores = coalesce(p_patch->'scores', scores),
    current_turn_player_id = case when p_patch ? 'current_turn_player_id' then p_patch->>'current_turn_player_id' else current_turn_player_id end,
    status = coalesce(p_patch->>'status', status),
    winner_id = case when p_patch ? 'winner_id' then p_patch->>'winner_id' else winner_id end,
    is_draw = coalesce((p_patch->>'is_draw')::boolean, is_draw),
    end_reason = case when p_patch ? 'end_reason' then p_patch->>'end_reason' else end_reason end,
    end_offer_by = case when p_patch ? 'end_offer_by' then p_patch->>'end_offer_by' else end_offer_by end,
    used_words = coalesce(p_patch->'used_words', used_words),
    processed_move_ids = coalesce(p_patch->'processed_move_ids', processed_move_ids),
    consecutive_timeouts = coalesce(p_patch->'consecutive_timeouts', consecutive_timeouts),
    turn_deadline_at = case when p_patch ? 'turn_deadline_at' then nullif(p_patch->>'turn_deadline_at','')::timestamptz else turn_deadline_at end,
    version = p_expected_version + 1, updated_at = now()
  where id = p_match_id and version = p_expected_version and status <> 'completed' and (p_move is null or status = 'active');
  get diagnostics v_updated = row_count; if v_updated = 0 then return false; end if;
  if p_move is not null then
    insert into public.match_moves(match_id,move_number,player_id,word,start_row,start_col,direction,points_earned,base_points,intersection_bonus,length_bonus,formation_bonus,formed_words,newly_placed_cells,intersecting_cells,client_move_id)
    values(p_match_id,(p_move->>'move_number')::integer,p_move->>'player_id',p_move->>'word',(p_move->>'start_row')::integer,(p_move->>'start_col')::integer,p_move->>'direction',coalesce((p_move->>'points_earned')::integer,0),coalesce((p_move->>'base_points')::integer,0),coalesce((p_move->>'intersection_bonus')::integer,0),coalesce((p_move->>'length_bonus')::integer,0),coalesce((p_move->>'formation_bonus')::integer,0),coalesce(p_move->'formed_words','[]'::jsonb),coalesce(p_move->'newly_placed_cells','[]'::jsonb),coalesce(p_move->'intersecting_cells','[]'::jsonb),nullif(p_move->>'client_move_id',''));
  end if; return true;
end; $$;
revoke execute on function public.apply_match_move(uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.apply_match_move(uuid,integer,jsonb,jsonb) to service_role;

create or replace function public.finalize_match_elo(
  p_match_id uuid, p_p1_id text, p_p2_id text, p_p1_delta integer, p_p2_delta integer, p_winner_id text, p_is_draw boolean
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_match public.matches%rowtype; v_p1 text; v_p2 text; v_marked integer;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if not found or v_match.status <> 'completed' or v_match.elo_applied then return false; end if;
  if jsonb_array_length(v_match.player_ids) <> 2 then raise exception 'Invalid player count'; end if;
  v_p1 := v_match.player_ids->>0; v_p2 := v_match.player_ids->>1;
  if v_p1 = v_p2 or v_p1 is null or v_p2 is null then raise exception 'Invalid players'; end if;
  if p_p1_id <> v_p1 or p_p2_id <> v_p2 then raise exception 'Player identity mismatch'; end if;
  if abs(p_p1_delta) > 32 or abs(p_p2_delta) > 32 or p_p1_delta <> -p_p2_delta then raise exception 'Invalid Elo deltas'; end if;
  if p_is_draw <> v_match.is_draw or coalesce(p_winner_id,'') <> coalesce(v_match.winner_id,'') then raise exception 'Outcome mismatch'; end if;
  -- Ensure both profile rows exist inside this transaction before applying Elo.
  insert into public.profiles(id, username, username_lower, is_guest)
  values (v_p1, 'Player_' || right(md5(v_p1), 12), 'player_' || right(md5(v_p1), 12), v_p1 like 'guest-%')
  on conflict (id) do nothing;
  insert into public.profiles(id, username, username_lower, is_guest)
  values (v_p2, 'Player_' || right(md5(v_p2), 12), 'player_' || right(md5(v_p2), 12), v_p2 like 'guest-%')
  on conflict (id) do nothing;

  update public.profiles set rating=greatest(100,rating+p_p1_delta), wins=wins+case when (not p_is_draw and p_winner_id=v_p1) then 1 else 0 end, losses=losses+case when (not p_is_draw and p_winner_id<>v_p1) then 1 else 0 end, draws=draws+case when p_is_draw then 1 else 0 end, games_played=games_played+1, updated_at=now() where id=v_p1;
  if not found then raise exception 'Could not update first profile'; end if;
  update public.profiles set rating=greatest(100,rating+p_p2_delta), wins=wins+case when (not p_is_draw and p_winner_id=v_p2) then 1 else 0 end, losses=losses+case when (not p_is_draw and p_winner_id<>v_p2) then 1 else 0 end, draws=draws+case when p_is_draw then 1 else 0 end, games_played=games_played+1, updated_at=now() where id=v_p2;
  if not found then raise exception 'Could not update second profile'; end if;
  update public.matches set elo_applied=true, updated_at=now() where id=p_match_id and elo_applied=false;
  get diagnostics v_marked=row_count;
  if v_marked <> 1 then raise exception 'Elo idempotency marker was not applied'; end if;
  return true;
end; $$;
revoke execute on function public.finalize_match_elo(uuid,text,text,integer,integer,text,boolean) from public, anon, authenticated;
grant execute on function public.finalize_match_elo(uuid,text,text,integer,integer,text,boolean) to service_role;

-- Transactional matchmaking: profile Elo is authoritative; queue rows are locked before consumption.
create or replace function public.find_or_enqueue_match(
  p_player_id text, p_player_name text, p_board_preset text, p_rows integer, p_cols integer,
  p_turn_timer_seconds integer, p_room_code text, p_board jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_rating integer;
  v_opponent_id text;
  v_opponent_name text;
  v_match_id uuid;
  v_existing_code text;
  v_deadline timestamptz;
  v_now timestamptz := now();
begin
  if p_player_id is null or length(p_player_id) < 1 then raise exception 'Invalid player identity'; end if;
  if p_board_preset not in ('4x5','5x6','6x6','8x8','10x10') then raise exception 'Invalid board preset'; end if;
  if p_rows < 4 or p_rows > 10 or p_cols < 4 or p_cols > 10 then raise exception 'Invalid board dimensions'; end if;
  if p_turn_timer_seconds not in (0,30,45,60,90,120) then raise exception 'Invalid turn timer'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_player_id, 0));
  select rating into v_rating from public.profiles where id = p_player_id for update;
  if not found then raise exception 'Caller profile must be ensured before matchmaking'; end if;

  -- Idempotent retries return the active match instead of placing the player in a second queue.
  select id, room_code into v_match_id, v_existing_code
  from public.matches
  where status = 'active' and player_ids @> jsonb_build_array(p_player_id)
  order by updated_at desc limit 1;
  if v_match_id is not null then
    return jsonb_build_object('matched', true, 'match_id', v_match_id, 'room_code', v_existing_code, 'already_matched', true);
  end if;

  -- Lock this caller's own queue row first. Concurrent callers cannot consume each other simultaneously.
  perform 1 from public.matchmaking_queue where player_id = p_player_id for update;

  select q.player_id, p.username
    into v_opponent_id, v_opponent_name
  from public.matchmaking_queue q
  join public.profiles p on p.id = q.player_id
  where q.player_id <> p_player_id
    and q.mode = 'p21'
    and q.board_preset = p_board_preset
    and q.turn_timer_seconds = p_turn_timer_seconds
    and abs(p.rating - v_rating) <= 250
  order by abs(p.rating - v_rating), q.enqueued_at
  limit 1
  for update of q skip locked;

  if v_opponent_id is not null then
    delete from public.matchmaking_queue where player_id = v_opponent_id;
    v_match_id := gen_random_uuid();
    if p_turn_timer_seconds > 0 then v_deadline := v_now + make_interval(secs => p_turn_timer_seconds); end if;
    insert into public.matches(
      id, room_code, mode, visibility, allow_spectators, rows, cols, turn_timer_seconds,
      turn_deadline_at, board, player_ids, player_names, scores, current_turn_player_id,
      spectator_ids, status, version, created_at, updated_at
    ) values (
      v_match_id, p_room_code, 'p21', 'public', false, p_rows, p_cols, p_turn_timer_seconds,
      v_deadline, p_board, jsonb_build_array(v_opponent_id, p_player_id),
      jsonb_build_object(v_opponent_id, v_opponent_name, p_player_id, left(coalesce(nullif(p_player_name,''),'Player'),24)),
      jsonb_build_object(v_opponent_id,0,p_player_id,0), v_opponent_id,
      '[]'::jsonb, 'active', 1, v_now, v_now
    );
    return jsonb_build_object('matched', true, 'match_id', v_match_id, 'room_code', p_room_code, 'opponent_id', v_opponent_id);
  end if;

  insert into public.matchmaking_queue(player_id, rating, mode, board_preset, turn_timer_seconds, enqueued_at)
  values (p_player_id, v_rating, 'p21', p_board_preset, p_turn_timer_seconds, v_now)
  on conflict (player_id) do update set
    rating = excluded.rating, mode = excluded.mode, board_preset = excluded.board_preset,
    turn_timer_seconds = excluded.turn_timer_seconds;
  return jsonb_build_object('matched', false, 'rating', v_rating);
end; $$;

create or replace function public.cancel_matchmaking_queue(p_player_id text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_deleted integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_player_id, 0));
  delete from public.matchmaking_queue where player_id = p_player_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end; $$;

revoke execute on function public.find_or_enqueue_match(text,text,text,integer,integer,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.find_or_enqueue_match(text,text,text,integer,integer,integer,text,jsonb) to service_role;
revoke execute on function public.cancel_matchmaking_queue(text) from public, anon, authenticated;
grant execute on function public.cancel_matchmaking_queue(text) to service_role;

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) — Server-Authoritative Writes Only
-- =============================================================================
alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.match_moves enable row level security;
alter table public.dictionary_overrides enable row level security;
alter table public.matchmaking_queue enable row level security;
alter table public.friendships enable row level security;
alter table public.notifications enable row level security;
alter table public.announcements enable row level security;
alter table public.reports enable row level security;
alter table public.admin_logs enable row level security;

drop policy if exists "profiles_public_read" on public.profiles;
create policy "profiles_public_read" on public.profiles for select using (true);

drop policy if exists "matches_read_policy" on public.matches;
create policy "matches_read_policy" on public.matches for select to anon, authenticated
  using (visibility = 'public' or (auth.uid() is not null and auth.uid()::text = any(select jsonb_array_elements_text(player_ids))));

drop policy if exists "match_moves_read_policy" on public.match_moves;
create policy "match_moves_read_policy" on public.match_moves for select to anon, authenticated
  using (exists (
    select 1 from public.matches m
    where m.id = match_moves.match_id
      and (m.visibility = 'public' or (auth.uid() is not null and auth.uid()::text = any(select jsonb_array_elements_text(m.player_ids))))
  ));

drop policy if exists "dictionary_overrides_public_read" on public.dictionary_overrides;
create policy "dictionary_overrides_public_read" on public.dictionary_overrides for select using (true);

drop policy if exists "announcements_public_read" on public.announcements;
create policy "announcements_public_read" on public.announcements for select using (active = true);

drop policy if exists "notifications_owner_read" on public.notifications;
create policy "notifications_owner_read" on public.notifications for select using (user_id = auth.uid()::text);

drop policy if exists "notifications_owner_update" on public.notifications;
create policy "notifications_owner_update" on public.notifications for update
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

-- Queue contents and mutation are server-only. Never expose queue rows to browser roles.
revoke all on public.matchmaking_queue from anon, authenticated;
revoke all on public.matches from anon, authenticated;
grant select on public.matches to anon, authenticated;
revoke all on public.match_moves from anon, authenticated;
grant select on public.match_moves to anon, authenticated;

comment on policy "matches_read_policy" on public.matches is
  'Public matches are readable; private rows are readable only by authenticated Supabase users whose auth.uid() is a participant. Guest/private access uses the server API, not direct Postgres Changes.';
comment on policy "match_moves_read_policy" on public.match_moves is
  'Move history follows the parent match visibility and participant policy. Private guest clients use server API fallback rather than direct Realtime row access.';

-- =============================================================================
-- SUPABASE REALTIME PUBLICATION (Live updates for 500–1,000+ viewers)
-- =============================================================================
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='matches') then
    alter publication supabase_realtime add table public.matches;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='match_moves') then
    alter publication supabase_realtime add table public.match_moves;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='announcements') then
    alter publication supabase_realtime add table public.announcements;
  end if;
end $$;

insert into public.announcements (id, title, message, severity)
values (
  '00000000-0000-0000-0000-000000000021',
  'Welcome to P-21 Web Edition',
  'Play single-letter P-21 strategy offline with AI, Pass-and-Play, or live online rooms.',
  'event'
)
on conflict (id) do nothing;
