import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { createEmptyBoard, getBoardDims } from "@/lib/engine";
import { checkRateLimit } from "@/lib/rate-limit";
import { ensureProfileForCaller, findOrEnqueueMatch, generateRoomCode } from "@/lib/store";
import type { BoardPresetKey } from "@/lib/types";

const mmSchema = z.object({
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(24),
  mode: z.literal("p21").default("p21"),
  boardPreset: z.enum(["4x5", "5x6", "6x6", "8x8", "10x10"]).default("6x6"),
  turnTimerSeconds: z.number().int().refine((v) => [0, 30, 45, 60, 90, 120].includes(v)).default(60),
});

export async function POST(req: NextRequest) {
  try {
    const body = mmSchema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, body.playerId);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const callerId = auth.caller.userId;
    const rl = await checkRateLimit(`matchmake:${callerId}`, 8, 60);
    if (!rl.allowed) return NextResponse.json({ error: "Matchmaking rate limit exceeded." }, { status: 429 });

    await ensureProfileForCaller(callerId, body.playerName, auth.caller.isGuest);
    const { rows, cols } = getBoardDims(body.boardPreset as BoardPresetKey);
    const result = await findOrEnqueueMatch({
      playerId: callerId, playerName: body.playerName, boardPreset: body.boardPreset,
      rows, cols, turnTimerSeconds: body.turnTimerSeconds, roomCode: generateRoomCode(),
      board: createEmptyBoard(rows, cols),
    });
    if (result.matched) return NextResponse.json({ matched: true, match: result.match });
    return NextResponse.json({ matched: false, message: "Queued for a skill-matched opponent." }, { status: 202 });
  } catch (err) {
    const isStore = err && typeof err === "object" && "code" in err;
    const status = isStore ? 503 : 400;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid matchmaking request" }, { status });
  }
}
