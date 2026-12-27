import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { expireOverdueMatches } from "@/lib/store";

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return NextResponse.json({ error: "Cron endpoint is not configured." }, { status: 503 });
  const authHeader = req.headers.get("authorization") ?? "";
  const supplied = Buffer.from(authHeader.startsWith("Bearer ") ? authHeader.slice(7) : ""); const wanted = Buffer.from(cronSecret);
  if (supplied.length !== wanted.length || !crypto.timingSafeEqual(supplied, wanted)) return NextResponse.json({ error: "Unauthorized cron invocation." }, { status: 401 });

  try {
    const updatedCount = await expireOverdueMatches();
    return NextResponse.json({
      ok: true,
      expiredMatchesProcessed: updatedCount,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to expire overdue matches." },
      { status: 500 }
    );
  }
}
