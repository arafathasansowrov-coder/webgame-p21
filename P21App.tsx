"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Bot,
  BookOpen,
  Crown,
  Eye,
  Flag,
  Globe,
  Handshake,
  History,
  Info,
  LogIn,
  LogOut,
  Menu,
  Palette,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  Swords,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import {
  BOARD_PRESETS,
  BOT_DIFFICULTIES,
  type Announcement,
  type BoardPresetKey,
  type BotDifficulty,
  type MatchState,
  type PlayerProfile,
  type TileStyleKey,
} from "@/lib/types";
import { getTheme, P21_THEMES, TILE_STYLES } from "@/lib/themes";
import {
  BOT_PLAYER_ID,
  createEmptyBoard,
  evaluateSingleLetterMove,
  findBotSingleLetterMove,
  getBoardDims,
  offerOrAcceptEnd,
  resignMatch,
} from "@/lib/engine";
import { getSupabaseBrowser, isBrowserSupabaseConfigured } from "@/lib/supabase-browser";
import { clearOfflineMatch, readOfflineMatch, writeOfflineMatch } from "@/lib/offline-persistence";

type Tab = "play" | "lobby" | "leaderboard" | "themes" | "rules" | "about" | "admin";
type PlayMode = "offline" | "online";

export default function P21App() {
  const [tab, setTab] = useState<Tab>("play");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [playMode, setPlayMode] = useState<PlayMode>("offline");
  const [themeId, setThemeId] = useState("soft_linen");
  const [tileStyle, setTileStyle] = useState<TileStyleKey>("rounded");
  const [playerId, setPlayerId] = useState("guest-local");
  const [playerName, setPlayerName] = useState("Player 1");
  const [localDict, setLocalDict] = useState<Set<string> | null>(null);

  // Match setup
  const [boardPreset, setBoardPreset] = useState<BoardPresetKey>("6x6");
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>("normal");
  const [turnTimer, setTurnTimer] = useState<number>(60);
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [joinCode, setJoinCode] = useState("");

  // Active game
  const [match, setMatch] = useState<MatchState | null>(null);
  const [isOfflineMatch, setIsOfflineMatch] = useState(false);
  const [selectedRow, setSelectedRow] = useState(0);
  const [selectedCol, setSelectedCol] = useState(0);
  const [letterInput, setLetterInput] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);

  // Lobby / Leaderboard / Announcements
  const [publicMatches, setPublicMatches] = useState<MatchState[]>([]);
  const [leaderboard, setLeaderboard] = useState<PlayerProfile[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annTitle, setAnnTitle] = useState("");
  const [annMessage, setAnnMessage] = useState("");
  const [adminSecret, setAdminSecret] = useState("");

  // Auth & Realtime
  const [session, setSession] = useState<Session | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [realtimeLive, setRealtimeLive] = useState(false);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [matchmaking, setMatchmaking] = useState(false);

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (session?.access_token) {
        headers.set("Authorization", `Bearer ${session.access_token}`);
      }
      return fetch(input, { ...init, headers });
    },
    [session?.access_token]
  );

  const theme = useMemo(() => getTheme(themeId), [themeId]);
  const tileRadius = TILE_STYLES.find((t) => t.key === tileStyle)?.radiusClass ?? "rounded-lg";

  function clearOfflineSnapshot() {
    try { clearOfflineMatch(window.localStorage); } catch { /* storage may be disabled */ }
  }

  useEffect(() => {
    const savedTheme = localStorage.getItem("p21_theme");
    const savedTile = localStorage.getItem("p21_tile") as TileStyleKey | null;
    const savedId = localStorage.getItem("p21_player_id") || "";
    const savedName = localStorage.getItem("p21_player_name") || "Player 1";
    if (savedId) setPlayerId(savedId);
    fetch("/api/auth/guest", { method: "POST" }).then((response) => response.ok ? response.json() : Promise.reject(new Error("Guest session unavailable"))).then((data) => { localStorage.setItem("p21_player_id", data.playerId); setPlayerId(data.playerId); }).catch(() => setStatusMsg({ kind: "err", text: "Guest session could not be created. Please refresh or sign in." }));
    setPlayerName(savedName);
    if (savedTheme) setThemeId(savedTheme);
    if (savedTile) setTileStyle(savedTile);
    try {
      const snapshot = readOfflineMatch(window.localStorage);
      if (snapshot) {
        setMatch(snapshot.match);
        setIsOfflineMatch(true);
        setBoardPreset(snapshot.preset);
        setBotDifficulty(snapshot.botDifficulty);
        setPlayMode("offline");
        setTab("play");
        setStatusMsg({ kind: "info", text: "Your offline match was restored on this device." });
      }
    } catch {
      // Private browsing or storage restrictions must not block the game.
    }

    refreshMeta();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const sb = getSupabaseBrowser();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session?.user) {
        setPlayerId(data.session.user.id);
        const displayName =
          (data.session.user.user_metadata?.full_name as string | undefined) ||
          data.session.user.email?.split("@")[0];
        if (displayName) setPlayerName(displayName.slice(0, 24));
      }
    });
    const { data: sub } = sb.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        setPlayerId(nextSession.user.id);
        const displayName =
          (nextSession.user.user_metadata?.full_name as string | undefined) ||
          nextSession.user.email?.split("@")[0];
        if (displayName) setPlayerName(displayName.slice(0, 24));
      } else {
        fetch("/api/auth/guest", { method: "POST" }).then((response) => response.ok ? response.json() : Promise.reject(new Error("Guest session unavailable"))).then((data) => { localStorage.setItem("p21_player_id", data.playerId); setPlayerId(data.playerId); });
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!isOfflineMatch || !match) return;
    if (match.status !== "active") {
      clearOfflineSnapshot();
      return;
    }
    try { writeOfflineMatch(window.localStorage, match, boardPreset, botDifficulty); } catch {
      // Storage failures never interrupt an offline match.
    }
  }, [match, isOfflineMatch, boardPreset, botDifficulty]);

  useEffect(() => {
    if (!session?.user?.id) { setProfile(null); return; }
    let cancelled = false;
    authFetch(`/api/profile?playerId=${encodeURIComponent(session.user.id)}`)
      .then(async (res) => { if (!res.ok) throw new Error("Profile unavailable"); return res.json(); })
      .then((data) => { if (!cancelled && data.profile) setProfile(data.profile as PlayerProfile); })
      .catch(() => { if (!cancelled) setProfile(null); });
    return () => { cancelled = true; };
  }, [session?.user?.id, authFetch, match?.status]);

  useEffect(() => {
    if (!matchmaking) return;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await authFetch("/api/matchmake", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ playerId, playerName: playerName || "Player", mode: "p21", boardPreset, turnTimerSeconds: turnTimer }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!stopped && data.matched && data.match) {
          clearOfflineSnapshot();
          setMatch(data.match); setIsOfflineMatch(false); setMatchmaking(false); setReplayIndex(null);
          setStatusMsg({ kind: "ok", text: "An opponent was found. Match ready." });
        }
      } catch { /* keep the queue active; next interval retries */ }
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(async () => { await poll(); schedule(); }, 10000);
    };
    schedule();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [matchmaking, playerId, playerName, boardPreset, turnTimer, authFetch]);

  async function ensureLocalDictionary(): Promise<Set<string>> {
    if (localDict) return localDict;
    try {
      const res = await fetch("/p21_words.txt");
      const text = await res.text();
      const s = new Set<string>(["A", "I"]);
      for (const line of text.split(/\r?\n/)) {
        const w = line.trim().toUpperCase();
        if (w.length >= 2) s.add(w);
      }
      setLocalDict(s);
      return s;
    } catch {
      const fallback = new Set(["CAT", "DOG", "WORD", "GAME", "PLAY", "STAR", "TIME", "AT", "IN", "ON", "A", "I"]);
      setLocalDict(fallback);
      return fallback;
    }
  }

  async function refreshMeta() {
    try {
      const [mRes, lRes, aRes] = await Promise.all([
        fetch("/api/matches").then((r) => r.json()),
        fetch("/api/leaderboard").then((r) => r.json()),
        fetch("/api/announcements").then((r) => r.json()),
      ]);
      if (mRes?.matches) setPublicMatches(mRes.matches);
      if (lRes?.players) setLeaderboard(lRes.players);
      if (aRes?.announcements) setAnnouncements(aRes.announcements);
    } catch {
      // Offline resilient
    }
  }

  useEffect(() => {
    if (!match || isOfflineMatch || match.status === "completed") {
      setRealtimeLive(false);
      return;
    }
    const matchId = match.id;
    let disposed = false;
    let subscribed = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const syncLatest = async () => {
      try {
        const res = await authFetch(`/api/matches/${matchId}?playerId=${encodeURIComponent(playerId)}`);
        if (res.ok) {
          const data = await res.json();
          if (data?.match) {
            setMatch((prev) => !prev || prev.id !== data.match.id || data.match.version >= prev.version ? data.match : prev);
          }
        }
      } catch { /* transient network error; fallback scheduler will retry */ }
    };
    const clearFallback = () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = null;
    };
    const scheduleFallback = () => {
      if (disposed || subscribed || fallbackTimer) return;
      fallbackTimer = setTimeout(async () => {
        fallbackTimer = null;
        await syncLatest();
        scheduleFallback();
      }, 20000);
    };
    const onVisibility = () => { if (document.visibilityState === "visible") void syncLatest(); };
    document.addEventListener("visibilitychange", onVisibility);

    const sb = getSupabaseBrowser();
    // Private Realtime row events require auth.uid() to match a participant; signed guest
    // sessions are API-authorized only and deliberately use the fallback sync path.
    const canUseRealtime = Boolean(sb && (match.visibility === "public" || (session?.user?.id && match.playerIds.includes(session.user.id))));
    let channel: ReturnType<NonNullable<typeof sb>["channel"]> | null = null;
    if (sb && canUseRealtime) {
      channel = sb.channel(`match-${matchId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "matches", filter: `id=eq.${matchId}` }, () => void syncLatest())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "match_moves", filter: `match_id=eq.${matchId}` }, () => void syncLatest())
        .subscribe((status) => {
          const live = status === "SUBSCRIBED";
          if (live && !subscribed) void syncLatest(); // one authoritative sync on reconnect
          subscribed = live;
          setRealtimeLive(live);
          if (live) clearFallback(); else scheduleFallback();
        });
    } else {
      setRealtimeLive(false);
      scheduleFallback();
    }

    return () => {
      disposed = true;
      clearFallback();
      document.removeEventListener("visibilitychange", onVisibility);
      if (channel && sb) void sb.removeChannel(channel);
    };
  }, [match?.id, match?.status, match?.visibility, isOfflineMatch, playerId, session?.user?.id, authFetch]);

  const [clockNowMs, setClockNowMs] = useState(0);
  useEffect(() => {
    if (!match || match.status !== "active" || !match.turnDeadlineAt) return;
    const tick = () => setClockNowMs(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [match?.id, match?.status, match?.turnDeadlineAt]);

  const secondsLeft = useMemo(() => {
    if (!match?.turnDeadlineAt || clockNowMs === 0) return null;
    const diff = Math.ceil((new Date(match.turnDeadlineAt).getTime() - clockNowMs) / 1000);
    return Math.max(0, diff);
  }, [match?.turnDeadlineAt, match?.version, clockNowMs]);

  function pickTheme(id: string) {
    setThemeId(id);
    localStorage.setItem("p21_theme", id);
  }

  function pickTileStyle(k: TileStyleKey) {
    setTileStyle(k);
    localStorage.setItem("p21_tile", k);
  }

  function navigate(next: Tab) {
    setTab(next);
    setSidebarOpen(false);
  }

  async function startPassAndPlay() {
    clearOfflineSnapshot();
    await ensureLocalDictionary();
    const { rows, cols } = getBoardDims(boardPreset);
    const now = new Date().toISOString();
    setMatch({
      id: "local-" + Date.now(),
      roomCode: "LOCAL",
      mode: "p21",
      visibility: "private",
      allowSpectators: false,
      rows,
      cols,
      turnTimerSeconds: 0,
      turnDeadlineAt: null,
      board: createEmptyBoard(rows, cols),
      playerIds: ["p1", "p2"],
      playerNames: { p1: playerName || "Player 1", p2: "Player 2" },
      scores: { p1: 0, p2: 0 },
      currentTurnPlayerId: "p1",
      spectatorIds: [],
      status: "active",
      winnerId: null,
      isDraw: false,
      endReason: null,
      endOfferBy: null,
      usedWords: [],
      moves: [],
      processedMoveIds: [],
      consecutiveTimeouts: {},
      eloApplied: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    setIsOfflineMatch(true);
    setReplayIndex(null);
    setSelectedRow(0);
    setSelectedCol(0);
    setStatusMsg({ kind: "info", text: `Pass-and-Play started (${rows}×${cols}).` });
  }

  async function startVsBot() {
    clearOfflineSnapshot();
    await ensureLocalDictionary();
    const { rows, cols } = getBoardDims(boardPreset);
    const now = new Date().toISOString();
    setMatch({
      id: "bot-" + Date.now(),
      roomCode: "AI",
      mode: "p21",
      visibility: "private",
      allowSpectators: false,
      rows,
      cols,
      turnTimerSeconds: 0,
      turnDeadlineAt: null,
      board: createEmptyBoard(rows, cols),
      playerIds: [playerId, BOT_PLAYER_ID],
      playerNames: { [playerId]: playerName || "Player 1", [BOT_PLAYER_ID]: "P-21 AI" },
      scores: { [playerId]: 0, [BOT_PLAYER_ID]: 0 },
      currentTurnPlayerId: playerId,
      spectatorIds: [],
      status: "active",
      winnerId: null,
      isDraw: false,
      endReason: null,
      endOfferBy: null,
      usedWords: [],
      moves: [],
      processedMoveIds: [],
      consecutiveTimeouts: {},
      eloApplied: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    setIsOfflineMatch(true);
    setReplayIndex(null);
    setSelectedRow(0);
    setSelectedCol(0);
    setStatusMsg({ kind: "info", text: `Match started vs AI (${botDifficulty}, ${rows}×${cols}).` });
  }

  async function createOnlineRoom() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await authFetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId,
          playerName: playerName || "Player 1",
          mode: "p21",
          boardPreset,
          visibility,
          allowSpectators: false,
          turnTimerSeconds: turnTimer,
          vsBot: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create room.");
      clearOfflineSnapshot();
      setMatch(data.match);
      setIsOfflineMatch(false);
      setReplayIndex(null);
      setStatusMsg({ kind: "ok", text: `Room ${data.match.roomCode} created. Share this code with your friend.` });
      refreshMeta();
    } catch (e) {
      setStatusMsg({ kind: "err", text: e instanceof Error ? e.message : "Failed to create room." });
    } finally {
      setBusy(false);
    }
  }

  async function findOpponent() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await authFetch("/api/matchmake", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId, playerName: playerName || "Player", mode: "p21", boardPreset, turnTimerSeconds: turnTimer }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Matchmaking unavailable.");
      if (data.matched && data.match) {
        clearOfflineSnapshot();
        setMatch(data.match); setIsOfflineMatch(false); setMatchmaking(false); setReplayIndex(null);
        setStatusMsg({ kind: "ok", text: `Matched with ${data.match.playerNames?.[data.match.playerIds?.[0] === playerId ? data.match.playerIds[1] : data.match.playerIds[0]] ?? "an opponent"}.` });
      } else {
        setMatchmaking(true);
        setStatusMsg({ kind: "info", text: "Searching for an opponent. You can cancel at any time." });
      }
    } catch (e) {
      setStatusMsg({ kind: "err", text: e instanceof Error ? e.message : "Matchmaking failed." });
    } finally { setBusy(false); }
  }

  async function cancelOpponentSearch() {
    setBusy(true);
    try {
      const res = await authFetch("/api/matchmake/cancel", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ playerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not cancel search.");
      setMatchmaking(false);
      setStatusMsg({ kind: "info", text: data.cancelled ? "Matchmaking search cancelled." : "No active matchmaking search." });
    } catch (e) { setStatusMsg({ kind: "err", text: e instanceof Error ? e.message : "Cancel failed." }); }
    finally { setBusy(false); }
  }

  async function joinRoomByCode(codeOverride?: string, spectate = false) {
    const code = (codeOverride ?? joinCode).trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await authFetch(`/api/matches/${encodeURIComponent(code)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: spectate ? "spectate" : "join",
          playerId,
          playerName: playerName || "Player",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not join room.");
      clearOfflineSnapshot();
      setMatch(data.match);
      setIsOfflineMatch(false);
      setReplayIndex(null);
      setTab("play");
      setStatusMsg({ kind: "ok", text: spectate ? `Watching room ${data.match.roomCode}.` : `Joined room ${data.match.roomCode}.` });
    } catch (e) {
      setStatusMsg({ kind: "err", text: e instanceof Error ? e.message : "Room not found." });
    } finally {
      setBusy(false);
    }
  }

  async function submitMove(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!match || match.status !== "active") return;
    const ch = letterInput.trim().toUpperCase().replace(/[^A-Z]/g, "")[0];
    if (!ch) return;

    const actingPlayer = match.currentTurnPlayerId ?? playerId;
    if (!isOfflineMatch && actingPlayer !== playerId) {
      setStatusMsg({ kind: "err", text: "Wait for your opponent's turn." });
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    const clientMoveId = `mv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (isOfflineMatch) {
      const dict = await ensureLocalDictionary();
      const validator = (w: string) => {
        const u = w.toUpperCase();
        return u.length === 1 ? u === "A" || u === "I" : dict.has(u);
      };
      const res = evaluateSingleLetterMove(
        match,
        { playerId: actingPlayer, letter: ch, row: selectedRow, col: selectedCol, clientMoveId },
        validator
      );
      if (!res.ok) {
        setStatusMsg({ kind: "err", text: res.error });
        setBusy(false);
        return;
      }
      let next = res.match;
      const scoredText = res.move.pointsEarned > 0 ? ` · ${res.move.word} (+${res.move.pointsEarned})` : " (+0)";
      let msg = `Placed "${ch}"${scoredText}`;

      if (next.status === "active" && next.currentTurnPlayerId === BOT_PLAYER_ID) {
        const bMove = findBotSingleLetterMove(next, validator, botDifficulty);
        if (bMove) {
          const bRes = evaluateSingleLetterMove(next, bMove, validator);
          if (bRes.ok) {
            next = bRes.match;
            const bScore = bRes.move.pointsEarned > 0 ? `${bRes.move.word} (+${bRes.move.pointsEarned})` : "+0";
            msg += ` · AI played ${bScore}`;
          }
        }
      }
      setMatch(next);
      setLetterInput("");
      setStatusMsg({ kind: "ok", text: msg });
      setBusy(false);
      return;
    }

    try {
      const res = await authFetch(`/api/matches/${match.id}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "p21",
          playerId: actingPlayer,
          letter: ch,
          row: selectedRow,
          col: selectedCol,
          clientMoveId,
          botDifficulty,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          const fresh = await authFetch(`/api/matches/${match.id}?playerId=${encodeURIComponent(playerId)}`);
          if (fresh.ok) { const latest = await fresh.json(); if (latest.match) setMatch(latest.match); }
          const notice = "Board updated by the server. Your move was not applied; review the latest position.";
          setStatusMsg({ kind: "info", text: notice });
          window.setTimeout(() => setStatusMsg((current) => current?.text === notice ? null : current), 4500);
        } else {
          setStatusMsg({ kind: "err", text: data.error || "Move rejected." });
        }
        return;
      }
      setMatch(data.match);
      setLetterInput("");
      const scored = data.move.pointsEarned > 0 ? ` · ${data.move.word} (+${data.move.pointsEarned})` : " (+0)";
      setStatusMsg({ kind: "ok", text: `Placed "${ch}"${scored}` });
    } catch {
      setStatusMsg({ kind: "err", text: "Network error submitting move." });
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(action: "resign" | "offer_end") {
    if (!match) return;
    if (isOfflineMatch) {
      const acting = match.currentTurnPlayerId ?? playerId;
      const updated = action === "resign" ? resignMatch(match, acting) : offerOrAcceptEnd(match, acting).match;
      setMatch(updated);
      setStatusMsg({ kind: "info", text: action === "resign" ? "Match resigned." : "Draw offer updated." });
      return;
    }
    const res = await authFetch(`/api/matches/${match.id}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, playerId }),
    });
    const data = await res.json();
    if (res.ok) {
      setMatch(data.match);
      setStatusMsg({ kind: "info", text: action === "resign" ? "Match resigned." : "Draw offer updated." });
    } else {
      setStatusMsg({ kind: "err", text: data.error || "Action failed." });
    }
  }

  async function handleEmailAuth(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseBrowser();
    if (!sb) return;
    setAuthBusy(true);
    const res =
      authMode === "signup"
        ? await sb.auth.signUp({ email: authEmail, password: authPassword })
        : await sb.auth.signInWithPassword({ email: authEmail, password: authPassword });
    setAuthBusy(false);
    if (res.error) {
      setStatusMsg({ kind: "err", text: res.error.message });
      return;
    }
    setAuthModalOpen(false);
    setAuthPassword("");
    setStatusMsg({
      kind: "ok",
      text: authMode === "signup" ? "Account created. Check your email to verify." : "Signed in.",
    });
  }

  async function handleSignOut() {
    const sb = getSupabaseBrowser();
    if (sb) await sb.auth.signOut();
    setStatusMsg({ kind: "info", text: "Signed out." });
  }

  async function postAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/announcements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: annTitle, message: annMessage, severity: "event", adminSecret }),
    });
    const data = await res.json();
    if (res.ok) {
      setAnnTitle("");
      setAnnMessage("");
      setAnnouncements((prev) => [data.announcement, ...prev]);
      setStatusMsg({ kind: "ok", text: "Announcement published." });
    } else {
      setStatusMsg({ kind: "err", text: data.error || "Unauthorized." });
    }
  }

  const displayedBoard = useMemo(() => {
    if (!match) return [];
    if (replayIndex === null) return match.board;
    const b = createEmptyBoard(match.rows, match.cols);
    for (let i = 0; i <= replayIndex && i < match.moves.length; i++) {
      for (const cell of match.moves[i].newlyPlacedCells) {
        b[cell.row][cell.col] = cell.letter;
      }
    }
    return b;
  }, [match, replayIndex]);

  const cardStyle: React.CSSProperties = {
    backgroundColor: theme.surface,
    borderColor: theme.border,
  };

  const navItems: { id: Tab; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "play", label: "Play", Icon: Swords },
    { id: "lobby", label: "Lobby", Icon: Globe },
    { id: "leaderboard", label: "Leaderboard", Icon: Crown },
    { id: "themes", label: "Themes", Icon: Palette },
    { id: "rules", label: "Rules", Icon: BookOpen },
    { id: "about", label: "About", Icon: Info },
    { id: "admin", label: "Admin", Icon: Shield },
  ];

  const isSpectator = Boolean(match && !isOfflineMatch && !match.playerIds.includes(playerId));

  return (
    <div className="min-h-screen flex" style={{ backgroundColor: theme.bg, color: theme.text }}>
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 border-r flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        style={{ backgroundColor: theme.surface, borderColor: theme.border }}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b" style={{ borderColor: theme.border }}>
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center font-extrabold text-xs"
              style={{ backgroundColor: theme.primary, color: theme.accentText }}
            >
              P21
            </div>
            <span className="font-bold text-sm tracking-tight">P-21</span>
          </div>
          <button className="lg:hidden p-1" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => navigate(id)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition"
                style={{
                  backgroundColor: active ? theme.tileFilled : "transparent",
                  color: active ? theme.primary : theme.muted,
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t space-y-2" style={{ borderColor: theme.border }}>
          <input
            value={playerName}
            onChange={(e) => {
              setPlayerName(e.target.value);
              localStorage.setItem("p21_player_name", e.target.value);
            }}
            aria-label="Player name"
            placeholder="Your Name"
            className="w-full text-xs px-2.5 py-2 rounded-lg border outline-none"
            style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
          />
          {session && profile && (
            <div className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: theme.surfaceAlt, color: theme.muted }}>
              <div className="font-semibold" style={{ color: theme.text }}>{profile.rating} Elo</div>
              <div>{profile.wins}W · {profile.losses}L · {profile.draws}D · {profile.gamesPlayed} games</div>
            </div>
          )}
          {isBrowserSupabaseConfigured() &&
            (session ? (
              <button
                onClick={handleSignOut}
                className="w-full py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5"
                style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt, color: theme.muted }}
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            ) : (
              <button
                onClick={() => setAuthModalOpen(true)}
                className="w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
                style={{ backgroundColor: theme.primary, color: theme.accentText }}
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </button>
            ))}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className="h-14 border-b px-4 flex items-center justify-between lg:hidden"
          style={{ backgroundColor: theme.surface, borderColor: theme.border }}
        >
          <button onClick={() => setSidebarOpen(true)} className="p-1.5 -ml-1.5" aria-label="Open menu">
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-bold text-sm">P-21</span>
          <div className="w-8" />
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-4">
          {statusMsg && (
            <div
              className="rounded-xl border px-4 py-2.5 flex items-center justify-between gap-2 text-sm"
              style={{
                backgroundColor:
                  statusMsg.kind === "err"
                    ? "rgba(184,66,66,0.1)"
                    : statusMsg.kind === "ok"
                    ? theme.tileFilled
                    : theme.surfaceAlt,
                borderColor:
                  statusMsg.kind === "err"
                    ? "rgba(184,66,66,0.4)"
                    : statusMsg.kind === "ok"
                    ? theme.primary
                    : theme.border,
              }}
            >
              <span>{statusMsg.text}</span>
              <button onClick={() => setStatusMsg(null)} aria-label="Dismiss">
                <X className="w-4 h-4 opacity-70" />
              </button>
            </div>
          )}

          {/* PLAY: SETUP */}
          {tab === "play" && !match && (
            <div className="max-w-3xl space-y-5">
              <div>
                <h1 className="text-xl font-bold tracking-tight">Play P-21</h1>
                <p className="text-sm mt-0.5" style={{ color: theme.muted }}>
                  Choose Offline or Online mode and board size to begin.
                </p>
              </div>

              <section className="rounded-2xl border p-5 space-y-5" style={cardStyle}>
                {/* Two Modes Only: Offline & Online */}
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => setPlayMode("offline")}
                    className="p-3.5 rounded-xl border text-left transition"
                    style={{
                      backgroundColor: playMode === "offline" ? theme.tileFilled : theme.surfaceAlt,
                      borderColor: playMode === "offline" ? theme.primary : theme.border,
                    }}
                  >
                    <div className="font-semibold text-sm flex items-center gap-2">
                      <WifiOff className="w-4 h-4" />
                      Offline
                    </div>
                    <div className="text-xs mt-1" style={{ color: theme.muted }}>
                      Play vs AI or Pass &amp; Play on this device.
                    </div>
                  </button>
                  <button
                    onClick={() => setPlayMode("online")}
                    className="p-3.5 rounded-xl border text-left transition"
                    style={{
                      backgroundColor: playMode === "online" ? theme.tileFilled : theme.surfaceAlt,
                      borderColor: playMode === "online" ? theme.primary : theme.border,
                    }}
                  >
                    <div className="font-semibold text-sm flex items-center gap-2">
                      <Globe className="w-4 h-4" />
                      Online
                    </div>
                    <div className="text-xs mt-1" style={{ color: theme.muted }}>
                      Create or join a live room, or find a rated opponent.
                    </div>
                  </button>
                </div>

                {/* Board Size */}
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: theme.muted }}>
                    Board Size
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {BOARD_PRESETS.map((p) => (
                      <button
                        key={p.key}
                        onClick={() => setBoardPreset(p.key)}
                        className="px-2 py-2.5 rounded-xl border text-center transition"
                        style={{
                          backgroundColor: boardPreset === p.key ? theme.tileFilled : theme.surfaceAlt,
                          borderColor: boardPreset === p.key ? theme.primary : theme.border,
                        }}
                      >
                        <div className="font-bold text-xs">{p.key}</div>
                        <div className="text-[10px]" style={{ color: theme.muted }}>
                          {p.label}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {playMode === "offline" ? (
                  <div className="space-y-4">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: theme.muted }}>
                        AI Difficulty
                      </div>
                      <select
                        value={botDifficulty}
                        onChange={(e) => setBotDifficulty(e.target.value as BotDifficulty)}
                        className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
                        style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                      >
                        {BOT_DIFFICULTIES.map((d) => (
                          <option key={d.key} value={d.key}>
                            {d.label} — {d.tagline}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        disabled={busy}
                        onClick={startVsBot}
                        className="py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2"
                        style={{ backgroundColor: theme.primary, color: theme.accentText }}
                      >
                        <Bot className="w-4 h-4" />
                        Play vs AI
                      </button>
                      <button
                        onClick={startPassAndPlay}
                        className="py-3 px-4 rounded-xl font-semibold text-sm border flex items-center justify-center gap-2"
                        style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}
                      >
                        <Users className="w-4 h-4" />
                        Pass &amp; Play
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: theme.muted }}>
                          Turn Timer
                        </div>
                        <select
                          value={turnTimer}
                          onChange={(e) => setTurnTimer(Number(e.target.value))}
                          className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
                          style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                        >
                          <option value={0}>Untimed</option>
                          <option value={30}>30 seconds</option>
                          <option value={45}>45 seconds</option>
                          <option value={60}>60 seconds</option>
                          <option value={90}>90 seconds</option>
                          <option value={120}>120 seconds</option>
                        </select>
                      </div>
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: theme.muted }}>
                          Visibility
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {(["private", "public"] as const).map((v) => (
                            <button
                              key={v}
                              onClick={() => setVisibility(v)}
                              className="py-2.5 rounded-xl border text-xs font-semibold capitalize"
                              style={{
                                backgroundColor: visibility === v ? theme.tileFilled : theme.surfaceAlt,
                                borderColor: visibility === v ? theme.primary : theme.border,
                              }}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <button
                      disabled={busy || matchmaking}
                      onClick={createOnlineRoom}
                      className="w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2"
                      style={{ backgroundColor: theme.primary, color: theme.accentText }}
                    >
                      <Plus className="w-4 h-4" />
                      Create Room
                    </button>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button disabled={busy || matchmaking} onClick={findOpponent} className="py-3 px-4 rounded-xl font-semibold text-sm border" style={{ borderColor: theme.primary, color: theme.primary, backgroundColor: theme.surfaceAlt }}>
                        <Users className="w-4 h-4 inline mr-2" />Find Opponent
                      </button>
                      <button disabled={busy} onClick={cancelOpponentSearch} className="py-3 px-4 rounded-xl font-semibold text-sm border" style={{ borderColor: theme.border, color: theme.muted, backgroundColor: theme.surfaceAlt }}>
                        Cancel Search
                      </button>
                    </div>
                    {matchmaking && <p className="text-xs" style={{ color: theme.muted }}>You are in the server matchmaking queue. Reopen this screen to cancel if needed.</p>}

                    <div className="pt-3 border-t flex gap-2" style={{ borderColor: theme.border }}>
                      <input
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        placeholder="Room Code"
                        maxLength={6}
                        className="flex-1 px-3 py-2 rounded-xl border text-sm uppercase tracking-widest outline-none"
                        style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                      />
                      <button
                        disabled={busy || matchmaking}
                        onClick={() => joinRoomByCode()}
                        className="px-4 py-2 rounded-xl font-semibold text-sm border"
                        style={{ borderColor: theme.primary, color: theme.primary, backgroundColor: theme.surfaceAlt }}
                      >
                        Join
                      </button>
                      <button
                        disabled={busy || matchmaking}
                        onClick={() => joinRoomByCode(joinCode, true)}
                        className="px-3 py-2 rounded-xl font-semibold text-sm border"
                        style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt, color: theme.muted }}
                        title="Watch"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* PLAY: ACTIVE BOARD */}
          {tab === "play" && match && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              <section className="lg:col-span-2 min-w-0 rounded-2xl border p-3 sm:p-4 space-y-4" style={cardStyle}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        if (isOfflineMatch) clearOfflineSnapshot();
                        setMatch(null);
                        setIsOfflineMatch(false);
                        setReplayIndex(null);
                      }}
                      className="px-2.5 py-1 rounded-lg border text-xs font-medium"
                      style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt }}
                    >
                      ← Leave
                    </button>
                    <span className="text-xs font-mono px-2 py-1 rounded-lg" style={{ backgroundColor: theme.surfaceAlt }}>
                      {match.roomCode}
                    </span>
                    {!isOfflineMatch && (
                      <span
                        className="text-[11px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-1"
                        style={{
                          borderColor: realtimeLive ? theme.primary : theme.border,
                          color: realtimeLive ? theme.primary : theme.muted,
                        }}
                      >
                        <Radio className="w-3 h-3" />
                        {realtimeLive ? "Live" : "Syncing"}
                      </span>
                    )}
                  </div>
                  {secondsLeft !== null && match.status === "active" && (
                    <span
                      className="text-xs font-mono px-2.5 py-1 rounded-lg border"
                      style={{ borderColor: secondsLeft <= 10 ? "#B84242" : theme.border }}
                    >
                      {secondsLeft}s
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {match.playerIds.map((pid) => {
                    const isTurn = match.status === "active" && match.currentTurnPlayerId === pid;
                    return (
                      <div
                        key={pid}
                        className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between"
                        style={{
                          backgroundColor: isTurn ? theme.tileFilled : theme.surfaceAlt,
                          borderColor: isTurn ? theme.primary : theme.border,
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{match.playerNames[pid] ?? pid}</div>
                          <div className="text-[11px]" style={{ color: theme.muted }}>
                            {match.status === "completed"
                              ? match.isDraw
                                ? "Draw"
                                : match.winnerId === pid
                                ? "Winner"
                                : "Finished"
                              : isTurn
                              ? "Turn"
                              : "Waiting"}
                          </div>
                        </div>
                        <div className="text-2xl font-bold tabular-nums" style={{ color: theme.primary }}>
                          {match.scores[pid] ?? 0}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div
                  className="grid gap-1 mx-auto w-full max-w-[460px] min-w-0"
                  style={{ gridTemplateColumns: `repeat(${match.cols}, minmax(0, 1fr))` }}
                >
                  {displayedBoard.map((rowArr, r) =>
                    rowArr.map((cell, c) => {
                      const isSelected = r === selectedRow && c === selectedCol;
                      const showGhost = !cell && isSelected && replayIndex === null && letterInput && !isSpectator;
                      return (
                        <button
                          key={`${r}-${c}`}
                          onClick={() => {
                            setSelectedRow(r);
                            setSelectedCol(c);
                          }}
                          className={`aspect-square min-w-0 overflow-hidden px-0 leading-none flex items-center justify-center font-bold border transition select-none ${tileRadius} ${
                            match.cols >= 10 ? "text-[10px] sm:text-xs" : match.cols >= 8 ? "text-xs sm:text-sm" : "text-base sm:text-lg"
                          }`}
                          style={{
                            backgroundColor: cell ? theme.tileFilled : theme.tileBg,
                            borderColor: isSelected ? theme.primary : cell ? theme.primary : theme.border,
                            borderWidth: isSelected ? 2 : 1,
                            color: cell ? theme.text : showGhost ? theme.primary : theme.muted,
                          }}
                        >
                          {cell || (showGhost ? letterInput[0] : "")}
                        </button>
                      );
                    })
                  )}
                </div>

                {isSpectator && match.status === "active" && (
                  <div
                    className="rounded-xl border px-3.5 py-2.5 flex items-center gap-2 text-xs font-medium"
                    style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt, color: theme.muted }}
                  >
                    <Eye className="w-4 h-4" style={{ color: theme.primary }} />
                    Spectating match in read-only mode.
                  </div>
                )}

                {match.status === "active" && !isSpectator && (
                  <form onSubmit={submitMove} className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <input
                        value={letterInput}
                        onChange={(e) => setLetterInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 1))}
                        maxLength={1}
                        placeholder={`Letter for (${selectedRow + 1}, ${selectedCol + 1})`}
                        className="flex-1 px-3 py-2.5 rounded-xl border text-sm font-bold tracking-wider uppercase outline-none"
                        style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                      />
                      <button
                        disabled={busy || !letterInput}
                        type="submit"
                        className="px-5 py-2.5 rounded-xl font-semibold text-sm flex items-center gap-1.5 disabled:opacity-50"
                        style={{ backgroundColor: theme.primary, color: theme.accentText }}
                      >
                        <Play className="w-4 h-4" />
                        Place
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleAction("offer_end")}
                        className="flex-1 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5"
                        style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt, color: theme.muted }}
                      >
                        <Handshake className="w-3.5 h-3.5" />
                        {match.endOfferBy ? "Accept Draw" : "Offer Draw"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction("resign")}
                        className="flex-1 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5"
                        style={{ borderColor: "rgba(184,66,66,0.35)", backgroundColor: "rgba(184,66,66,0.08)", color: "#B84242" }}
                      >
                        <Flag className="w-3.5 h-3.5" />
                        Resign
                      </button>
                    </div>
                  </form>
                )}

                {match.status === "completed" && (
                  <div
                    className="rounded-xl border p-3.5 text-center text-sm font-semibold"
                    style={{ borderColor: theme.primary, backgroundColor: theme.tileFilled }}
                  >
                    {match.isDraw ? "Match ended in a draw." : `Winner: ${match.playerNames[match.winnerId ?? ""] ?? "Player"}`}
                  </div>
                )}
              </section>

              <aside className="rounded-2xl border p-4 space-y-3" style={cardStyle}>
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold text-sm flex items-center gap-2">
                    <History className="w-4 h-4" style={{ color: theme.primary }} />
                    History ({match.moves.length})
                  </h2>
                  {replayIndex !== null && (
                    <button
                      onClick={() => setReplayIndex(null)}
                      className="text-xs underline"
                      style={{ color: theme.primary }}
                    >
                      Live
                    </button>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto space-y-1.5">
                  {match.moves.length === 0 && (
                    <div className="text-xs" style={{ color: theme.muted }}>
                      Select a cell and place a letter to begin.
                    </div>
                  )}
                  {match.moves.map((mv, idx) => (
                    <button
                      key={mv.moveNumber}
                      onClick={() => setReplayIndex(idx)}
                      className="w-full text-left px-3 py-2 rounded-lg border flex items-center justify-between text-xs"
                      style={{
                        backgroundColor: replayIndex === idx ? theme.tileFilled : theme.surfaceAlt,
                        borderColor: replayIndex === idx ? theme.primary : theme.border,
                      }}
                    >
                      <span>
                        <span className="opacity-60 mr-1.5">#{mv.moveNumber}</span>
                        <span className="font-semibold">{mv.word}</span>
                        <span className="ml-1.5 opacity-70">
                          ({mv.startRow + 1},{mv.startCol + 1})
                        </span>
                      </span>
                      <span className="font-semibold" style={{ color: theme.primary }}>
                        +{mv.pointsEarned}
                      </span>
                    </button>
                  ))}
                </div>
              </aside>
            </div>
          )}

          {/* LOBBY */}
          {tab === "lobby" && (
            <section className="rounded-2xl border p-5 space-y-4" style={cardStyle}>
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-lg">Public Lobby</h2>
                <button onClick={refreshMeta} className="p-2 rounded-lg border" style={{ borderColor: theme.border }}>
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
              {publicMatches.length === 0 ? (
                <div className="text-sm py-8 text-center" style={{ color: theme.muted }}>
                  No public rooms active right now. Create one from Play → Online.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {publicMatches.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border p-4 flex items-center justify-between"
                      style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}
                    >
                      <div>
                        <div className="font-semibold text-sm">
                          {m.roomCode} · {m.rows}×{m.cols}
                        </div>
                        <div className="text-xs" style={{ color: theme.muted }}>
                          {m.playerIds.map((p) => m.playerNames[p] ?? p).join(" vs ")} · {m.status}
                        </div>
                      </div>
                      <button
                        onClick={() => joinRoomByCode(m.roomCode, m.status !== "waiting")}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                        style={{ backgroundColor: theme.primary, color: theme.accentText }}
                      >
                        {m.status === "waiting" ? "Join" : "Watch"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* LEADERBOARD */}
          {tab === "leaderboard" && (
            <section className="rounded-2xl border p-5 space-y-3" style={cardStyle}>
              <h2 className="font-bold text-lg">Leaderboard</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-xs text-left" style={{ borderColor: theme.border, color: theme.muted }}>
                      <th className="py-2 pr-2">#</th>
                      <th className="py-2 pr-2">Player</th>
                      <th className="py-2 pr-2 text-right">Elo</th>
                      <th className="py-2 text-right">W / L / D</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((p, idx) => (
                      <tr key={p.id} className="border-b" style={{ borderColor: theme.border }}>
                        <td className="py-2.5 pr-2 font-semibold">{idx + 1}</td>
                        <td className="py-2.5 pr-2">{p.username}</td>
                        <td className="py-2.5 pr-2 text-right font-mono font-semibold" style={{ color: theme.primary }}>
                          {p.rating}
                        </td>
                        <td className="py-2.5 text-right font-mono text-xs" style={{ color: theme.muted }}>
                          {p.wins}/{p.losses}/{p.draws}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* THEMES */}
          {tab === "themes" && (
            <section className="rounded-2xl border p-5 space-y-4" style={cardStyle}>
              <h2 className="font-bold text-lg">Themes</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {P21_THEMES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => pickTheme(t.id)}
                    className="p-3 rounded-xl border text-left transition"
                    style={{
                      backgroundColor: t.surface,
                      color: t.text,
                      borderColor: themeId === t.id ? t.primary : t.border,
                      borderWidth: themeId === t.id ? 2 : 1,
                    }}
                  >
                    <div className="w-6 h-6 rounded-md mb-2" style={{ backgroundColor: t.primary }} />
                    <div className="font-semibold text-xs">{t.name}</div>
                    <div className="text-[10px] opacity-70">{t.subtitle}</div>
                  </button>
                ))}
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: theme.muted }}>
                  Tile Style
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {TILE_STYLES.map((s) => (
                    <button
                      key={s.key}
                      onClick={() => pickTileStyle(s.key)}
                      className={`py-2.5 border text-xs font-semibold ${s.radiusClass}`}
                      style={{
                        backgroundColor: tileStyle === s.key ? theme.tileFilled : theme.surfaceAlt,
                        borderColor: tileStyle === s.key ? theme.primary : theme.border,
                      }}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* RULES */}
          {tab === "rules" && (
            <section className="rounded-2xl border p-5 space-y-3 text-sm" style={cardStyle}>
              <h2 className="font-bold text-lg">Rules</h2>
              <ul className="list-disc pl-5 space-y-2.5 leading-relaxed" style={{ color: theme.muted }}>
                <li>
                  <strong style={{ color: theme.text }}>One letter per turn:</strong> Place a single English letter (A–Z) into any empty square on the grid.
                </li>
                <li>
                  <strong style={{ color: theme.text }}>Scoring:</strong> If your letter completes a valid horizontal or vertical English word, you earn points equal to that word&apos;s length. Standalone <strong style={{ color: theme.text }}>A</strong> and <strong style={{ color: theme.text }}>I</strong> also count.
                </li>
                <li>
                  <strong style={{ color: theme.text }}>Multiple sides:</strong> If a placement creates valid words on more than one side, only the single side with the highest score is counted. If both sides have the same score, either one is chosen.
                </li>
                <li>
                  <strong style={{ color: theme.text }}>No repeats:</strong> Each scored word can only be claimed once per match.
                </li>
                <li>
                  <strong style={{ color: theme.text }}>Match end:</strong> When the board is full, the highest score wins. Players may also offer a draw or resign.
                </li>
              </ul>
            </section>
          )}

          {/* ABOUT */}
          {tab === "about" && (
            <section className="rounded-2xl border p-6 space-y-5" style={cardStyle}>
              <div>
                <h2 className="font-bold text-lg">About P-21</h2>
                <p className="text-sm mt-1.5 leading-relaxed" style={{ color: theme.muted }}>
                  P-21 is a turn-based English word-grid game designed for calm, focused play—offline on your own device or online with friends. Created by Arafat Hasan Sowrov.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl border p-4" style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}>
                  <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: theme.muted }}>
                    Gameplay
                  </div>
                  <div className="font-semibold mt-1">Offline &amp; Online</div>
                  <div className="text-xs mt-1 leading-relaxed" style={{ color: theme.muted }}>
                    125,544-word English dictionary, 5 board sizes (4×5 to 10×10), 4-tier AI, Pass &amp; Play, live rooms, audience spectating, move history replay, and Elo K=32 rankings.
                  </div>
                </div>
                <div className="rounded-xl border p-4" style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}>
                  <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: theme.muted }}>
                    Platform &amp; Security
                  </div>
                  <div className="font-semibold mt-1">Next.js · Supabase PostgreSQL</div>
                  <div className="text-xs mt-1 leading-relaxed" style={{ color: theme.muted }}>
                    Email &amp; Password Auth, JWT verification, Row Level Security, Realtime sync, optimistic locking RPCs, and balanced 60-30-10 soft palette themes.
                  </div>
                </div>
              </div>
              <div
                className="rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                style={{ backgroundColor: theme.tileFilled, borderColor: theme.primary }}
              >
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: theme.muted }}>
                    Creator
                  </div>
                  <div className="text-base font-bold mt-0.5">Arafat Hasan Sowrov</div>
                </div>
              </div>
            </section>
          )}

          {/* ADMIN */}
          {tab === "admin" && (
            <section className="rounded-2xl border p-5 space-y-4" style={cardStyle}>
              <h2 className="font-bold text-lg">Announcements</h2>
              <form onSubmit={postAnnouncement} className="space-y-2.5 max-w-lg">
                <input
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Title"
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                  style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                />
                <textarea
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                  placeholder="Message..."
                  rows={3}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                  style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                />
                <input
                  type="password"
                  value={adminSecret}
                  onChange={(e) => setAdminSecret(e.target.value)}
                  placeholder="Admin Secret"
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                  style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
                />
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-semibold text-sm"
                  style={{ backgroundColor: theme.primary, color: theme.accentText }}
                >
                  Publish
                </button>
              </form>
              {announcements.length > 0 && (
                <div className="space-y-2 pt-2">
                  {announcements.map((a) => (
                    <div key={a.id} className="rounded-xl border p-3 text-xs" style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}>
                      <div className="font-semibold">{a.title}</div>
                      <div className="mt-0.5" style={{ color: theme.muted }}>{a.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Auth Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl border p-5 space-y-4" style={cardStyle}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">
                {authMode === "signin" ? "Sign In" : "Create Account"}
              </h3>
              <button onClick={() => setAuthModalOpen(false)} aria-label="Close">
                <X className="w-4 h-4 opacity-70" />
              </button>
            </div>
            <form onSubmit={handleEmailAuth} className="space-y-2.5">
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Email"
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
              />
              <input
                type="password"
                required
                minLength={6}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Password"
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.text }}
              />
              <button
                disabled={authBusy}
                type="submit"
                className="w-full py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
                style={{ backgroundColor: theme.primary, color: theme.accentText }}
              >
                {authMode === "signin" ? "Sign In" : "Sign Up"}
              </button>
            </form>
            <button
              onClick={() => setAuthMode(authMode === "signin" ? "signup" : "signin")}
              className="w-full text-xs underline"
              style={{ color: theme.primary }}
            >
              {authMode === "signin" ? "Need an account? Sign up" : "Already have an account? Sign in"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
