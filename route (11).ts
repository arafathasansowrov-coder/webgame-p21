import { NextResponse } from "next/server";
import { getServerDictionary } from "@/lib/dictionary";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/store";

export async function GET() {
  const dict = getServerDictionary();
  const missingEnv: string[] = [];
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) missingEnv.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) missingEnv.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missingEnv.push("SUPABASE_SERVICE_ROLE_KEY");

  let dbConnected = false;
  let totalPlayers: number | null = null;
  if (isSupabaseConfigured()) {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { count, error } = await sb
        .from("profiles")
        .select("id", { count: "exact", head: true });
      if (!error) {
        dbConnected = true;
        totalPlayers = count ?? 0;
      }
    }
  }

  return NextResponse.json({
    ok: dbConnected || missingEnv.length === 0,
    service: "p21-production",
    backend: dbConnected ? "supabase-postgres" : "unconfigured",
    databaseConnected: dbConnected,
    totalPlayers,
    missingEnv,
    dictionaryWords: dict.size,
    timestamp: new Date().toISOString(),
  });
}
