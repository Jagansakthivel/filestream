import type { Env } from "../env.js";
import { AppError } from "../utils/errors.js";

const DEV_DEFAULT_ORIGINS = [
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

export function getAllowedOrigins(env: Env): Set<string> {
  const configured = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (env.ENVIRONMENT === "development" && configured.length === 0) {
    return new Set(DEV_DEFAULT_ORIGINS);
  }
  return new Set(configured);
}

export function isOriginAllowed(origin: string | null, env: Env): boolean {
  if (!origin) {
    // Allow non-browser CLI/test requests in development/test only when Origin header is absent,
    // or require Origin in production.
    return env.ENVIRONMENT !== "production";
  }
  const allowed = getAllowedOrigins(env);
  return allowed.has(origin);
}

export function buildCorsHeaders(
  origin: string | null,
  env: Env
): Record<string, string> {
  if (origin && isOriginAllowed(origin, env)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }
  return {
    Vary: "Origin",
  };
}

export function assertValidOrigin(request: Request, env: Env): void {
  const origin = request.headers.get("Origin");
  if (!isOriginAllowed(origin, env)) {
    throw new AppError(403, "ORIGIN_NOT_ALLOWED", "Origin is not allowed");
  }
}

export function assertWebSocketOrigin(request: Request, env: Env): void {
  const origin = request.headers.get("Origin");
  if (!isOriginAllowed(origin, env)) {
    throw new AppError(
      403,
      "ORIGIN_NOT_ALLOWED",
      "WebSocket origin is not allowed"
    );
  }
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}
