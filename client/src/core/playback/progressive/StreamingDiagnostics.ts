export interface StreamingDiagnosticsSnapshot {
  playbackMode: "none" | "progressive-mse" | "blob-fallback";
  state: string;
  timeToMetadataMs: number | null;
  timeToFirstFrameMs: number | null;
  timeToFirstPlaybackMs: number | null;
  bytesReceivedAtFirstPlayback: number | null;
  sourceFileSize: number;
  sourceBytesReceived: number;
  bufferAheadSec: number;
  bufferedRanges: Array<{ start: number; end: number }>;
  pendingSegmentBytes: number;
  activeRangeRequests: number;
  rebufferCount: number;
  totalRebufferDurationMs: number;
  playbackThroughputBytesPerSec: number | null;
  droppedVideoFrames: number | null;
  lastWorkerProcessingMs: number | null;
  codecs: string[];
}

export class StreamingDiagnosticsTracker {
  private sessionStartMs = performance.now();
  private timeToMetadataMs: number | null = null;
  private timeToFirstFrameMs: number | null = null;
  private timeToFirstPlaybackMs: number | null = null;
  private bytesReceivedAtFirstPlayback: number | null = null;
  private sourceFileSize = 0;
  private sourceBytesReceived = 0;
  private rebufferCount = 0;
  private rebufferStartMs: number | null = null;
  private totalRebufferDurationMs = 0;
  private lastWorkerProcessingMs: number | null = null;
  private codecs: string[] = [];

  reset(fileSize: number): void {
    this.sessionStartMs = performance.now();
    this.timeToMetadataMs = null;
    this.timeToFirstFrameMs = null;
    this.timeToFirstPlaybackMs = null;
    this.bytesReceivedAtFirstPlayback = null;
    this.sourceFileSize = fileSize;
    this.sourceBytesReceived = 0;
    this.rebufferCount = 0;
    this.rebufferStartMs = null;
    this.totalRebufferDurationMs = 0;
    this.lastWorkerProcessingMs = null;
    this.codecs = [];
  }

  recordBytesReceived(bytes: number): void {
    this.sourceBytesReceived += bytes;
  }

  recordMetadataReady(codecs: string[]): void {
    if (this.timeToMetadataMs === null) {
      this.timeToMetadataMs = performance.now() - this.sessionStartMs;
    }
    this.codecs = codecs;
  }

  recordFirstFrame(): void {
    if (this.timeToFirstFrameMs === null) {
      this.timeToFirstFrameMs = performance.now() - this.sessionStartMs;
    }
  }

  recordFirstPlayback(): void {
    if (this.timeToFirstPlaybackMs === null) {
      this.timeToFirstPlaybackMs = performance.now() - this.sessionStartMs;
      this.bytesReceivedAtFirstPlayback = this.sourceBytesReceived;
    }
  }

  recordWorkerProcessing(ms: number): void {
    this.lastWorkerProcessingMs = ms;
  }

  recordRebufferStart(): void {
    if (this.rebufferStartMs === null) {
      this.rebufferCount += 1;
      this.rebufferStartMs = performance.now();
    }
  }

  recordRebufferEnd(): void {
    if (this.rebufferStartMs !== null) {
      this.totalRebufferDurationMs += performance.now() - this.rebufferStartMs;
      this.rebufferStartMs = null;
    }
  }

  getSnapshot(opts: {
    playbackMode: "none" | "progressive-mse" | "blob-fallback";
    state: string;
    bufferAheadSec: number;
    bufferedRanges: Array<{ start: number; end: number }>;
    pendingSegmentBytes: number;
    activeRangeRequests: number;
    videoEl: HTMLVideoElement | null;
  }): StreamingDiagnosticsSnapshot {
    const elapsedSec = Math.max(
      0.001,
      (performance.now() - this.sessionStartMs) / 1000
    );
    const quality =
      opts.videoEl && typeof opts.videoEl.getVideoPlaybackQuality === "function"
        ? opts.videoEl.getVideoPlaybackQuality()
        : null;

    return {
      playbackMode: opts.playbackMode,
      state: opts.state,
      timeToMetadataMs: this.timeToMetadataMs,
      timeToFirstFrameMs: this.timeToFirstFrameMs,
      timeToFirstPlaybackMs: this.timeToFirstPlaybackMs,
      bytesReceivedAtFirstPlayback: this.bytesReceivedAtFirstPlayback,
      sourceFileSize: this.sourceFileSize,
      sourceBytesReceived: this.sourceBytesReceived,
      bufferAheadSec: opts.bufferAheadSec,
      bufferedRanges: opts.bufferedRanges,
      pendingSegmentBytes: opts.pendingSegmentBytes,
      activeRangeRequests: opts.activeRangeRequests,
      rebufferCount: this.rebufferCount,
      totalRebufferDurationMs: this.totalRebufferDurationMs,
      playbackThroughputBytesPerSec: this.sourceBytesReceived / elapsedSec,
      droppedVideoFrames: quality ? quality.droppedVideoFrames : null,
      lastWorkerProcessingMs: this.lastWorkerProcessingMs,
      codecs: this.codecs,
    };
  }
}
