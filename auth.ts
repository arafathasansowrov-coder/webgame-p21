import "server-only";
import { NextRequest } from "next/server";
import crypto from "node:crypto";
import { getSupabaseAdmin, isSupabaseConfigured } from "./store";

const COOKIE = "p21_guest_session";
const TTL_SECONDS = 60 * 60 * 24 * 30;
let devSecret: string | undefined;

function secret(): string {
  const configured = process.env.GUEST_TOKEN_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === "production") throw new Error("GUEST_TOKEN_SECRET must be configured with at least 32 characters.");
  devSecret ??= crypto.randomBytes(32).toString("hex");
  return devSecret!;
}

function signature(payload: string): Buffer {
  return crypto.createHmac("sha256", secret()).update(payload).digest();
}

export function createGuestSessionToken(userId = `guest-${crypto.randomUUID()}`): { userId: string; token: string; maxAge: number } {
  const expires = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const payload = `${userId}.${expires}`;
  return { userId, token: `${payload}.${signature(payload).toString("base64url")}`, maxAge: TTL_SECONDS };
}

export function verifyGuestToken(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [userId, expText, sigText] = parts;
    if (!/^guest-[0-9a-f-]{36}$/i.test(userId)) return null;
    const expires = Number(expText);
    if (!Number.isSafeInteger(expires) || expires <= Math.floor(Date.now() / 1000)) return null;
    const expected = signature(`${userId}.${expires}`);
    const supplied = Buffer.from(sigText, "base64url");
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
    return userId;
  } catch { return null; }
}

export function guestCookieName(): string { return COOKIE; }

export interface VerifiedCaller { userId: string; isAuthenticated: boolean; isGuest: boolean; email?: string; }

export async function resolveCallerIdentity(req: NextRequest, claimedPlayerId?: string): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (token && isSupabaseConfigured()) {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return { ok: false, status: 401, error: "Invalid or expired session token." };
      if (claimedPlayerId && claimedPlayerId !== data.user.id) return { ok: false, status: 403, error: "Authenticated playerId mismatch." };
      return { ok: true, caller: { userId: data.user.id, isAuthenticated: true, isGuest: false, email: data.user.email } };
    }
  }
  if (claimedPlayerId?.startsWith("guest-")) {
    // A client-provided guest identifier is never an authentication credential.
    const cookieId = verifyGuestToken(req.cookies.get(COOKIE)?.value ?? "");
    if (!cookieId || cookieId !== claimedPlayerId) return { ok: false, status: 401, error: "A valid signed guest session cookie is required." };
    return { ok: true, caller: { userId: cookieId, isAuthenticated: false, isGuest: true } };
  }
  const cookieId = verifyGuestToken(req.cookies.get(COOKIE)?.value ?? "");
  if (cookieId && (!claimedPlayerId || claimedPlayerId === cookieId)) return { ok: true, caller: { userId: cookieId, isAuthenticated: false, isGuest: true } };
  if (claimedPlayerId) return { ok: false, status: 401, error: "Registered accounts require a valid Authorization Bearer token." };
  return { ok: false, status: 401, error: "Missing or invalid player identity." };
}
