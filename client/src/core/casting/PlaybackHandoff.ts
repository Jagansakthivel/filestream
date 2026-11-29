export type HandoffPhase =
  | "idle"
  | "requesting"
  | "awaiting-approval"
  | "preparing"
  | "ready"
  | "committing"
  | "committed"
  | "rolled-back";

export interface HandoffTimeoutConfig {
  approvalTimeoutMs: number;
  preparationTimeoutMs: number;
}

export const DEFAULT_HANDOFF_TIMEOUTS: HandoffTimeoutConfig = {
  approvalTimeoutMs: 30_000,
  preparationTimeoutMs: 25_000,
};

/**
 * Coordinates the two-phase playback handoff transaction:
 * Phase 1 (Prepare): cast-request -> cast-accepted -> destination prepares & seeks -> cast-ready
 * Phase 2 (Commit):  source sends cast-commit & only then pauses local playback.
 * On any failure, timeout, or cancellation, rolls back while preserving source playback.
 */
export class PlaybackHandoff {
  private phase: HandoffPhase = "idle";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeSessionId: string | null = null;

  constructor(
    private readonly timeouts: HandoffTimeoutConfig = DEFAULT_HANDOFF_TIMEOUTS
  ) {}

  get currentPhase(): HandoffPhase {
    return this.phase;
  }

  get sessionId(): string | null {
    return this.activeSessionId;
  }

  beginRequest(
    castSessionId: string,
    onTimeout: (phase: "approval" | "preparation") => void
  ): void {
    this.clearTimer();
    this.activeSessionId = castSessionId;
    this.phase = "awaiting-approval";
    this.timer = setTimeout(() => {
      if (
        this.activeSessionId === castSessionId &&
        this.phase === "awaiting-approval"
      ) {
        this.phase = "rolled-back";
        onTimeout("approval");
      }
    }, this.timeouts.approvalTimeoutMs);
  }

  markAccepted(
    castSessionId: string,
    onTimeout: (phase: "approval" | "preparation") => void
  ): boolean {
    if (
      this.activeSessionId !== castSessionId ||
      this.phase !== "awaiting-approval"
    ) {
      return false;
    }
    this.clearTimer();
    this.phase = "preparing";
    this.timer = setTimeout(() => {
      if (this.activeSessionId === castSessionId && this.phase === "preparing") {
        this.phase = "rolled-back";
        onTimeout("preparation");
      }
    }, this.timeouts.preparationTimeoutMs);
    return true;
  }

  beginDestinationPrep(castSessionId: string): void {
    this.clearTimer();
    this.activeSessionId = castSessionId;
    this.phase = "preparing";
  }

  markReady(castSessionId: string): boolean {
    if (this.activeSessionId !== castSessionId || this.phase !== "preparing") {
      return false;
    }
    this.clearTimer();
    this.phase = "ready";
    return true;
  }

  commit(castSessionId: string): boolean {
    if (this.activeSessionId !== castSessionId || this.phase !== "ready") {
      return false;
    }
    this.clearTimer();
    this.phase = "committing";
    this.phase = "committed";
    return true;
  }

  rollback(castSessionId?: string): void {
    if (castSessionId && this.activeSessionId !== castSessionId) {
      return;
    }
    this.clearTimer();
    this.phase = "rolled-back";
  }

  reset(): void {
    this.clearTimer();
    this.activeSessionId = null;
    this.phase = "idle";
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
