import {
  MediaControlMessageSchema,
  type MediaControlMessage,
} from "@filestream/protocol/media";

/**
 * Validates incoming casting/playback control messages and enforces
 * monotonic command sequence ordering & idempotent duplicate rejection.
 */
export class CommandOrderingGuard {
  private readonly seenSeqBySession = new Map<string, number>();

  /**
   * Returns "accept" if the sequence number is strictly newer than the last
   * processed seq for this session, "duplicate" if equal, or "stale" if older.
   */
  check(
    castSessionId: string,
    seq: number
  ): "accept" | "duplicate" | "stale" {
    const prev = this.seenSeqBySession.get(castSessionId);
    if (prev === undefined) {
      this.seenSeqBySession.set(castSessionId, seq);
      return "accept";
    }
    if (seq === prev) {
      return "duplicate";
    }
    if (seq < prev) {
      return "stale";
    }
    this.seenSeqBySession.set(castSessionId, seq);
    return "accept";
  }

  clearSession(castSessionId: string): void {
    this.seenSeqBySession.delete(castSessionId);
  }

  reset(): void {
    this.seenSeqBySession.clear();
  }
}

export function generateCastSessionId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return (
    "cast_" +
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

export function parseCastControlMessage(
  raw: unknown
): MediaControlMessage | null {
  const res = MediaControlMessageSchema.safeParse(raw);
  return res.success ? res.data : null;
}

export function isCastMessage(msg: MediaControlMessage): boolean {
  return msg.type.startsWith("playback:");
}
