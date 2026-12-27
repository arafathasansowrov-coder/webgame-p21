import type {
  BoardPresetKey,
  BotDifficulty,
  CellCoord,
  Direction,
  EngineMove,
  MatchState,
} from "./types.ts";

export const BOT_PLAYER_ID = "p21-bot";

export function createEmptyBoard(rows = 6, cols = 6): string[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => ""));
}

export function cloneBoard(board: string[][]): string[][] {
  return board.map((row) => [...row]);
}

export function countEmptyCells(board: string[][]): number {
  let count = 0;
  for (const row of board) {
    for (const cell of row) {
      if (!cell) count++;
    }
  }
  return count;
}

export function getBoardDims(preset: BoardPresetKey): { rows: number; cols: number } {
  switch (preset) {
    case "4x5":
      return { rows: 4, cols: 5 };
    case "5x6":
      return { rows: 5, cols: 6 };
    case "8x8":
      return { rows: 8, cols: 8 };
    case "10x10":
      return { rows: 10, cols: 10 };
    case "6x6":
    default:
      return { rows: 6, cols: 6 };
  }
}

export function getContiguousWord(
  board: string[][],
  row: number,
  col: number,
  dr: number,
  dc: number
): { word: string; startRow: number; startCol: number } {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  let r = row;
  let c = col;
  while (r - dr >= 0 && r - dr < rows && c - dc >= 0 && c - dc < cols && board[r - dr][c - dc]) {
    r -= dr;
    c -= dc;
  }
  const startRow = r;
  const startCol = c;
  let word = "";
  while (r >= 0 && r < rows && c >= 0 && c < cols && board[r][c]) {
    word += board[r][c];
    r += dr;
    c += dc;
  }
  return { word: word.toUpperCase(), startRow, startCol };
}

export interface SingleLetterMoveInput {
  playerId: string;
  letter: string;
  row: number;
  col: number;
  clientMoveId?: string;
}

export type MoveResult =
  | { ok: true; match: MatchState; move: EngineMove; idempotent: boolean }
  | { ok: false; code: string; error: string };

export function evaluateSingleLetterMove(
  match: MatchState,
  input: SingleLetterMoveInput,
  wordValidator: (w: string) => boolean
): MoveResult {
  if (match.status !== "active") {
    return { ok: false, code: "MATCH_NOT_ACTIVE", error: "Match is not active." };
  }
  if (match.currentTurnPlayerId !== input.playerId) {
    return { ok: false, code: "NOT_YOUR_TURN", error: "It is not your turn." };
  }
  if (input.clientMoveId && match.processedMoveIds.includes(input.clientMoveId)) {
    const existing =
      match.moves.find((m) => m.clientMoveId === input.clientMoveId) ??
      match.moves[match.moves.length - 1];
    return { ok: true, match, move: existing, idempotent: true };
  }

  const letter = input.letter.trim().toUpperCase();
  if (!/^[A-Z]$/.test(letter)) {
    return { ok: false, code: "INVALID_LETTER", error: "Place exactly 1 English letter (A–Z)." };
  }
  if (input.row < 0 || input.row >= match.rows || input.col < 0 || input.col >= match.cols) {
    return { ok: false, code: "OUT_OF_BOUNDS", error: "Selected cell is outside the board." };
  }
  if (match.board[input.row][input.col]) {
    return {
      ok: false,
      code: "CELL_OCCUPIED",
      error: `Cell (${input.row + 1}, ${input.col + 1}) already has "${match.board[input.row][input.col]}".`,
    };
  }

  const board = cloneBoard(match.board);
  board[input.row][input.col] = letter;

  const usedSet = new Set(match.usedWords.map((w) => w.toUpperCase()));
  const hContig = getContiguousWord(board, input.row, input.col, 0, 1);
  const vContig = getContiguousWord(board, input.row, input.col, 1, 0);

  // Official P-21 rule: if placing a letter creates valid words on multiple sides,
  // score ONLY the single side with the highest length (if tied, choose one).
  const candidates: { word: string; direction: Direction }[] = [];
  if (hContig.word.length >= 2 && wordValidator(hContig.word) && !usedSet.has(hContig.word)) {
    candidates.push({ word: hContig.word, direction: "H" });
  }
  if (vContig.word.length >= 2 && wordValidator(vContig.word) && !usedSet.has(vContig.word)) {
    candidates.push({ word: vContig.word, direction: "V" });
  }
  if (
    candidates.length === 0 &&
    hContig.word.length === 1 &&
    vContig.word.length === 1 &&
    (letter === "A" || letter === "I") &&
    !usedSet.has(letter)
  ) {
    candidates.push({ word: letter, direction: "S" });
  }

  candidates.sort((a, b) => b.word.length - a.word.length);
  const best = candidates[0] ?? null;
  const formedWords = best ? [best.word] : [];
  const pointsEarned = best ? best.word.length : 0;
  const primaryWord = best ? best.word : letter;
  const direction: Direction = best ? best.direction : "S";

  const nowIso = new Date().toISOString();
  const move: EngineMove = {
    moveNumber: match.moves.length + 1,
    playerId: input.playerId,
    word: primaryWord,
    startRow: input.row,
    startCol: input.col,
    direction,
    pointsEarned,
    basePoints: pointsEarned,
    intersectionBonus: 0,
    lengthBonus: 0,
    formationBonus: 0,
    formedWords,
    newlyPlacedCells: [{ row: input.row, col: input.col, letter }],
    intersectingCells: [],
    clientMoveId: input.clientMoveId,
    createdAt: nowIso,
  };

  const nextPlayer =
    match.playerIds.find((id) => id !== input.playerId) ?? input.playerId;

  const updated: MatchState = {
    ...match,
    board,
    scores: {
      ...match.scores,
      [input.playerId]: (match.scores[input.playerId] ?? 0) + pointsEarned,
    },
    usedWords: [...match.usedWords, ...formedWords],
    moves: [...match.moves, move],
    processedMoveIds: input.clientMoveId
      ? [...match.processedMoveIds, input.clientMoveId]
      : match.processedMoveIds,
    consecutiveTimeouts: { __global__: 0 },
    endOfferBy: null,
    currentTurnPlayerId: nextPlayer,
    turnDeadlineAt:
      match.turnTimerSeconds > 0
        ? new Date(Date.now() + match.turnTimerSeconds * 1000).toISOString()
        : null,
    version: match.version + 1,
    updatedAt: nowIso,
  };

  const finalMatch =
    countEmptyCells(updated.board) === 0 ? finalizeByScore(updated, "board_full") : updated;
  return { ok: true, match: finalMatch, move, idempotent: false };
}

export function finalizeByScore(match: MatchState, reason = "board_full"): MatchState {
  const [p1, p2] = match.playerIds;
  const s1 = p1 ? match.scores[p1] ?? 0 : 0;
  const s2 = p2 ? match.scores[p2] ?? 0 : 0;
  const isDraw = s1 === s2;
  return {
    ...match,
    status: "completed",
    endReason: reason,
    isDraw,
    winnerId: isDraw ? null : s1 > s2 ? p1 : p2,
    turnDeadlineAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function expireMatchTurn(
  match: MatchState,
  nowMs = Date.now(),
  maxConsecutiveTimeouts = 2
): { match: MatchState; expired: boolean } {
  if (match.status !== "active" || !match.turnDeadlineAt || !match.currentTurnPlayerId) {
    return { match, expired: false };
  }
  const deadlineMs = new Date(match.turnDeadlineAt).getTime();
  if (Number.isNaN(deadlineMs) || nowMs < deadlineMs) return { match, expired: false };

  const timedOutPlayer = match.currentTurnPlayerId;
  const streak = Number(match.consecutiveTimeouts?.__global__ ?? 0) + 1;
  const updatedTimeouts = { __global__: streak };
  if (streak >= maxConsecutiveTimeouts) {
    const winnerId = match.playerIds.find((id) => id !== timedOutPlayer) ?? null;
    return { expired: true, match: { ...match, status: "completed", endReason: "timeout", isDraw: false, winnerId, consecutiveTimeouts: updatedTimeouts, turnDeadlineAt: null, version: match.version + 1, updatedAt: new Date(nowMs).toISOString() } };
  }
  const nextPlayer = match.playerIds.find((id) => id !== timedOutPlayer) ?? timedOutPlayer;
  return { expired: true, match: { ...match, currentTurnPlayerId: nextPlayer, consecutiveTimeouts: updatedTimeouts, turnDeadlineAt: match.turnTimerSeconds > 0 ? new Date(nowMs + match.turnTimerSeconds * 1000).toISOString() : null, version: match.version + 1, updatedAt: new Date(nowMs).toISOString() } };
}

export function resignMatch(match: MatchState, playerId: string): MatchState {
  if (match.status !== "active") return match;
  const winnerId = match.playerIds.find((id) => id !== playerId) ?? null;
  return {
    ...match,
    status: "completed",
    endReason: "resignation",
    isDraw: false,
    winnerId,
    turnDeadlineAt: null,
    version: match.version + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function offerOrAcceptEnd(
  match: MatchState,
  playerId: string
): { match: MatchState; accepted: boolean } {
  if (match.status !== "active") return { match, accepted: false };
  if (!match.endOfferBy) {
    return {
      match: {
        ...match,
        endOfferBy: playerId,
        version: match.version + 1,
        updatedAt: new Date().toISOString(),
      },
      accepted: false,
    };
  }
  if (match.endOfferBy === playerId) {
    return { match, accepted: false };
  }
  return {
    match: {
      ...match,
      status: "completed",
      endReason: "mutual_agreement",
      isDraw: true,
      winnerId: null,
      endOfferBy: null,
      turnDeadlineAt: null,
      version: match.version + 1,
      updatedAt: new Date().toISOString(),
    },
    accepted: true,
  };
}

export function calculateEloDelta(
  ratingA: number,
  ratingB: number,
  scoreA: number,
  kFactor = 32
): number {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  return Math.round(kFactor * (scoreA - expectedA));
}



const AI_LETTER_ORDER = "ETAOINSHRDLUCMFWGYPBVKJXQZ".split("");
const REPLY_LETTERS = "ETAOINSH".split("");
const BOT_CANDIDATE_LIMIT = 10;

interface BotCandidate {
  input: SingleLetterMoveInput;
  score: number;
  utility: number;
  nextMatch: MatchState;
}

export interface BotSearchOptions {
  random?: () => number;
}

function clampRandom(random: () => number): number {
  const value = random();
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999, value)) : 0.5;
}

function centerAndContactScore(board: string[][], row: number, col: number): number {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  if (!rows || !cols) return 0;
  const centerDistance =
    Math.abs(row - (rows - 1) / 2) / Math.max(1, rows / 2) +
    Math.abs(col - (cols - 1) / 2) / Math.max(1, cols / 2);
  let occupiedNeighbors = 0;
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const r = row + dr;
    const c = col + dc;
    if (r >= 0 && r < rows && c >= 0 && c < cols && board[r][c]) occupiedNeighbors++;
  }
  return (1 - centerDistance / 2) * 0.12 + occupiedNeighbors * 0.035;
}

function enumerateBotCandidates(
  match: MatchState,
  wordValidator: (w: string) => boolean,
  playerId: string
): BotCandidate[] {
  const candidates: BotCandidate[] = [];
  for (let row = 0; row < match.rows; row++) {
    for (let col = 0; col < match.cols; col++) {
      if (match.board[row]?.[col]) continue;
      for (const letter of AI_LETTER_ORDER) {
        const input: SingleLetterMoveInput = { playerId, letter, row, col };
        const result = evaluateSingleLetterMove(match, input, wordValidator);
        if (!result.ok) continue;
        const positional = centerAndContactScore(match.board, row, col);
        candidates.push({
          input,
          score: result.move.pointsEarned,
          utility: result.move.pointsEarned + positional,
          nextMatch: result.match,
        });
      }
    }
  }
  return candidates;
}

function bestReplyScore(
  afterMove: MatchState,
  wordValidator: (w: string) => boolean,
  replyPlayerId: string,
  letters = REPLY_LETTERS
): number {
  if (afterMove.status !== "active") return 0;
  let best = 0;
  for (let row = 0; row < afterMove.rows; row++) {
    for (let col = 0; col < afterMove.cols; col++) {
      if (afterMove.board[row]?.[col]) continue;
      for (const letter of letters) {
        const result = evaluateSingleLetterMove(
          afterMove,
          { playerId: replyPlayerId, letter, row, col },
          wordValidator
        );
        if (result.ok && result.move.pointsEarned > best) {
          best = result.move.pointsEarned;
          if (best >= 10) return best;
        }
      }
    }
  }
  return best;
}

function localOpponentThreat(
  candidate: BotCandidate,
  wordValidator: (w: string) => boolean
): number {
  const next = candidate.nextMatch;
  const replyPlayerId = next.currentTurnPlayerId;
  if (!replyPlayerId || next.status !== "active") return 0;
  const { row, col } = candidate.input;
  let threat = 0;
  const adjacent: Array<[number, number]> = [
    [row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1],
  ];
  for (const [r, c] of adjacent) {
    if (r < 0 || r >= next.rows || c < 0 || c >= next.cols || next.board[r]?.[c]) continue;
    for (const letter of REPLY_LETTERS.slice(0, 6)) {
      const result = evaluateSingleLetterMove(
        next,
        { playerId: replyPlayerId, letter, row: r, col: c },
        wordValidator
      );
      if (result.ok && result.move.pointsEarned > threat) threat = result.move.pointsEarned;
    }
  }
  return threat;
}

/**
 * Four bounded AI policies:
 * - Easy: random, low-scoring casual moves.
 * - Normal: randomized choice from a short high-value shortlist.
 * - Master: best scoring move adjusted for board position and immediate local reply threats.
 * - Grandmaster: bounded one-ply minimax over the top candidates and a restricted reply alphabet.
 *
 * Search is capped at 10 candidates × 100 cells × 8 reply letters on a 10×10 board.
 */
export function findBotSingleLetterMove(
  match: MatchState,
  wordValidator: (w: string) => boolean,
  difficulty: BotDifficulty = "normal",
  options: BotSearchOptions = {}
): SingleLetterMoveInput | null {
  const playerId = match.currentTurnPlayerId;
  if (!playerId || match.status !== "active") return null;
  const candidates = enumerateBotCandidates(match, wordValidator, playerId);
  if (!candidates.length) return null;

  const random = options.random ?? Math.random;
  const randomValue = clampRandom(random);

  if (difficulty === "easy") {
    const highest = Math.max(...candidates.map((candidate) => candidate.score));
    const casual = candidates.filter((candidate) => candidate.score < highest);
    const pool = casual.length ? casual : candidates;
    return pool[Math.floor(randomValue * pool.length)].input;
  }

  candidates.sort((a, b) => b.utility - a.utility || b.score - a.score);

  if (difficulty === "normal") {
    const shortlist = candidates.slice(0, Math.min(6, candidates.length));
    return shortlist[Math.floor(randomValue * shortlist.length)].input;
  }

  if (difficulty === "master") {
    const shortlist = candidates.slice(0, Math.min(BOT_CANDIDATE_LIMIT, candidates.length));
    let best = shortlist[0];
    let bestValue = Number.NEGATIVE_INFINITY;
    for (const candidate of shortlist) {
      const threat = localOpponentThreat(candidate, wordValidator);
      const value = candidate.score + centerAndContactScore(
        match.board, candidate.input.row, candidate.input.col
      ) - threat * 0.3;
      if (value > bestValue) {
        bestValue = value;
        best = candidate;
      }
    }
    return best.input;
  }

  // Grandmaster: one-ply reply minimization with a strict candidate/reply cap.
  const shortlist = candidates.slice(0, Math.min(BOT_CANDIDATE_LIMIT, candidates.length));
  const opponentId = shortlist[0]?.nextMatch.currentTurnPlayerId;
  let best = shortlist[0];
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const candidate of shortlist) {
    const reply = opponentId
      ? bestReplyScore(candidate.nextMatch, wordValidator, opponentId)
      : 0;
    const positionalTieBreak = centerAndContactScore(
      match.board, candidate.input.row, candidate.input.col
    );
    const value = (candidate.score - reply) * 100 + positionalTieBreak;
    if (value > bestValue) {
      bestValue = value;
      best = candidate;
    }
  }
  return best.input;
}
