/**
 * SQLite-backed fixed-window rate limiter with optional lockout support.
 */

export interface RateLimitConfig {
  limit: number;
  windowMs: number;
  blockDurationMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function ensureRateLimitTable(sql: SqlStorage): void {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      window_start INTEGER NOT NULL,
      blocked_until INTEGER NOT NULL DEFAULT 0
    )
  `);
}

export function checkRateLimit(
  sql: SqlStorage,
  key: string,
  config: RateLimitConfig,
  now = Date.now()
): RateLimitResult {
  ensureRateLimitTable(sql);

  const rows = sql
    .exec<{
      count: number;
      window_start: number;
      blocked_until: number;
    }>(
      `SELECT count, window_start, blocked_until FROM rate_limits WHERE key = ?`,
      key
    )
    .toArray();

  const existing = rows[0];

  if (existing && existing.blocked_until > now) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil((existing.blocked_until - now) / 1000),
    };
  }

  if (!existing || now - existing.window_start >= config.windowMs) {
    sql.exec(
      `INSERT OR REPLACE INTO rate_limits (key, count, window_start, blocked_until) VALUES (?, 1, ?, 0)`,
      key,
      now
    );
    return {
      allowed: true,
      remaining: Math.max(0, config.limit - 1),
      retryAfterSeconds: 0,
    };
  }

  const nextCount = existing.count + 1;
  if (nextCount > config.limit) {
    const blockedUntil = config.blockDurationMs
      ? now + config.blockDurationMs
      : existing.window_start + config.windowMs;
    sql.exec(
      `UPDATE rate_limits SET count = ?, blocked_until = ? WHERE key = ?`,
      nextCount,
      blockedUntil,
      key
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
    };
  }

  sql.exec(`UPDATE rate_limits SET count = ? WHERE key = ?`, nextCount, key);
  return {
    allowed: true,
    remaining: Math.max(0, config.limit - nextCount),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimit(sql: SqlStorage, key: string): void {
  ensureRateLimitTable(sql);
  sql.exec(`DELETE FROM rate_limits WHERE key = ?`, key);
}

export function pruneExpiredRateLimits(
  sql: SqlStorage,
  maxAgeMs = 24 * 60 * 60 * 1000,
  now = Date.now()
): void {
  ensureRateLimitTable(sql);
  sql.exec(
    `DELETE FROM rate_limits WHERE blocked_until <= ? AND window_start <= ?`,
    now,
    now - maxAgeMs
  );
}
