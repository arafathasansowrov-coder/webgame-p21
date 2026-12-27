import type { BoardPresetKey, BotDifficulty, MatchState } from "./types";

export const OFFLINE_MATCH_STORAGE_KEY = "p21_offline_match_v1";
export const OFFLINE_MATCH_SCHEMA_VERSION = 1;

export interface OfflineMatchSnapshot {
  schemaVersion: 1;
  savedAt: string;
  preset: BoardPresetKey;
  botDifficulty: BotDifficulty;
  match: MatchState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PRESETS = new Set<BoardPresetKey>(["4x5", "5x6", "6x6", "8x8", "10x10"]);
const DIFFICULTIES = new Set<BotDifficulty>(["easy", "normal", "master", "grandmaster"]);
const STATUSES = new Set(["waiting", "active", "completed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validIso(value: unknown): value is string {
  return isString(value) && Number.isFinite(Date.parse(value));
}

function validateCell(value: unknown, rows: number, cols: number): boolean {
  if (!isRecord(value)) return false;
  return Number.isInteger(value.row) && Number.isInteger(value.col) &&
    (value.row as number) >= 0 && (value.row as number) < rows &&
    (value.col as number) >= 0 && (value.col as number) < cols &&
    isString(value.letter) && /^[A-Z]$/.test(value.letter);
}

function validateMove(value: unknown, playerIds: string[], rows: number, cols: number): boolean {
  if (!isRecord(value)) return false;
  if (!Number.isInteger(value.moveNumber) || (value.moveNumber as number) < 1) return false;
  if (!isString(value.playerId) || !playerIds.includes(value.playerId)) return false;
  if (!isString(value.word) || !/^[A-Z]+$/.test(value.word)) return false;
  if (!Number.isInteger(value.startRow) || !Number.isInteger(value.startCol) ||
      (value.startRow as number) < 0 || (value.startRow as number) >= rows ||
      (value.startCol as number) < 0 || (value.startCol as number) >= cols) return false;
  if (!["H", "V", "S"].includes(String(value.direction))) return false;
  for (const key of ["pointsEarned", "basePoints", "intersectionBonus", "lengthBonus", "formationBonus"]) {
    if (!isFiniteNumber(value[key]) || (value[key] as number) < 0) return false;
  }
  if (!Array.isArray(value.formedWords) || !value.formedWords.every((word) => isString(word) && /^[A-Z]+$/.test(word))) return false;
  if (!Array.isArray(value.newlyPlacedCells) || value.newlyPlacedCells.length !== 1 ||
      !value.newlyPlacedCells.every((cell) => validateCell(cell, rows, cols))) return false;
  if (!Array.isArray(value.intersectingCells) ||
      !value.intersectingCells.every((cell) => validateCell(cell, rows, cols))) return false;
  const placed = value.newlyPlacedCells[0] as Record<string, unknown>;
  if (placed.row !== value.startRow || placed.col !== value.startCol) return false;
  if (value.clientMoveId !== undefined && !isString(value.clientMoveId)) return false;
  return validIso(value.createdAt);
}

function validateMatch(value: unknown): value is MatchState {
  if (!isRecord(value)) return false;
  const match = value;
  if (!isString(match.id) || !isString(match.roomCode)) return false;
  if (match.mode !== "p21" || !["public", "private"].includes(String(match.visibility))) return false;
  if (typeof match.allowSpectators !== "boolean") return false;
  if (match.spectatorTokenHash !== undefined && match.spectatorTokenHash !== null && !isString(match.spectatorTokenHash)) return false;
  if (!isFiniteNumber(match.rows) || !Number.isInteger(match.rows) || !isFiniteNumber(match.cols) || !Number.isInteger(match.cols)) return false;
  if (match.rows < 1 || match.rows > 10 || match.cols < 1 || match.cols > 10) return false;
  if (!Array.isArray(match.board) || match.board.length !== match.rows) return false;
  if (!match.board.every((row) =>
    Array.isArray(row) && row.length === match.cols &&
    row.every((cell) => isString(cell) && (cell === "" || /^[A-Z]$/.test(cell)))
  )) return false;
  if (!Array.isArray(match.playerIds) || match.playerIds.length !== 2 ||
      !match.playerIds.every(isString) || new Set(match.playerIds).size !== 2) return false;
  const playerNames = match.playerNames;
  const scores = match.scores;
  if (!isRecord(playerNames) || !isRecord(scores)) return false;
  if (!match.playerIds.every((id) => isString(playerNames[id]) && isFiniteNumber(scores[id]) && (scores[id] as number) >= 0)) return false;
  if (!Array.isArray(match.spectatorIds) || !match.spectatorIds.every(isString)) return false;
  if (!STATUSES.has(String(match.status))) return false;
  if (match.currentTurnPlayerId !== null && !match.playerIds.includes(String(match.currentTurnPlayerId))) return false;
  if (match.status === "active" && !match.playerIds.includes(String(match.currentTurnPlayerId))) return false;
  if (match.winnerId !== null && !match.playerIds.includes(String(match.winnerId))) return false;
  if (match.endReason !== null && !isString(match.endReason)) return false;
  if (match.endOfferBy !== null && !match.playerIds.includes(String(match.endOfferBy))) return false;
  if (!Array.isArray(match.moves) || match.moves.length > match.rows * match.cols ||
      !match.moves.every((move) => validateMove(move, match.playerIds as string[], match.rows as number, match.cols as number))) return false;
  if (!Array.isArray(match.usedWords) || !match.usedWords.every((word) => isString(word) && /^[A-Z]+$/.test(word)) ||
      new Set(match.usedWords).size !== match.usedWords.length) return false;
  if (!Array.isArray(match.processedMoveIds) || !match.processedMoveIds.every(isString) ||
      new Set(match.processedMoveIds).size !== match.processedMoveIds.length) return false;
  if (!isRecord(match.consecutiveTimeouts) ||
      !Object.values(match.consecutiveTimeouts).every((count) => isFiniteNumber(count) && Number.isInteger(count) && count >= 0)) return false;
  if (!isFiniteNumber(match.turnTimerSeconds) || match.turnTimerSeconds < 0 ||
      !isFiniteNumber(match.version) || !Number.isInteger(match.version) || match.version < 1) return false;
  if (!validIso(match.createdAt) || !validIso(match.updatedAt)) return false;
  if (match.turnDeadlineAt !== null && !validIso(match.turnDeadlineAt)) return false;
  if (typeof match.isDraw !== "boolean" || typeof match.eloApplied !== "boolean") return false;
  if (match.isDraw && (match.status !== "completed" || match.winnerId !== null)) return false;

  // The move log must reconstruct the saved board exactly; this rejects partial or tampered snapshots.
  const rebuilt = Array.from({ length: match.rows as number }, () => Array.from({ length: match.cols as number }, () => ""));
  const loggedWords: string[] = [];
  for (const rawMove of match.moves) {
    const move = rawMove as Record<string, unknown>;
    const cell = (move.newlyPlacedCells as Array<Record<string, unknown>>)[0];
    const row = cell.row as number;
    const col = cell.col as number;
    if (rebuilt[row][col]) return false;
    rebuilt[row][col] = cell.letter as string;
    loggedWords.push(...(move.formedWords as string[]));
  }
  for (let row = 0; row < (match.rows as number); row++) {
    for (let col = 0; col < (match.cols as number); col++) {
      if (rebuilt[row][col] !== (match.board as string[][])[row][col]) return false;
    }
  }
  if (new Set(loggedWords).size !== loggedWords.length ||
      loggedWords.length !== (match.usedWords as string[]).length ||
      loggedWords.some((word) => !(match.usedWords as string[]).includes(word))) return false;
  return true;
}

export function isOfflineMatchSnapshot(value: unknown): value is OfflineMatchSnapshot {
  if (!isRecord(value) || value.schemaVersion !== OFFLINE_MATCH_SCHEMA_VERSION) return false;
  if (!validIso(value.savedAt)) return false;
  if (!PRESETS.has(value.preset as BoardPresetKey) || !DIFFICULTIES.has(value.botDifficulty as BotDifficulty)) return false;
  if (!validateMatch(value.match)) return false;
  const expected = String(value.preset).split("x").map(Number);
  return value.match.rows === expected[0] && value.match.cols === expected[1];
}

export function readOfflineMatch(storage: StorageLike, now = Date.now()): OfflineMatchSnapshot | null {
  try {
    const raw = storage.getItem(OFFLINE_MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isOfflineMatchSnapshot(parsed)) {
      storage.removeItem(OFFLINE_MATCH_STORAGE_KEY);
      return null;
    }
    const savedAt = Date.parse(parsed.savedAt);
    if (!Number.isFinite(savedAt) || savedAt > now + 60_000) {
      storage.removeItem(OFFLINE_MATCH_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    try { storage.removeItem(OFFLINE_MATCH_STORAGE_KEY); } catch { /* storage may be unavailable */ }
    return null;
  }
}

export function writeOfflineMatch(
  storage: StorageLike,
  match: MatchState,
  preset: BoardPresetKey,
  botDifficulty: BotDifficulty,
  now = new Date()
): boolean {
  try {
    if (match.status !== "active") {
      storage.removeItem(OFFLINE_MATCH_STORAGE_KEY);
      return true;
    }
    const snapshot: OfflineMatchSnapshot = {
      schemaVersion: OFFLINE_MATCH_SCHEMA_VERSION,
      savedAt: now.toISOString(),
      preset,
      botDifficulty,
      match,
    };
    if (!isOfflineMatchSnapshot(snapshot)) return false;
    storage.setItem(OFFLINE_MATCH_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function clearOfflineMatch(storage: StorageLike): void {
  try { storage.removeItem(OFFLINE_MATCH_STORAGE_KEY); } catch { /* storage may be unavailable */ }
}
