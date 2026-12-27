import { NextRequest, NextResponse } from "next/server";
import { createGuestSessionToken, guestCookieName, verifyGuestToken } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const existingId = verifyGuestToken(req.cookies.get(guestCookieName())?.value ?? "");
    const session = createGuestSessionToken(existingId ?? undefined);
    const response = NextResponse.json({ playerId: session.userId });
    response.cookies.set(guestCookieName(), session.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: session.maxAge,
    });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Guest session unavailable." }, { status: 503 });
  }
}
