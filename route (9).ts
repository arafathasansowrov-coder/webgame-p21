import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { resolveCallerIdentity } from "@/lib/auth";
import { expireMatchTurn } from "@/lib/engine";
import { applyEloForCompletedMatch, getMatchByIdOrCode, saveMatchAtomic } from "@/lib/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const claimedPlayerId = req.nextUrl.searchParams.get("playerId") ?? "";
  let match = await getMatchByIdOrCode(id);
  if (!match) {
    return NextResponse.json({ error: "Match not found." }, { status: 404 });
  }

  let viewerId = "";
  if (claimedPlayerId || req.headers.get("authorization") || req.cookies.get("p21_guest_session")) {
    const auth = await resolveCallerIdentity(req, claimedPlayerId || undefined);
    if (auth.ok) {
      viewerId = auth.caller.userId;
    } else if (match.visibility === "private" && !match.allowSpectators) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
  }

  const isParticipant = Boolean(viewerId && match.playerIds.includes(viewerId));
  const isSpectator = Boolean(viewerId && match.spectatorIds.includes(viewerId));
  const invite = req.nextUrl.searchParams.get("spectatorToken") ?? "";
  const expectedInvite = Buffer.from(match.spectatorTokenHash ?? "");
  const suppliedInvite = Buffer.from(invite ? crypto.createHash("sha256").update(invite).digest("hex") : "");
  const hasValidInvite = Boolean(expectedInvite.length && suppliedInvite.length === expectedInvite.length && crypto.timingSafeEqual(suppliedInvite, expectedInvite));
  if (match.visibility === "private" && !isParticipant && !isSpectator && !hasValidInvite) {
    return NextResponse.json({ error: "Access denied to private match." }, { status: 403 });
  }

  // Lazy turn-timeout check keeps Hobby deployments accurate even between cron runs
  const { match: checked, expired } = expireMatchTurn(match);
  if (expired) {
    const saved = await saveMatchAtomic(checked, match.version);
    if (saved.saved) {
      match = checked;
      if (match.status === "completed") {
        await applyEloForCompletedMatch(match);
      }
    } else {
      const refreshed = await getMatchByIdOrCode(match.id);
      if (refreshed) match = refreshed;
    }
  }

  return NextResponse.json({ match });
}
