import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { z } from "zod";
import { addAnnouncement, listAnnouncements } from "@/lib/store";

const annSchema = z.object({
  title: z.string().min(2).max(100),
  message: z.string().min(2).max(500),
  severity: z.enum(["info", "event", "maintenance"]).default("info"),
  adminSecret: z.string().optional(),
});

export async function GET() {
  const announcements = await listAnnouncements();
  return NextResponse.json({ announcements });
}

export async function POST(req: NextRequest) {
  try {
    const body = annSchema.parse(await req.json());
    const expected = process.env.ADMIN_SECRET;
    if (!expected) return NextResponse.json({ error: "Admin endpoint is not configured." }, { status: 503 });
    const supplied = Buffer.from(body.adminSecret ?? ""); const wanted = Buffer.from(expected);
    if (supplied.length !== wanted.length || !crypto.timingSafeEqual(supplied, wanted)) return NextResponse.json({ error: "Unauthorized admin secret." }, { status: 401 });
    const item = await addAnnouncement({
      title: body.title,
      message: body.message,
      severity: body.severity,
    });
    return NextResponse.json({ announcement: item }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid announcement" },
      { status: 400 }
    );
  }
}
