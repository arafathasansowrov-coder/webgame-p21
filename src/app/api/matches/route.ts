import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { BOT_PLAYER_ID, createEmptyBoard, getBoardDims } from "@/lib/engine";
import { checkRateLimit } from "@/lib/rate-limit";
import { createMatchId, generateRoomCode, listPublicMatches, saveMatch } from "@/lib/store";
import type { BoardPresetKey, MatchState } from "@/lib/types";

const createSchema = z.object({
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(24),
  mode: z.literal("p21").default("p21"),
  boardPreset: z.enum(["4x5", "5x6", "6x6", "8x8", "10x10"]).default("6x6"),
  visibility: z.enum(["public", "private"]).default("private"),
  allowSpectators: z.boolean().default(false),
  turnTimerSeconds: z.number().int().refine((v) => [0, 30, 45, 60, 90, 120].includes(v)).default(60),
  vsBot: z.boolean().default(false),
});

export async function GET() {
  const matches = await listPublicMatches();
  return NextResponse.json({ matches });
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  const rl = await checkRateLimit(`create:${ip}`, 30, 60);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded. Try again shortly." }, { status: 429 });
  }

  try {
    const body = createSchema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, body.playerId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const callerId = auth.caller.userId;

    const { rows, cols } = getBoardDims(body.boardPreset as BoardPresetKey);
    const now = new Date().toISOString();
    const playerIds = body.vsBot ? [callerId, BOT_PLAYER_ID] : [callerId];
    const playerNames: Record<string, string> = body.vsBot
      ? { [callerId]: body.playerName, [BOT_PLAYER_ID]: "P-21 AI Bot" }
      : { [callerId]: body.playerName };
    const scores: Record<string, number> = body.vsBot
      ? { [callerId]: 0, [BOT_PLAYER_ID]: 0 }
      : { [callerId]: 0 };

    const spectatorToken = body.visibility === "private" && body.allowSpectators ? crypto.randomBytes(32).toString("base64url") : null;
    const match: MatchState = {
      id: createMatchId(),
      roomCode: generateRoomCode(),
      mode: body.mode,
      visibility: body.visibility,
      allowSpectators: body.visibility === "public" || body.allowSpectators,
      spectatorTokenHash: spectatorToken ? crypto.createHash("sha256").update(spectatorToken).digest("hex") : null,
      rows,
      cols,
      turnTimerSeconds: body.turnTimerSeconds,
      turnDeadlineAt:
        body.vsBot && body.turnTimerSeconds > 0
          ? new Date(Date.now() + body.turnTimerSeconds * 1000).toISOString()
          : null,
      board: createEmptyBoard(rows, cols),
      playerIds,
      playerNames,
      scores,
      currentTurnPlayerId: callerId,
      spectatorIds: [],
      status: body.vsBot ? "active" : "waiting",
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
    };

    await saveMatch(match);
    return NextResponse.json({ match, spectatorToken }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid match payload" },
      { status: 400 }
    );
  }
}
