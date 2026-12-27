import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { getServerDictionary, isValidEnglishWordSync } from "@/lib/dictionary";
import {
  BOT_PLAYER_ID,
  evaluateSingleLetterMove,
  findBotSingleLetterMove,
} from "@/lib/engine";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  applyEloForCompletedMatch,
  getDictionaryOverrides,
  getMatchByIdOrCode,
  saveMatchAtomic,
} from "@/lib/store";

const moveSchema = z.object({
  playerId: z.string().min(1),
  letter: z.string().length(1),
  row: z.number().int().min(0).max(9),
  col: z.number().int().min(0).max(9),
  clientMoveId: z.string().max(80).optional(),
  botDifficulty: z.enum(["easy", "normal", "master", "grandmaster"]).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  const rl = await checkRateLimit(`move:${ip}`, 120, 60);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many moves. Slow down slightly." }, { status: 429 });
  }

  const { id } = await context.params;
  const match = await getMatchByIdOrCode(id);
  if (!match) {
    return NextResponse.json({ error: "Match not found." }, { status: 404 });
  }
  if (match.status !== "active") return NextResponse.json({ error: "Match is not active." }, { status: 409 });

  try {
    const payload = moveSchema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, payload.playerId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const callerId = auth.caller.userId;

    if (!match.playerIds.includes(callerId)) {
      return NextResponse.json({ error: "Spectators and outsiders cannot submit moves." }, { status: 403 });
    }

    const dict = getServerDictionary();
    const overrides = await getDictionaryOverrides();
    const validator = (w: string) => isValidEnglishWordSync(w, dict, overrides);

    const normalizedPayload = { ...payload, playerId: callerId };
    const res = evaluateSingleLetterMove(match, normalizedPayload, validator);

    if (!res.ok) {
      return NextResponse.json({ code: res.code, error: res.error }, { status: 400 });
    }

    let current = res.match;
    if (!res.idempotent) {
      const saved = await saveMatchAtomic(current, match.version, res.move);
      if (saved.conflict) {
        return NextResponse.json(
          { error: "Match state changed concurrently. Please refresh and try again." },
          { status: 409 }
        );
      }
      if (current.status === "completed") {
        await applyEloForCompletedMatch(current);
      }
    }

    // Optional instant server-side bot reply for vsBot matches
    let botMove = null;
    if (
      current.status === "active" &&
      current.currentTurnPlayerId === BOT_PLAYER_ID &&
      current.playerIds.includes(BOT_PLAYER_ID)
    ) {
      const beforeBotVersion = current.version;
      const bIn = findBotSingleLetterMove(current, validator, payload.botDifficulty ?? "normal");
      if (bIn) {
        const bRes = evaluateSingleLetterMove(current, bIn, validator);
        if (bRes.ok) {
          const bSaved = await saveMatchAtomic(bRes.match, beforeBotVersion, bRes.move);
          if (bSaved.saved) { current = bRes.match; botMove = bRes.move; }
        }
      }
    }

    return NextResponse.json({
      match: current,
      move: res.move,
      botMove,
      idempotent: res.idempotent,
    });
  } catch (err) {
    const isStore = err && typeof err === "object" && "code" in err;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid move payload" },
      { status: isStore ? 500 : 400 }
    );
  }
}
