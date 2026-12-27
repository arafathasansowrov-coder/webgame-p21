import "server-only";
import fs from "node:fs";
import path from "node:path";

// Expanded baseline offensive word blocklist (extend dynamically via Supabase `dictionary_overrides` table)
const DEFAULT_BLOCKLIST = new Set([
  "FUCK", "FUCKED", "FUCKING", "SHIT", "SHITTY", "BITCH", "BITCHES",
  "ASSHOLE", "BASTARD", "CUNT", "NIGGER", "NIGGA", "FAGGOT", "RETARD",
  "WHORE", "SLUT", "DICKHEAD", "MOTHERFUCKER",
]);

export interface DictionaryOverrides {
  blocked: Set<string>;
  allowed: Set<string>;
}

let cachedDict: Set<string> | null = null;
const onlineCache = new Map<string, boolean>();

export function getServerDictionary(): Set<string> {
  if (cachedDict) return cachedDict;
  const set = new Set<string>(["A", "I"]);
  try {
    const filePath = path.join(process.cwd(), "public", "p21_words.txt");
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const w = line.trim().toUpperCase();
      if (w.length >= 2 && /^[A-Z]+$/.test(w) && !DEFAULT_BLOCKLIST.has(w)) {
        set.add(w);
      }
    }
  } catch {
    ["CAT", "DOG", "WORD", "GAME", "PLAY", "PLAYED", "PLAYING", "STAR", "CODE", "TIME", "GRID", "TILE", "SCORE", "WIN", "WINNING", "HOME", "LOVE", "BOOK", "FAST", "FIRE", "WATER", "EARTH", "WIND", "SUN", "MOON", "LIGHT", "DARK", "AT", "IN", "ON", "TO", "IT", "IS", "AN", "AS", "OF", "OR", "GO", "UP", "NO", "SO", "WE", "ME", "HE", "BE", "DO", "BY"].forEach((w) => set.add(w));
  }
  cachedDict = set;
  return set;
}

export function isValidEnglishWordSync(
  word: string,
  dict?: Set<string>,
  overrides?: DictionaryOverrides
): boolean {
  const clean = word.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) return false;
  if (overrides?.blocked.has(clean)) return false;
  if (overrides?.allowed.has(clean)) return true;
  if (DEFAULT_BLOCKLIST.has(clean)) return false;
  if (clean.length === 1) return clean === "A" || clean === "I";
  const d = dict ?? getServerDictionary();
  return d.has(clean);
}

export async function validateEnglishWord(
  word: string,
  overrides?: DictionaryOverrides
): Promise<boolean> {
  const clean = word.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) return false;
  if (overrides?.blocked.has(clean)) return false;
  if (overrides?.allowed.has(clean)) return true;
  if (DEFAULT_BLOCKLIST.has(clean)) return false;
  if (clean.length === 1) return clean === "A" || clean === "I";

  const dict = getServerDictionary();
  if (dict.has(clean)) return true;

  if (process.env.ENABLE_ONLINE_DICTIONARY_FALLBACK !== "true") return false;
  if (onlineCache.has(clean)) return onlineCache.get(clean) === true;

  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`,
      { signal: AbortSignal.timeout(2500) }
    );
    const ok = res.ok;
    onlineCache.set(clean, ok);
    return ok;
  } catch {
    return false;
  }
}
