import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { cancelMatchmaking } from "@/lib/store";
import { checkRateLimit } from "@/lib/rate-limit";

const schema = z.object({ playerId: z.string().min(1).max(64) });
export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, body.playerId);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const rl = await checkRateLimit(`matchmake-cancel:${auth.caller.userId}`, 10, 60);
    if (!rl.allowed) return NextResponse.json({ error: "Please wait before cancelling again." }, { status: 429 });
    const cancelled = await cancelMatchmaking(auth.caller.userId);
    return NextResponse.json({ cancelled });
  } catch (err) {
    const isStore = err && typeof err === "object" && "code" in err;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not cancel matchmaking." }, { status: isStore ? 503 : 400 });
  }
}
