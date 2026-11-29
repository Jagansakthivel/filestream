export interface CastDiagnosticsSnapshot {
  castSessionId: string | null;
  castRequestLatencyMs: number | null;
  destinationPreparationMs: number | null;
  timeToFirstDecodedFrameMs: number | null;
  handoffCompletionLatencyMs: number | null;
  requestedPositionSec: number | null;
  actualDestinationPositionSec: number | null;
  positionDifferenceSec: number | null;
  bytesTransferredDuringPrep: number;
  failedCommands: number;
  cancelledSessions: number;
  reconnectionEvents: number;
  acksSent: number;
  acksReceived: number;
}

export class CastDiagnosticsTracker {
  private castSessionId: string | null = null;
  private requestSentMs: number | null = null;
  private acceptedMs: number | null = null;
  private prepStartMs: number | null = null;
  private castRequestLatencyMs: number | null = null;
  private destinationPreparationMs: number | null = null;
  private timeToFirstDecodedFrameMs: number | null = null;
  private handoffCompletionLatencyMs: number | null = null;
  private requestedPositionSec: number | null = null;
  private actualDestinationPositionSec: number | null = null;
  private bytesAtPrepStart = 0;
  private bytesTransferredDuringPrep = 0;
  private failedCommands = 0;
  private cancelledSessions = 0;
  private reconnectionEvents = 0;
  private acksSent = 0;
  private acksReceived = 0;

  beginRequest(
    castSessionId: string,
    requestedPositionSec: number,
    currentTotalBytes: number
  ): void {
    this.castSessionId = castSessionId;
    this.requestSentMs = performance.now();
    this.acceptedMs = null;
    this.prepStartMs = null;
    this.castRequestLatencyMs = null;
    this.destinationPreparationMs = null;
    this.timeToFirstDecodedFrameMs = null;
    this.handoffCompletionLatencyMs = null;
    this.requestedPositionSec = requestedPositionSec;
    this.actualDestinationPositionSec = null;
    this.bytesAtPrepStart = currentTotalBytes;
    this.bytesTransferredDuringPrep = 0;
  }

  recordAccepted(): void {
    if (this.requestSentMs !== null && this.castRequestLatencyMs === null) {
      const now = performance.now();
      this.acceptedMs = now;
      this.castRequestLatencyMs = now - this.requestSentMs;
    }
  }

  beginDestinationPrep(
    castSessionId: string,
    requestedPositionSec: number,
    currentTotalBytes: number
  ): void {
    this.castSessionId = castSessionId;
    this.prepStartMs = performance.now();
    this.destinationPreparationMs = null;
    this.timeToFirstDecodedFrameMs = null;
    this.requestedPositionSec = requestedPositionSec;
    this.bytesAtPrepStart = currentTotalBytes;
    this.bytesTransferredDuringPrep = 0;
  }

  recordFirstDecodedFrame(): void {
    if (this.prepStartMs !== null && this.timeToFirstDecodedFrameMs === null) {
      this.timeToFirstDecodedFrameMs = performance.now() - this.prepStartMs;
    }
  }

  recordDestinationReady(
    actualPositionSec: number,
    currentTotalBytes: number,
    reportedBytes?: number
  ): void {
    if (this.prepStartMs !== null) {
      this.destinationPreparationMs = performance.now() - this.prepStartMs;
    } else if (this.acceptedMs !== null) {
      this.destinationPreparationMs = performance.now() - this.acceptedMs;
    }
    this.actualDestinationPositionSec = actualPositionSec;
    if (typeof reportedBytes === "number" && reportedBytes >= 0) {
      this.bytesTransferredDuringPrep = reportedBytes;
    } else {
      this.bytesTransferredDuringPrep = Math.max(
        0,
        currentTotalBytes - this.bytesAtPrepStart
      );
    }
  }

  recordHandoffCommitted(actualPositionSec?: number): void {
    if (this.requestSentMs !== null) {
      this.handoffCompletionLatencyMs = performance.now() - this.requestSentMs;
    }
    if (typeof actualPositionSec === "number") {
      this.actualDestinationPositionSec = actualPositionSec;
    }
  }

  updateActualPosition(actualPositionSec: number): void {
    this.actualDestinationPositionSec = actualPositionSec;
  }

  recordFailedCommand(): void {
    this.failedCommands += 1;
  }

  recordCancelledSession(): void {
    this.cancelledSessions += 1;
  }

  recordReconnection(): void {
    this.reconnectionEvents += 1;
  }

  recordAckSent(): void {
    this.acksSent += 1;
  }

  recordAckReceived(): void {
    this.acksReceived += 1;
  }

  getSnapshot(): CastDiagnosticsSnapshot {
    const positionDifferenceSec =
      this.requestedPositionSec !== null &&
      this.actualDestinationPositionSec !== null
        ? Math.abs(
            this.actualDestinationPositionSec - this.requestedPositionSec
          )
        : null;

    return {
      castSessionId: this.castSessionId,
      castRequestLatencyMs: this.castRequestLatencyMs,
      destinationPreparationMs: this.destinationPreparationMs,
      timeToFirstDecodedFrameMs: this.timeToFirstDecodedFrameMs,
      handoffCompletionLatencyMs: this.handoffCompletionLatencyMs,
      requestedPositionSec: this.requestedPositionSec,
      actualDestinationPositionSec: this.actualDestinationPositionSec,
      positionDifferenceSec,
      bytesTransferredDuringPrep: this.bytesTransferredDuringPrep,
      failedCommands: this.failedCommands,
      cancelledSessions: this.cancelledSessions,
      reconnectionEvents: this.reconnectionEvents,
      acksSent: this.acksSent,
      acksReceived: this.acksReceived,
    };
  }
}
