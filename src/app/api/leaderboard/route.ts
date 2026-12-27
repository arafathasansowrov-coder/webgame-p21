import { NextResponse } from "next/server";
import { getLeaderboard } from "@/lib/store";

export async function GET() {
  const players = await getLeaderboard();
  return NextResponse.json({ players });
}
