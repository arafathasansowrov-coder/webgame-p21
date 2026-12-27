import { NextRequest, NextResponse } from "next/server";
import { resolveCallerIdentity } from "@/lib/auth";
import { ensureProfileForCaller } from "@/lib/store";

export async function GET(req: NextRequest) {
  const claimed = req.nextUrl.searchParams.get("playerId") ?? "";
  const auth = await resolveCallerIdentity(req, claimed || undefined);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const profile = await ensureProfileForCaller(auth.caller.userId, auth.caller.email?.split("@")[0] ?? "Player", auth.caller.isGuest);
    return NextResponse.json({ profile });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load profile." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { id?: string; username?: string };
    const auth = await resolveCallerIdentity(req, body.id);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const profile = await ensureProfileForCaller(auth.caller.userId, body.username ?? auth.caller.email?.split("@")[0] ?? "Player", auth.caller.isGuest);
    return NextResponse.json({ profile });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid profile request." }, { status: 503 });
  }
}
