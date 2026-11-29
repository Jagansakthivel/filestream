/**
 * Safe structured logger.
 * NEVER log SDP bodies, ICE candidates, authentication tokens, PINs, or media metadata.
 */

type LogLevel = "info" | "warn" | "error";

const REDACTED_KEYS = new Set([
  "pin",
  "qrtoken",
  "hostsessiontoken",
  "peersessiontoken",
  "sessiontoken",
  "wsticket",
  "ticket",
  "token",
  "authorization",
  "sdp",
  "candidate",
  "filename",
]);

function sanitizeMeta(
  meta?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else if (typeof value === "object" && value !== null) {
      out[key] = "[OBJECT]";
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function logEvent(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };
  if (level === "error") {
    console.error(JSON.stringify(entry));
  } else if (level === "warn") {
    console.warn(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}
