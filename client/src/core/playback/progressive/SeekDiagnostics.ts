export interface SeekDiagnosticsSnapshot {
  requestedSeekTimeSec: number | null;
  chosenRapTimeSec: number | null;
  actualResumedTimeSec: number | null;
  firstRequestedOffset: number | null;
  seekLatencyMs: number | null;
  timeToFirstFrameAfterSeekMs: number | null;
  bytesTransferredBeforeSeek: number;
  bytesTransferredForSeek: number;
  totalTransportBytes: number;
  uniqueSourceBytes: number;
  reseekBytes: number;
  duplicateSourceBytes: number;
  cancelledBytes: number;
  protocolOverheadBytes: number;
  cancelledRequests: number;
  staleResponsesDiscarded: number;
  seekCount: number;
}

export class SeekDiagnosticsTracker {
  private requestedSeekTimeSec: number | null = null;
  private chosenRapTimeSec: number | null = null;
  private actualResumedTimeSec: number | null = null;
  private firstRequestedOffset: number | null = null;
  private seekStartMs: number | null = null;
  private seekLatencyMs: number | null = null;
  private timeToFirstFrameAfterSeekMs: number | null = null;
  private bytesTransferredBeforeSeek = 0;
  private bytesTransferredForSeek = 0;
  private cancelledRequests = 0;
  private staleResponsesDiscarded = 0;
  private seekCount = 0;

  beginSeek(
    requestedTimeSec: number,
    rapTimeSec: number | null,
    totalBytesBeforeSeek = 0
  ): void {
    this.seekCount += 1;
    this.requestedSeekTimeSec = requestedTimeSec;
    this.chosenRapTimeSec = rapTimeSec;
    this.actualResumedTimeSec = null;
    this.firstRequestedOffset = null;
    this.seekStartMs = performance.now();
    this.seekLatencyMs = null;
    this.timeToFirstFrameAfterSeekMs = null;
    this.bytesTransferredBeforeSeek = totalBytesBeforeSeek;
    this.bytesTransferredForSeek = 0;
  }

  updateRapAndOffset(rapTimeSec: number, offset: number): void {
    this.chosenRapTimeSec = rapTimeSec;
    if (this.firstRequestedOffset === null) {
      this.firstRequestedOffset = offset;
    }
  }

  recordSeekBytes(bytes: number): void {
    if (this.seekStartMs !== null && this.seekLatencyMs === null) {
      this.bytesTransferredForSeek += bytes;
    }
  }

  recordCancelledRequest(): void {
    this.cancelledRequests += 1;
  }

  recordStaleDiscarded(): void {
    this.staleResponsesDiscarded += 1;
  }

  recordSeekFirstFrame(): void {
    if (this.seekStartMs !== null && this.timeToFirstFrameAfterSeekMs === null) {
      this.timeToFirstFrameAfterSeekMs = performance.now() - this.seekStartMs;
    }
  }

  recordSeekResumed(actualTimeSec: number): void {
    if (this.seekStartMs !== null && this.seekLatencyMs === null) {
      this.seekLatencyMs = performance.now() - this.seekStartMs;
      this.actualResumedTimeSec = actualTimeSec;
    }
  }

  reset(): void {
    this.requestedSeekTimeSec = null;
    this.chosenRapTimeSec = null;
    this.actualResumedTimeSec = null;
    this.firstRequestedOffset = null;
    this.seekStartMs = null;
    this.seekLatencyMs = null;
    this.timeToFirstFrameAfterSeekMs = null;
    this.bytesTransferredBeforeSeek = 0;
    this.bytesTransferredForSeek = 0;
    this.cancelledRequests = 0;
    this.staleResponsesDiscarded = 0;
    this.seekCount = 0;
  }

  getSnapshot(accounting: {
    totalTransportBytes: number;
    uniqueSourceBytes: number;
    reseekBytes: number;
    duplicateSourceBytes: number;
    cancelledBytes: number;
    protocolOverheadBytes: number;
  }): SeekDiagnosticsSnapshot {
    return {
      requestedSeekTimeSec: this.requestedSeekTimeSec,
      chosenRapTimeSec: this.chosenRapTimeSec,
      actualResumedTimeSec: this.actualResumedTimeSec,
      firstRequestedOffset: this.firstRequestedOffset,
      seekLatencyMs: this.seekLatencyMs,
      timeToFirstFrameAfterSeekMs: this.timeToFirstFrameAfterSeekMs,
      bytesTransferredBeforeSeek: this.bytesTransferredBeforeSeek,
      bytesTransferredForSeek: this.bytesTransferredForSeek,
      totalTransportBytes: accounting.totalTransportBytes,
      uniqueSourceBytes: accounting.uniqueSourceBytes,
      reseekBytes: accounting.reseekBytes,
      duplicateSourceBytes: accounting.duplicateSourceBytes,
      cancelledBytes: accounting.cancelledBytes,
      protocolOverheadBytes: accounting.protocolOverheadBytes,
      cancelledRequests: this.cancelledRequests,
      staleResponsesDiscarded: this.staleResponsesDiscarded,
      seekCount: this.seekCount,
    };
  }
}
