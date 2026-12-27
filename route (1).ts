import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveCallerIdentity } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/store";

const reportSchema = z.object({
  reporterId: z.string().min(1),
  targetId: z.string().optional(),
  matchId: z.string().optional(),
  reason: z.string().min(3).max(120),
  details: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = reportSchema.parse(await req.json());
    const auth = await resolveCallerIdentity(req, body.reporterId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const sb = getSupabaseAdmin();
    if (!sb) return NextResponse.json({ error: "Reporting is temporarily unavailable." }, { status: 503 });
    const { error } = await sb.from("reports").insert({
      reporter_id: auth.caller.userId,
      target_id: body.targetId ?? null,
      match_id: body.matchId ?? null,
      reason: body.reason,
      details: body.details ?? null,
    });
    if (error) return NextResponse.json({ error: "Report could not be saved." }, { status: 500 });
    return NextResponse.json({ ok: true, message: "Report submitted for admin review." }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof z.ZodError ? "Invalid report payload" : "Report could not be saved." },
      { status: err instanceof z.ZodError ? 400 : 500 }
    );
  }
}
