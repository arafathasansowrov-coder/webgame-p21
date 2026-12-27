import "server-only";
// Redis uses one Lua script so INCR and TTL repair are atomic.
// Without Upstash, this is only a single-instance memory fallback; it is not shared
// across Vercel serverless instances and must not be treated as distributed protection.
const localBuckets = new Map<string, { count: number; resetAt: number }>();
const ATOMIC_INCREMENT_SCRIPT = `local n = redis.call('INCR', KEYS[1]); if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return n`;

export async function checkRateLimit(
  key: string,
  limit = 60,
  windowSeconds = 60
): Promise<{ allowed: boolean; remaining: number }> {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (upstashUrl && upstashToken) {
    try {
      const redisKey = `rl:${key}`;
      const path = [
        "eval", encodeURIComponent(ATOMIC_INCREMENT_SCRIPT), "1",
        encodeURIComponent(redisKey), String(windowSeconds),
      ].join("/");
      const res = await fetch(`${upstashUrl.replace(/\/$/, "")}/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${upstashToken}` },
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) throw new Error(`Upstash returned ${res.status}`);
      const data = (await res.json()) as { result?: number };
      const count = Number(data.result ?? 1);
      return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
    } catch {
      // Redis outage: degrade to per-instance memory, with reduced guarantees.
    }
  }

  const now = Date.now();
  const existing = localBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    localBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: limit - 1 };
  }
  existing.count += 1;
  return { allowed: existing.count <= limit, remaining: Math.max(0, limit - existing.count) };
}
