import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import type { DictionaryOverrides } from "./dictionary";
import { BOT_PLAYER_ID, calculateEloDelta, expireMatchTurn } from "./engine";
import type { Announcement, EngineMove, MatchState, PlayerProfile } from "./types";

export class StoreError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = "StoreError"; }
}

let adminClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (adminClient) return adminClient;
  adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  return adminClient;
}

// =============================================================================
// In-Memory Demo Fallback (allows instant preview on Vercel before DB keys)
// =============================================================================
const g = globalThis as unknown as {
  __p21DemoMatches?: Map<string, MatchState>;
  __p21DemoProfiles?: Map<string, PlayerProfile>;
  __p21DemoAnnouncements?: Announcement[];
};

const memMatches = (g.__p21DemoMatches ??= new Map());
const memProfiles = (g.__p21DemoProfiles ??= new Map());
const memAnnouncements = (g.__p21DemoAnnouncements ??= [
  {
    id: "ann-welcome",
    title: "P-21 Online & Offline Live",
    message: "Play P-21 offline with AI or Pass-and-Play, or create a live room with friends.",
    severity: "event",
    createdAt: new Date().toISOString(),
  },
]);

let cachedOverrides: { data: DictionaryOverrides; expiresAt: number } | null = null;

export async function getDictionaryOverrides(): Promise<DictionaryOverrides> {
  const now = Date.now();
  if (cachedOverrides && now < cachedOverrides.expiresAt) {
    return cachedOverrides.data;
  }
  const result: DictionaryOverrides = { blocked: new Set(), allowed: new Set() };
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb.from("dictionary_overrides").select("word,action");
    if (error) throw new StoreError("DICTIONARY_READ_FAILED", error.message);
    for (const row of data ?? []) {
      const w = String(row.word ?? "").trim().toUpperCase();
      if (!w) continue;
      if (row.action === "block") result.blocked.add(w);
      if (row.action === "allow") result.allowed.add(w);
    }
  }
  cachedOverrides = { data: result, expiresAt: now + 60_000 };
  return result;
}

function mapDbMatch(row: Record<string, unknown>, moves: EngineMove[] = []): MatchState {
  return {
    id: String(row.id),
    roomCode: String(row.room_code),
    mode: "p21",
    visibility: (row.visibility as "public" | "private") ?? "private",
    allowSpectators: Boolean(row.allow_spectators),
    spectatorTokenHash: row.spectator_token_hash ? String(row.spectator_token_hash) : null,
    rows: Number(row.rows),
    cols: Number(row.cols),
    turnTimerSeconds: Number(row.turn_timer_seconds ?? 60),
    turnDeadlineAt: row.turn_deadline_at ? String(row.turn_deadline_at) : null,
    board: row.board as string[][],
    playerIds: (row.player_ids as string[]) ?? [],
    playerNames: (row.player_names as Record<string, string>) ?? {},
    scores: (row.scores as Record<string, number>) ?? {},
    currentTurnPlayerId: row.current_turn_player_id ? String(row.current_turn_player_id) : null,
    spectatorIds: (row.spectator_ids as string[]) ?? [],
    status: (row.status as "waiting" | "active" | "completed") ?? "waiting",
    winnerId: row.winner_id ? String(row.winner_id) : null,
    isDraw: Boolean(row.is_draw),
    endReason: row.end_reason ? String(row.end_reason) : null,
    endOfferBy: row.end_offer_by ? String(row.end_offer_by) : null,
    usedWords: (row.used_words as string[]) ?? [],
    moves,
    processedMoveIds: (row.processed_move_ids as string[]) ?? [],
    consecutiveTimeouts: (row.consecutive_timeouts as Record<string, number>) ?? {},
    eloApplied: Boolean(row.elo_applied),
    version: Number(row.version ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listPublicMatches(): Promise<MatchState[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from("matches")
      .select("*")
      .eq("visibility", "public")
      .order("updated_at", { ascending: false })
      .limit(30);
    if (error) throw new StoreError("PUBLIC_MATCHES_READ_FAILED", error.message);
    return (data ?? []).map((r) => mapDbMatch(r as Record<string, unknown>));
  }
  return Array.from(memMatches.values())
    .filter((m) => m.visibility === "public")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 30);
}

export async function getMatchByIdOrCode(idOrCode: string): Promise<MatchState | null> {
  const sb = getSupabaseAdmin();
  if (sb) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrCode);
    const q = sb.from("matches").select("*");
    const { data, error } = await (isUuid ? q.eq("id", idOrCode) : q.eq("room_code", idOrCode.toUpperCase())).maybeSingle();
    if (error) throw new StoreError("MATCH_READ_FAILED", error.message);
    if (!data) return null;
    const { data: moveRows, error: movesError } = await sb
      .from("match_moves")
      .select("*")
      .eq("match_id", (data as { id: string }).id)
      .order("move_number", { ascending: true });
    if (movesError) throw new StoreError("MATCH_MOVES_READ_FAILED", movesError.message);
    const moves: EngineMove[] = (moveRows ?? []).map((m: Record<string, unknown>) => ({
      moveNumber: Number(m.move_number),
      playerId: String(m.player_id),
      word: String(m.word),
      startRow: Number(m.start_row),
      startCol: Number(m.start_col),
      direction: m.direction as "H" | "V" | "S",
      pointsEarned: Number(m.points_earned),
      basePoints: Number(m.base_points),
      intersectionBonus: Number(m.intersection_bonus),
      lengthBonus: Number(m.length_bonus),
      formationBonus: Number(m.formation_bonus),
      formedWords: (m.formed_words as string[]) ?? [],
      newlyPlacedCells: (m.newly_placed_cells as EngineMove["newlyPlacedCells"]) ?? [],
      intersectingCells: (m.intersecting_cells as EngineMove["intersectingCells"]) ?? [],
      clientMoveId: m.client_move_id ? String(m.client_move_id) : undefined,
      createdAt: String(m.created_at),
    }));
    return mapDbMatch(data as Record<string, unknown>, moves);
  }
  const direct = memMatches.get(idOrCode);
  if (direct) return direct;
  const upper = idOrCode.toUpperCase();
  return Array.from(memMatches.values()).find((m) => m.roomCode === upper) ?? null;
}

export async function saveMatch(match: MatchState, newMove?: EngineMove): Promise<MatchState> {
  const sb = getSupabaseAdmin();
  if (!sb && process.env.NODE_ENV === "production") throw new StoreError("DATABASE_REQUIRED", "Supabase persistence is required in production.");
  if (sb) {
    const { error: matchError } = await sb.from("matches").upsert({
      id: match.id,
      room_code: match.roomCode,
      mode: match.mode,
      visibility: match.visibility,
      allow_spectators: match.allowSpectators,
      spectator_token_hash: match.spectatorTokenHash ?? null,
      rows: match.rows,
      cols: match.cols,
      turn_timer_seconds: match.turnTimerSeconds,
      turn_deadline_at: match.turnDeadlineAt,
      board: match.board,
      player_ids: match.playerIds,
      player_names: match.playerNames,
      spectator_ids: match.spectatorIds,
      scores: match.scores,
      current_turn_player_id: match.currentTurnPlayerId,
      status: match.status,
      winner_id: match.winnerId,
      is_draw: match.isDraw,
      end_reason: match.endReason,
      end_offer_by: match.endOfferBy,
      used_words: match.usedWords,
      processed_move_ids: match.processedMoveIds,
      consecutive_timeouts: match.consecutiveTimeouts,
      elo_applied: match.eloApplied,
      version: match.version,
      updated_at: match.updatedAt,
    });
    if (matchError) throw new StoreError("MATCH_SAVE_FAILED", matchError.message);
    if (newMove) {
      const { error: moveError } = await sb.from("match_moves").insert({
        match_id: match.id,
        move_number: newMove.moveNumber,
        player_id: newMove.playerId,
        word: newMove.word,
        start_row: newMove.startRow,
        start_col: newMove.startCol,
        direction: newMove.direction,
        points_earned: newMove.pointsEarned,
        base_points: newMove.basePoints,
        intersection_bonus: newMove.intersectionBonus,
        length_bonus: newMove.lengthBonus,
        formation_bonus: newMove.formationBonus,
        formed_words: newMove.formedWords,
        newly_placed_cells: newMove.newlyPlacedCells,
        intersecting_cells: newMove.intersectingCells,
        client_move_id: newMove.clientMoveId ?? null,
      });
      if (moveError) throw new StoreError("MATCH_MOVE_SAVE_FAILED", moveError.message);
    }
    return match;
  }
  memMatches.set(match.id, match);
  return match;
}

/**
 * Saves match state atomically with optimistic locking (`version === expectedVersion`).
 * Uses PostgreSQL RPC `apply_match_move` on Supabase; production fails closed if the RPC is unavailable.
 */
export async function saveMatchAtomic(
  match: MatchState,
  expectedVersion: number,
  newMove?: EngineMove
): Promise<{ saved: boolean; conflict?: boolean }> {
  const sb = getSupabaseAdmin();
  if (sb) {
    const patch = {
      board: match.board,
      player_ids: match.playerIds,
      player_names: match.playerNames,
      scores: match.scores,
      current_turn_player_id: match.currentTurnPlayerId,
      spectator_ids: match.spectatorIds,
      status: match.status,
      winner_id: match.winnerId,
      is_draw: match.isDraw,
      end_reason: match.endReason,
      end_offer_by: match.endOfferBy,
      used_words: match.usedWords,
      processed_move_ids: match.processedMoveIds,
      consecutive_timeouts: match.consecutiveTimeouts,
      turn_deadline_at: match.turnDeadlineAt ?? "",
    };
    const movePayload = newMove
      ? {
          move_number: newMove.moveNumber,
          player_id: newMove.playerId,
          word: newMove.word,
          start_row: newMove.startRow,
          start_col: newMove.startCol,
          direction: newMove.direction,
          points_earned: newMove.pointsEarned,
          base_points: newMove.basePoints,
          intersection_bonus: newMove.intersectionBonus,
          length_bonus: newMove.lengthBonus,
          formation_bonus: newMove.formationBonus,
          formed_words: newMove.formedWords,
          newly_placed_cells: newMove.newlyPlacedCells,
          intersecting_cells: newMove.intersectingCells,
          client_move_id: newMove.clientMoveId ?? "",
        }
      : null;

    const { data, error } = await sb.rpc("apply_match_move", {
      p_match_id: match.id,
      p_expected_version: expectedVersion,
      p_patch: patch,
      p_move: movePayload,
    });

    if (!error) {
      return data ? { saved: true } : { saved: false, conflict: true };
    }

    if (error) throw new StoreError("ATOMIC_MOVE_FAILED", error.message);
    return data ? { saved: true } : { saved: false, conflict: true };
  }

  if (process.env.NODE_ENV === "production") throw new StoreError("DATABASE_REQUIRED", "Atomic persistence requires configured Supabase RPCs.");
  const current = memMatches.get(match.id);
  if (current && current.version !== expectedVersion) {
    return { saved: false, conflict: true };
  }
  memMatches.set(match.id, match);
  return { saved: true };
}

/**
 * Applies Elo K=32 deltas atomically once per completed human-vs-human match.
 */
export async function applyEloForCompletedMatch(match: MatchState): Promise<boolean> {
  if (match.status !== "completed" || match.eloApplied) return false;
  if (match.playerIds.length !== 2) return false;
  if (match.playerIds.includes(BOT_PLAYER_ID)) return false;

  const [p1, p2] = match.playerIds;
  const s1 = match.isDraw ? 0.5 : match.winnerId === p1 ? 1 : 0;

  const sb = getSupabaseAdmin();
  if (sb) {
    const { data: profs, error: profileError } = await sb
      .from("profiles")
      .select("id,rating")
      .in("id", [p1, p2]);
    if (profileError) throw new StoreError("ELO_PROFILE_READ_FAILED", profileError.message);
    const rMap = new Map<string, number>();
    for (const p of profs ?? []) rMap.set(String(p.id), Number(p.rating ?? 1200));
    const r1 = rMap.get(p1) ?? 1200;
    const r2 = rMap.get(p2) ?? 1200;
    const d1 = calculateEloDelta(r1, r2, s1, 32);
    const d2 = -d1;

    const { data, error } = await sb.rpc("finalize_match_elo", {
      p_match_id: match.id,
      p_p1_id: p1,
      p_p2_id: p2,
      p_p1_delta: d1,
      p_p2_delta: d2,
      p_winner_id: match.winnerId ?? "",
      p_is_draw: match.isDraw,
    });
    if (error) throw new StoreError("ELO_FINALIZATION_FAILED", error.message);
    return Boolean(data);
  }

  if (process.env.NODE_ENV === "production") throw new StoreError("DATABASE_REQUIRED", "Elo finalization requires configured Supabase RPCs.");
  const prof1 = memProfiles.get(p1);
  const prof2 = memProfiles.get(p2);
  const r1 = prof1?.rating ?? 1200;
  const r2 = prof2?.rating ?? 1200;
  if (prof1) {
    prof1.rating = Math.max(100, r1 + calculateEloDelta(r1, r2, s1, 32));
    prof1.gamesPlayed += 1;
    if (match.isDraw) prof1.draws += 1;
    else if (match.winnerId === p1) prof1.wins += 1;
    else prof1.losses += 1;
  }
  if (prof2) {
    prof2.rating = Math.max(100, r2 - calculateEloDelta(r1, r2, s1, 32));
    prof2.gamesPlayed += 1;
    if (match.isDraw) prof2.draws += 1;
    else if (match.winnerId === p2) prof2.wins += 1;
    else prof2.losses += 1;
  }
  match.eloApplied = true;
  memMatches.set(match.id, match);
  return true;
}

/**
 * Sweeps overdue active timed matches (used by Vercel Cron /api/cron/expire-turns).
 */
export async function expireOverdueMatches(): Promise<number> {
  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from("matches")
      .select("*")
      .eq("status", "active")
      .not("turn_deadline_at", "is", null)
      .lt("turn_deadline_at", nowIso)
      .limit(100);
    if (error) throw new StoreError("TIMEOUT_SWEEP_READ_FAILED", error.message);

    for (const row of data ?? []) {
      const m = mapDbMatch(row as Record<string, unknown>);
      const { match: next, expired } = expireMatchTurn(m);
      if (expired) {
        const res = await saveMatchAtomic(next, m.version);
        if (res.saved) {
          updatedCount++;
          if (next.status === "completed") {
            await applyEloForCompletedMatch(next);
          }
        }
      }
    }
    return updatedCount;
  }

  for (const m of memMatches.values()) {
    const { match: next, expired } = expireMatchTurn(m);
    if (expired) {
      memMatches.set(m.id, next);
      updatedCount++;
      if (next.status === "completed") {
        await applyEloForCompletedMatch(next);
      }
    }
  }
  return updatedCount;
}

export function createMatchId(): string {
  return crypto.randomUUID();
}

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => chars[crypto.randomInt(chars.length)]).join("");
}

export async function ensureProfileForCaller(id: string, username: string, isGuest: boolean): Promise<PlayerProfile> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new StoreError("DATABASE_REQUIRED", "Profiles and matchmaking require configured Supabase.");
  const { data: existing, error: readError } = await sb.from("profiles").select("id,username,avatar,role,rating,wins,losses,draws,games_played,is_guest,theme_id").eq("id", id).maybeSingle();
  if (readError) throw new StoreError("PROFILE_READ_FAILED", readError.message);
  if (existing) return mapDbProfile(existing as Record<string, unknown>);
  const base = (username || (isGuest ? "Guest" : "Player")).trim().replace(/[^a-zA-Z0-9 _-]/g, "").slice(0, 15) || "Player";
  const uniqueName = `${base}_${id.slice(-7)}`.slice(0, 24);
  const { error: insertError } = await sb.from("profiles").insert({
    id, username: uniqueName, username_lower: uniqueName.toLowerCase(), is_guest: isGuest,
    rating: 1200, wins: 0, losses: 0, draws: 0, games_played: 0,
  });
  if (insertError && insertError.code !== "23505") throw new StoreError("PROFILE_CREATE_FAILED", insertError.message);
  const { data: profile, error } = await sb.from("profiles").select("id,username,avatar,role,rating,wins,losses,draws,games_played,is_guest,theme_id").eq("id", id).single();
  if (error || !profile) throw new StoreError("PROFILE_READ_FAILED", error?.message ?? "Profile could not be loaded.");
  return mapDbProfile(profile as Record<string, unknown>);
}

function mapDbProfile(p: Record<string, unknown>): PlayerProfile {
  return {
    id: String(p.id), username: String(p.username), avatar: String(p.avatar ?? "⚔️"),
    role: (p.role as "player" | "admin") ?? "player", rating: Number(p.rating ?? 1200),
    wins: Number(p.wins ?? 0), losses: Number(p.losses ?? 0), draws: Number(p.draws ?? 0),
    gamesPlayed: Number(p.games_played ?? 0), isGuest: Boolean(p.is_guest), themeId: String(p.theme_id ?? "classic"),
  };
}

export async function getProfileForCaller(id: string, username: string, isGuest: boolean): Promise<PlayerProfile> {
  return ensureProfileForCaller(id, username, isGuest);
}

export async function findOrEnqueueMatch(input: { playerId: string; playerName: string; boardPreset: string; rows: number; cols: number; turnTimerSeconds: number; roomCode: string; board: string[][] }): Promise<{ matched: boolean; match: MatchState | null }> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new StoreError("DATABASE_REQUIRED", "Database-backed matchmaking requires configured Supabase.");
  const { data, error } = await sb.rpc("find_or_enqueue_match", {
    p_player_id: input.playerId, p_player_name: input.playerName, p_board_preset: input.boardPreset,
    p_rows: input.rows, p_cols: input.cols, p_turn_timer_seconds: input.turnTimerSeconds,
    p_room_code: input.roomCode, p_board: input.board,
  });
  if (error) throw new StoreError("MATCHMAKING_FAILED", error.message);
  const result = data as { matched?: boolean; match_id?: string } | null;
  if (!result?.matched || !result.match_id) return { matched: false, match: null };
  const match = await getMatchByIdOrCode(result.match_id);
  if (!match) throw new StoreError("MATCHMAKING_MATCH_MISSING", "Matchmaking created a match that could not be loaded.");
  return { matched: true, match };
}

export async function cancelMatchmaking(playerId: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  if (!sb) throw new StoreError("DATABASE_REQUIRED", "Database-backed matchmaking requires configured Supabase.");
  const { data, error } = await sb.rpc("cancel_matchmaking_queue", { p_player_id: playerId });
  if (error) throw new StoreError("MATCHMAKING_CANCEL_FAILED", error.message);
  return Boolean(data);
}

export async function getLeaderboard(): Promise<PlayerProfile[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from("profiles")
      .select("id,username,avatar,role,rating,wins,losses,draws,games_played,is_guest,theme_id")
      .order("rating", { ascending: false })
      .order("wins", { ascending: false })
      .limit(50);
    if (error) throw new StoreError("LEADERBOARD_READ_FAILED", error.message);
    return (data ?? []).map((p: Record<string, unknown>) => ({
      id: String(p.id),
      username: String(p.username),
      avatar: String(p.avatar ?? "⚔️"),
      role: (p.role as "player" | "admin") ?? "player",
      rating: Number(p.rating ?? 1200),
      wins: Number(p.wins ?? 0),
      losses: Number(p.losses ?? 0),
      draws: Number(p.draws ?? 0),
      gamesPlayed: Number(p.games_played ?? 0),
      isGuest: Boolean(p.is_guest),
      themeId: String(p.theme_id ?? "classic"),
    }));
  }
  return Array.from(memProfiles.values()).sort((a, b) => b.rating - a.rating);
}

export async function upsertProfile(
  profile: Partial<PlayerProfile> & { id: string; username: string }
): Promise<PlayerProfile> {
  const clean: PlayerProfile = {
    id: profile.id,
    username: profile.username.trim().slice(0, 24),
    avatar: profile.avatar ?? "⚔️",
    role: profile.role ?? "player",
    rating: profile.rating ?? 1200,
    wins: profile.wins ?? 0,
    losses: profile.losses ?? 0,
    draws: profile.draws ?? 0,
    gamesPlayed: profile.gamesPlayed ?? 0,
    isGuest: profile.isGuest ?? true,
    themeId: profile.themeId ?? "classic",
  };
  const sb = getSupabaseAdmin();
  if (sb) {
    const { error } = await sb.from("profiles").upsert({
      id: clean.id,
      username: clean.username,
      username_lower: clean.username.toLowerCase(),
      avatar: clean.avatar,
      rating: clean.rating,
      wins: clean.wins,
      losses: clean.losses,
      draws: clean.draws,
      games_played: clean.gamesPlayed,
      is_guest: clean.isGuest,
      theme_id: clean.themeId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new StoreError("PROFILE_SAVE_FAILED", error.message);
    return clean;
  }
  memProfiles.set(clean.id, clean);
  return clean;
}

export async function listAnnouncements(): Promise<Announcement[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from("announcements")
      .select("id,title,message,severity,created_at")
      .eq("active", true)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new StoreError("ANNOUNCEMENTS_READ_FAILED", error.message);
    return (data ?? []).map((a: Record<string, unknown>) => ({
      id: String(a.id),
      title: String(a.title),
      message: String(a.message),
      severity: (a.severity as Announcement["severity"]) ?? "info",
      createdAt: String(a.created_at),
    }));
  }
  return memAnnouncements;
}

export async function addAnnouncement(
  a: Omit<Announcement, "id" | "createdAt">
): Promise<Announcement> {
  const item: Announcement = {
    ...a,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  const sb = getSupabaseAdmin();
  if (sb) {
    const { error } = await sb.from("announcements").insert({
      id: item.id,
      title: item.title,
      message: item.message,
      severity: item.severity,
      active: true,
    });
    if (error) throw new StoreError("ANNOUNCEMENT_SAVE_FAILED", error.message);
    return item;
  }
  memAnnouncements.unshift(item);
  return item;
}

