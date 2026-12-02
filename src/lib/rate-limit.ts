import "server-only";

interface RateBucket {
  count: number;
  resetAtMs: number;
}

const MAX_BUCKET_ENTRIES = 5000;

declare global {
  var __kjhsRateBuckets: Map<string, RateBucket> | undefined;
}

function getStore(): Map<string, RateBucket> {
  if (!globalThis.__kjhsRateBuckets) {
    globalThis.__kjhsRateBuckets = new Map<string, RateBucket>();
  }
  return globalThis.__kjhsRateBuckets;
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "unknown";
}

export function checkSlidingWindowRateLimit(params: {
  key: string;
  maxRequests: number;
  windowMs: number;
}): { allowed: boolean; retryAfterSeconds: number } {
  const store = getStore();
  const now = Date.now();

  if (store.size > MAX_BUCKET_ENTRIES) {
    for (const [k, bucket] of store.entries()) {
      if (bucket.resetAtMs <= now) {
        store.delete(k);
      }
    }
  }

  const existing = store.get(params.key);
  if (!existing || existing.resetAtMs <= now) {
    store.set(params.key, {
      count: 1,
      resetAtMs: now + params.windowMs,
    });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (existing.count >= params.maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}
