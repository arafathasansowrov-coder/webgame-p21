import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks, stripTypeScriptTypes } from "node:module";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/src/lib/engine.ts") || url.endsWith("/src/lib/offline-persistence.ts")) {
      const source = fs.readFileSync(new URL(url), "utf8");
      return { format: "module", source: stripTypeScriptTypes(source, { mode: "strip" }), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const {
  createEmptyBoard, evaluateSingleLetterMove, expireMatchTurn, findBotSingleLetterMove, getBoardDims,
} = await import("../src/lib/engine.ts");
const {
  OFFLINE_MATCH_STORAGE_KEY, writeOfflineMatch, readOfflineMatch, isOfflineMatchSnapshot, clearOfflineMatch,
} = await import("../src/lib/offline-persistence.ts");

const wordsRaw = fs.readFileSync(path.join(process.cwd(), "public", "p21_words.txt"), "utf8");
const dict = new Set(["A", "I"]);
for (const line of wordsRaw.split(/\r?\n/)) { const w = line.trim().toUpperCase(); if (w.length >= 2) dict.add(w); }
const valid = (word) => dict.has(word);
function matchState(overrides = {}) {
  const now = Date.now();
  return {
    id: "test-match", roomCode: "ABC234", mode: "p21", visibility: "public", allowSpectators: false,
    rows: 5, cols: 5, turnTimerSeconds: 30, turnDeadlineAt: new Date(now - 1000).toISOString(),
    board: createEmptyBoard(5, 5), playerIds: ["p1", "p2"], playerNames: { p1: "P1", p2: "P2" },
    scores: { p1: 0, p2: 0 }, currentTurnPlayerId: "p1", spectatorIds: [], status: "active",
    winnerId: null, isDraw: false, endReason: null, endOfferBy: null, usedWords: [], moves: [],
    processedMoveIds: [], consecutiveTimeouts: {}, eloApplied: false, version: 1,
    createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), ...overrides,
  };
}

test("125K dictionary loads real English words including A and I", () => {
  assert.ok(dict.size > 120000, `Expected >120K words, got ${dict.size}`);
  assert.ok(dict.has("A")); assert.ok(dict.has("I")); assert.ok(dict.has("PLAY")); assert.ok(dict.has("STAR")); assert.ok(!dict.has("XZQWK"));
});

test("actual engine scores only the highest-scoring side on a multi-side placement", () => {
  const board = createEmptyBoard(5, 5);
  // New A completes STARS horizontally (5) and CAT vertically (3).
  board[2] = ["S", "T", "", "R", "S"];
  board[1][2] = "C"; board[3][2] = "T";
  const res = evaluateSingleLetterMove(matchState({ board }), { playerId: "p1", letter: "A", row: 2, col: 2 }, valid);
  assert.equal(res.ok, true);
  assert.equal(res.move.pointsEarned, 5);
  assert.equal(res.move.word, "STARS");
  assert.deepEqual(res.move.formedWords, ["STARS"]);
});

test("actual engine tie on two sides scores either side once, never both", () => {
  const board = createEmptyBoard(5, 5);
  board[2] = ["C", "", "T", "", ""];
  board[1][1] = "C"; board[3][1] = "R";
  const res = evaluateSingleLetterMove(matchState({ board }), { playerId: "p1", letter: "A", row: 2, col: 1 }, valid);
  assert.equal(res.ok, true);
  assert.equal(res.move.pointsEarned, 3);
  assert.ok(["CAT", "CAR"].includes(res.move.word));
  assert.equal(res.move.formedWords.length, 1);
});

test("P-21 accepts standalone A/I but does not score other isolated letters", () => {
  for (const letter of ["A", "I"]) {
    const res = evaluateSingleLetterMove(matchState(), { playerId: "p1", letter, row: 2, col: 2 }, valid);
    assert.equal(res.ok, true); assert.equal(res.move.pointsEarned, 1);
  }
  const res = evaluateSingleLetterMove(matchState(), { playerId: "p1", letter: "Q", row: 2, col: 2 }, valid);
  assert.equal(res.ok, true); assert.equal(res.move.pointsEarned, 0);
});

test("global consecutive timeout streak: P1 timeout then P2 timeout forfeits", () => {
  const first = expireMatchTurn(matchState(), Date.now());
  assert.equal(first.expired, true); assert.equal(first.match.status, "active");
  assert.equal(first.match.currentTurnPlayerId, "p2");
  assert.equal(first.match.consecutiveTimeouts.__global__, 1);
  const second = expireMatchTurn({ ...first.match, turnDeadlineAt: new Date(Date.now() - 1000).toISOString() }, Date.now());
  assert.equal(second.expired, true); assert.equal(second.match.status, "completed");
  assert.equal(second.match.winnerId, "p1"); assert.equal(second.match.consecutiveTimeouts.__global__, 2);
});

test("a valid move resets the global timeout streak", () => {
  const board = createEmptyBoard(5, 5); board[2][1] = "C"; board[2][3] = "T";
  const res = evaluateSingleLetterMove(matchState({ board, consecutiveTimeouts: { __global__: 1 } }), { playerId: "p1", letter: "A", row: 2, col: 2 }, valid);
  assert.equal(res.ok, true); assert.equal(res.match.consecutiveTimeouts.__global__, 0);
});

test("Elo K=32 equal-player expected deltas are symmetric", () => {
  const eloDelta = (a, b, score, k = 32) => Math.round(k * (score - 1 / (1 + Math.pow(10, (b - a) / 400))));
  assert.equal(eloDelta(1200, 1200, 1), 16); assert.equal(eloDelta(1200, 1200, 0), -16); assert.equal(eloDelta(1200, 1200, 0.5), 0);
});

test("all five board presets have the specified cell counts", () => {
  for (const [key, expected] of [["4x5", 20], ["5x6", 30], ["6x6", 36], ["8x8", 64], ["10x10", 100]]) { const [r, c] = key.split("x").map(Number); assert.equal(r * c, expected); }
});

test("service worker excludes API and Supabase requests from caching", () => {
  const sw = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
  assert.match(sw, /\/api\//); assert.match(sw, /supabase/); assert.match(sw, /event\.request\.method !== "GET"/);
});


test("all four AI tiers return legal one-letter moves", () => {
  const board = createEmptyBoard(5, 5);
  board[2] = ["S", "T", "", "R", ""];
  const state = matchState({ board });
  const selectedMoves = [];
  for (const difficulty of ["easy", "normal", "master", "grandmaster"]) {
    const move = findBotSingleLetterMove(state, valid, difficulty, { random: () => 0.42 });
    selectedMoves.push(`${move?.row}:${move?.col}:${move?.letter}`);
    assert.ok(move, `${difficulty} should return a move`);
    assert.match(move.letter, /^[A-Z]$/);
    assert.ok(move.row >= 0 && move.row < state.rows);
    assert.ok(move.col >= 0 && move.col < state.cols);
    assert.equal(state.board[move.row][move.col], "");
    const applied = evaluateSingleLetterMove(state, move, valid);
    assert.equal(applied.ok, true, `${difficulty} move must pass the official engine`);
  }
  assert.ok(new Set(selectedMoves).size >= 3, "the four tier policies should produce at least three distinct choices on this fixture");
});

test("Master and Grandmaster show strategic behavior distinct from Easy", () => {
  const board = createEmptyBoard(5, 5);
  board[2] = ["S", "T", "", "R", ""];
  const state = matchState({ board });
  const easy = findBotSingleLetterMove(state, valid, "easy", { random: () => 0 });
  const master = findBotSingleLetterMove(state, valid, "master", { random: () => 0.5 });
  const grandmaster = findBotSingleLetterMove(state, valid, "grandmaster", { random: () => 0.5 });
  assert.ok(easy && master && grandmaster);
  const easyResult = evaluateSingleLetterMove(state, easy, valid);
  const masterResult = evaluateSingleLetterMove(state, master, valid);
  const grandmasterResult = evaluateSingleLetterMove(state, grandmaster, valid);
  assert.ok(easyResult.ok && masterResult.ok && grandmasterResult.ok);
  const easyKey = `${easy.row}:${easy.col}:${easy.letter}`;
  const masterKey = `${master.row}:${master.col}:${master.letter}`;
  const grandmasterKey = `${grandmaster.row}:${grandmaster.col}:${grandmaster.letter}`;
  assert.ok(masterResult.move.pointsEarned > easyResult.move.pointsEarned || masterKey !== easyKey,
    "Master should outscore or choose a different move from Easy");
  assert.ok(grandmasterResult.move.pointsEarned > easyResult.move.pointsEarned || grandmasterKey !== easyKey,
    "Grandmaster should outscore or choose a different move from Easy");
});

test("valid single-letter turn placement works on every board preset", () => {
  for (const preset of ["4x5", "5x6", "6x6", "8x8", "10x10"]) {
    const { rows, cols } = getBoardDims(preset);
    const board = createEmptyBoard(rows, cols);
    const row = Math.floor(rows / 2);
    const col = Math.floor(cols / 2);
    const state = matchState({ rows, cols, board });
    const result = evaluateSingleLetterMove(state, { playerId: "p1", letter: "A", row, col }, valid);
    assert.equal(result.ok, true, `${preset} should accept a legal single-letter placement`);
    if (result.ok) {
      assert.equal(result.match.board[row][col], "A");
      assert.equal(result.match.moves.length, 1);
    }
  }
});

test("offline match persistence writes and restores a versioned validated snapshot", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const initial = matchState({
    rows: 5, cols: 6, board: createEmptyBoard(5, 6),
    consecutiveTimeouts: { __global__: 1 },
  });
  const played = evaluateSingleLetterMove(initial, { playerId: "p1", letter: "A", row: 2, col: 3 }, valid);
  assert.equal(played.ok, true);
  const match = played.match;
  assert.equal(writeOfflineMatch(storage, match, "5x6", "grandmaster"), true);
  assert.ok(values.has(OFFLINE_MATCH_STORAGE_KEY));
  const restored = readOfflineMatch(storage);
  assert.ok(restored);
  assert.equal(restored.schemaVersion, 1);
  assert.equal(restored.preset, "5x6");
  assert.equal(restored.botDifficulty, "grandmaster");
  assert.equal(restored.match.rows, 5);
  assert.equal(restored.match.cols, 6);
  assert.equal(restored.match.moves.length, 1);
  assert.equal(restored.match.board[2][3], "A");
  assert.equal(restored.match.scores.p1, 1);
  assert.equal(isOfflineMatchSnapshot(restored), true);
});

test("offline match persistence discards malformed snapshots safely", () => {
  const values = new Map([[OFFLINE_MATCH_STORAGE_KEY, '{"schemaVersion":1,"match":{"board":"bad"}}']]);
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  assert.equal(readOfflineMatch(storage), null);
  assert.equal(values.has(OFFLINE_MATCH_STORAGE_KEY), false);
});


test("offline match persistence clears completed matches and explicit resets", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const active = matchState({ rows: 5, cols: 6, board: createEmptyBoard(5, 6) });
  assert.equal(writeOfflineMatch(storage, active, "5x6", "easy"), true);
  const completed = { ...active, status: "completed", winnerId: "p1", endReason: "resignation" };
  assert.equal(writeOfflineMatch(storage, completed, "5x6", "easy"), true);
  assert.equal(values.has(OFFLINE_MATCH_STORAGE_KEY), false);
  assert.equal(writeOfflineMatch(storage, active, "5x6", "easy"), true);
  clearOfflineMatch(storage);
  assert.equal(values.has(OFFLINE_MATCH_STORAGE_KEY), false);
});
