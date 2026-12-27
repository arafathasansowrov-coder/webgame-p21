import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { offerOrAcceptEnd, resignMatch } from "@/lib/engine";
import { applyEloForCompletedMatch, getMatchByIdOrCode, saveMatchAtomic } from "@/lib/store";
import { checkRateLimit } from "@/lib/rate-limit";

const actionSchema = z.object({
  action: z.enum(["join", "spectate", "resign", "offer_end"]),
  playerId: z.string().min(1).max(64),
  playerName: z.string().min(1).max(24).optional(),
  spectatorToken: z.string().max(200).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const match = await getMatchByIdOrCode(id);
  if (!match) {
    return NextResponse.json({ error: "Match not found." }, { status: 404 });
  }

  try {
    const body = actionSchema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, body.playerId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const callerId = auth.caller.userId;
    const rl = await checkRateLimit(`match-action:${callerId}:${body.action}`, body.action === "spectate" ? 12 : 20, 60);
    if (!rl.allowed) return NextResponse.json({ error: "Too many match actions. Try again shortly." }, { status: 429 });

    let updated = { ...match };

    if (body.action === "join") {
      if (match.playerIds.includes(callerId)) {
        return NextResponse.json({ match });
      }
      if (match.status !== "waiting" || match.playerIds.length >= 2) {
        return NextResponse.json({ error: "Match already has two players." }, { status: 409 });
      }
      updated = {
        ...match,
        playerIds: [...match.playerIds, callerId],
        playerNames: { ...match.playerNames, [callerId]: body.playerName ?? "Player 2" },
        scores: { ...match.scores, [callerId]: 0 },
        status: "active",
        turnDeadlineAt:
          match.turnTimerSeconds > 0
            ? new Date(Date.now() + match.turnTimerSeconds * 1000).toISOString()
            : null,
        version: match.version + 1,
        updatedAt: new Date().toISOString(),
      };
    } else if (body.action === "spectate") {
      if (!match.allowSpectators) return NextResponse.json({ error: "Spectators are disabled for this room." }, { status: 403 });
      if (match.visibility === "private") {
        const expected = Buffer.from(match.spectatorTokenHash ?? "");
        const supplied = Buffer.from(body.spectatorToken ? crypto.createHash("sha256").update(body.spectatorToken).digest("hex") : "");
        if (!expected.length || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return NextResponse.json({ error: "A valid spectator invite token is required." }, { status: 403 });
      }
      if (match.spectatorIds.includes(callerId)) {
        return NextResponse.json({ match });
      }
      updated = {
        ...match,
        spectatorIds: [...match.spectatorIds, callerId],
        version: match.version + 1,
        updatedAt: new Date().toISOString(),
      };
    } else if (body.action === "resign") {
      if (match.status !== "active") return NextResponse.json({ error: "Match is not active." }, { status: 409 });
      if (!match.playerIds.includes(callerId)) {
        return NextResponse.json({ error: "Only players can resign." }, { status: 403 });
      }
      updated = resignMatch(match, callerId);
    } else if (body.action === "offer_end") {
      if (match.status !== "active") return NextResponse.json({ error: "Match is not active." }, { status: 409 });
      if (!match.playerIds.includes(callerId)) {
        return NextResponse.json({ error: "Only players can offer or accept a draw." }, { status: 403 });
      }
      updated = offerOrAcceptEnd(match, callerId).match;
    }

    const saved = await saveMatchAtomic(updated, match.version);
    if (saved.conflict) {
      return NextResponse.json(
        { error: "Match state changed concurrently. Please refresh and try again." },
        { status: 409 }
      );
    }

    if (updated.status === "completed") {
      await applyEloForCompletedMatch(updated);
    }

    return NextResponse.json({ match: updated });
  } catch (err) {
    const isStore = err && typeof err === "object" && "code" in err;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid action payload" },
      { status: isStore ? 500 : 400 }
    );
  }
}
