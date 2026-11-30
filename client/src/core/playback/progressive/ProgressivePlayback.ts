import type { MediaItem } from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../../utils/events.js";
import type { ObjectUrlRegistry } from "../../../utils/objectUrls.js";
import type { RangeRequestManager } from "../../transport/RangeRequestManager.js";
import {
  BufferManager,
  computeBufferAheadSec,
  computeBufferedRanges,
  DEFAULT_BUFFER_TARGETS,
  type BufferTargets,
} from "./BufferManager.js";
import { MP4Demuxer } from "./MP4Demuxer.js";
import { MSEController } from "./MSEController.js";
import { PlaybackGeneration } from "./PlaybackGeneration.js";
import type {
  PlaybackSessionSnapshot,
  ProgressivePlaybackState,
} from "./PlaybackSession.js";
import { SeekController } from "./SeekController.js";
import {
  SeekDiagnosticsTracker,
  type SeekDiagnosticsSnapshot,
} from "./SeekDiagnostics.js";
import { SeekRangePlanner } from "./SeekRangePlanner.js";
import {
  StreamingDiagnosticsTracker,
  type StreamingDiagnosticsSnapshot,
} from "./StreamingDiagnostics.js";

export type ProgressivePlaybackEvents = {
  stateChange: PlaybackSessionSnapshot;
};

/**
 * Genuine bounded-memory progressive MP4 playback over WebRTC DataChannels
 * with keyframe-aligned random-access seeking and generation-based cancellation.
 */
export class ProgressivePlayback extends TypedEventEmitter<ProgressivePlaybackEvents> {
  private readonly demuxer = new MP4Demuxer();
  private readonly mse: MSEController;
  private readonly bufferManager: BufferManager;
  private readonly diagnostics = new StreamingDiagnosticsTracker();
  private readonly seekDiagnostics = new SeekDiagnosticsTracker();
  private readonly seekGen = new PlaybackGeneration();
  private readonly seekController: SeekController;
  private planner: SeekRangePlanner | null = null;
  private videoEl: HTMLVideoElement | null = null;

  private state: ProgressivePlaybackState = "idle";
  private mediaItem: MediaItem | null = null;
  private activeStreamIds = new Set<number>();
  private generation = 0;
  private fetchingRange = false;
  private eofReached = false;
  private workerPaused = false;
  private autoplayBlocked = false;
  private lastError: string | null = null;
  private knownDurationSec = 0;
  private pendingSeekTargetSec: number | null = null;
  private awaitingSeekReady = false;
  private suppressSeekingUntilMs = 0;
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: Array<() => void> = [];
  private videoBindAbort: AbortController | null = null;
  private workerSeekGeneration = 0;
  private evictionPending = false;
  private pendingNeedRange: { offset: number; length: number } | null = null;

  constructor(
    private readonly rangeManager: RangeRequestManager,
    urlRegistry: ObjectUrlRegistry,
    targets: BufferTargets = DEFAULT_BUFFER_TARGETS
  ) {
    super();
    this.mse = new MSEController(urlRegistry);
    this.bufferManager = new BufferManager(targets);
    this.seekController = new SeekController((t) => this.executeSeek(t));
    this.wireEvents();
  }

  get currentState(): ProgressivePlaybackState {
    return this.state;
  }

  getSnapshot(): PlaybackSessionSnapshot {
    const v = this.videoEl;
    const buffered = v ? v.buffered : null;
    const currentTime = v?.currentTime ?? 0;
    return {
      mediaId: this.mediaItem?.id ?? null,
      state: this.state,
      currentTimeSec: currentTime,
      durationSec:
        v && Number.isFinite(v.duration) ? v.duration : null,
      bufferedRanges: buffered ? computeBufferedRanges(buffered) : [],
      bufferAheadSec: buffered ? computeBufferAheadSec(currentTime, buffered) : 0,
      volume: v?.volume ?? 1,
      muted: v?.muted ?? false,
      playbackRate: v?.playbackRate ?? 1,
      autoplayBlocked: this.autoplayBlocked,
      error: this.lastError,
    };
  }

  getDiagnostics(): StreamingDiagnosticsSnapshot {
    const v = this.videoEl;
    const buffered = v ? v.buffered : null;
    const currentTime = v?.currentTime ?? 0;
    return this.diagnostics.getSnapshot({
      playbackMode: this.mediaItem ? "progressive-mse" : "none",
      state: this.state,
      bufferAheadSec: buffered ? computeBufferAheadSec(currentTime, buffered) : 0,
      bufferedRanges: buffered ? computeBufferedRanges(buffered) : [],
      pendingSegmentBytes: this.mse.totalPendingBytes,
      activeRangeRequests: this.activeStreamIds.size,
      videoEl: v,
    });
  }

  getSeekDiagnostics(): SeekDiagnosticsSnapshot {
    return this.seekDiagnostics.getSnapshot({
      totalTransportBytes: this.planner?.totalTransportBytes ?? 0,
      uniqueSourceBytes: this.planner?.uniqueSourceBytes ?? 0,
      reseekBytes: this.planner?.reseekBytes ?? 0,
      duplicateSourceBytes: this.planner?.duplicateSourceBytes ?? 0,
      cancelledBytes: this.planner?.cancelledBytes ?? 0,
      protocolOverheadBytes: this.planner?.protocolOverheadBytes ?? 0,
    });
  }

  bindVideoElement(videoEl: HTMLVideoElement): void {
    if (this.videoBindAbort) {
      this.videoBindAbort.abort();
    }
    const abort = new AbortController();
    this.videoBindAbort = abort;
    const opts = { signal: abort.signal };

    this.videoEl = videoEl;
    videoEl.addEventListener("loadeddata", () => {
      if (this.mediaItem) this.diagnostics.recordFirstFrame();
    }, opts);
    videoEl.addEventListener("playing", () => {
      if (!this.mediaItem) return;
      this.diagnostics.recordFirstPlayback();
      this.diagnostics.recordRebufferEnd();
      this.seekDiagnostics.recordSeekResumed(videoEl.currentTime);
      this.setState("playing");
    }, opts);
    videoEl.addEventListener("pause", () => {
      if (!this.mediaItem) return;
      if (
        this.state !== "ended" &&
        this.state !== "error" &&
        this.state !== "idle" &&
        this.state !== "seeking"
      ) {
        this.setState("paused");
      }
    }, opts);
    videoEl.addEventListener("waiting", () => {
      if (this.mediaItem && (this.state === "playing" || this.state === "buffering")) {
        this.diagnostics.recordRebufferStart();
        this.setState("stalled");
        void this.pumpBufferDemand();
      }
    }, opts);
    videoEl.addEventListener("seeking", () => {
      if (
        !this.mediaItem ||
        this.state === "seeking" ||
        performance.now() < this.suppressSeekingUntilMs
      ) {
        return;
      }
      this.executeSeek(videoEl.currentTime);
    }, opts);
    videoEl.addEventListener("seeked", () => {
      if (this.mediaItem && this.state === "seeking") {
        this.seekDiagnostics.recordSeekFirstFrame();
      }
    }, opts);
    videoEl.addEventListener("ended", () => {
      if (this.mediaItem) {
        this.diagnostics.recordRebufferEnd();
        this.setState("ended");
      }
    }, opts);
    videoEl.addEventListener("error", () => {
      if (this.mediaItem) {
        this.fail("MSE_DECODE_ERROR", "HTMLMediaElement decode error");
      }
    }, opts);
  }

  private setState(next: ProgressivePlaybackState): void {
    if (this.state !== next) {
      this.state = next;
      this.emit("stateChange", this.getSnapshot());
    }
  }

  private wireEvents(): void {
    this.unsubscribers.push(
      this.demuxer.on("needRange", ({ generation, offset, length }) => {
        if (generation !== this.generation) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        void this.fetchSpecificRange(offset, length);
      }),
      this.demuxer.on("metadataReady", (meta) => {
        if (meta.generation !== this.generation) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        void this.onMetadataReady(meta);
      }),
      this.demuxer.on("initSegments", ({ generation, segments }) => {
        if (generation !== this.generation) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        void this.onInitSegments(segments);
      }),
      this.demuxer.on("mediaSegment", (seg) => {
        if (seg.generation !== this.generation || seg.seekGeneration !== this.workerSeekGeneration || this.awaitingSeekReady) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        this.diagnostics.recordWorkerProcessing(seg.processingMs);
        void this.onMediaSegment(seg);
      }),
      this.demuxer.on("seekReady", (res) => {
        if (
          res.generation !== this.generation ||
          !this.seekGen.isCurrent(res.seekGeneration)
        ) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        void this.onSeekReady(res);
      }),
      this.demuxer.on("endOfStream", ({ generation, seekGeneration }) => {
        if (
          generation !== this.generation ||
          (seekGeneration > 0 && !this.seekGen.isCurrent(seekGeneration))
        ) {
          this.seekDiagnostics.recordStaleDiscarded();
          return;
        }
        this.eofReached = true;
        void this.mse.endOfStream();
      }),
      this.demuxer.on("error", ({ generation, code, message }) => {
        if (generation !== this.generation) return;
        this.fail(code, message);
      }),
      this.mse.on("quotaExceeded", () => {
        const v = this.videoEl;
        if (v) {
          void this.mse.evictBefore(Math.max(0, v.currentTime - 2));
        }
      }),
      this.mse.on("error", (err) => {
        this.fail("MSE_ERROR", err.message);
      })
    );
  }

  async start(item: MediaItem): Promise<void> {
    if (!this.videoEl) {
      throw new Error("Video element not bound to ProgressivePlayback");
    }
    this.cancel();

    this.mediaItem = item;
    this.lastError = null;
    this.autoplayBlocked = false;
    this.eofReached = false;
    this.workerPaused = false;
    this.fetchingRange = false;
    this.diagnostics.reset(item.size);
    this.seekDiagnostics.reset();
    this.seekGen.advance();
    this.workerSeekGeneration = 0;
    this.awaitingSeekReady = false;
    this.pendingSeekTargetSec = null;
    this.pendingNeedRange = null;
    this.planner = new SeekRangePlanner(item.size, 256 * 1024, 1024 * 1024);

    this.setState("loading-metadata");
    this.generation = this.demuxer.init(
      item.size,
      32 * 1024 * 1024,
      this.bufferManager.targets.maxPendingSegmentBytes
    );

    const initial = this.planner.planInitialRange();
    if (!initial) {
      this.fail("EMPTY_FILE", "Media file size is 0 bytes");
      return;
    }

    this.monitorTimer = setInterval(() => {
      void this.pumpBufferDemand();
    }, 100);

    await this.fetchRange(initial.offset, initial.length, initial.isLast);
  }

  private async fetchSpecificRange(offset: number, length: number): Promise<void> {
    if (!this.planner) return;
    if (this.fetchingRange) {
      this.pendingNeedRange = { offset, length };
      return;
    }
    const planned =
      this.state === "loading-metadata"
        ? this.planner.planMetadataJump(offset, length)
        : this.planner.planSeekAt(offset, length);
    if (!planned) return;
    await this.fetchRange(planned.offset, planned.length, planned.isLast);
  }

  private async fetchRange(
    offset: number,
    length: number,
    isLast: boolean
  ): Promise<void> {
    if (!this.mediaItem || !this.planner) return;
    const gen = this.generation;
    const sg = this.seekGen.id;
    const planner = this.planner;
    let streamIdForCleanup: number | null = null;
    this.fetchingRange = true;

    try {
      const { streamId, promise } = this.rangeManager.requestRange({
        mediaId: this.mediaItem.id,
        offset,
        length,
        preferredChunkSize: 32 * 1024,
      });
      streamIdForCleanup = streamId;
      this.activeStreamIds.add(streamId);

      const res = await promise;
      this.activeStreamIds.delete(streamId);

      const isStale = gen !== this.generation || !this.seekGen.isCurrent(sg);
      planner.recordReceived(offset, res.bytes.byteLength, isStale, 32 * 1024);

      if (isStale) {
        this.seekDiagnostics.recordStaleDiscarded();
        return;
      }

      this.diagnostics.recordBytesReceived(res.bytes.byteLength);
      if (this.state === "seeking") {
        this.seekDiagnostics.recordSeekBytes(res.bytes.byteLength);
      }

      const ab = res.bytes.buffer.slice(
        res.bytes.byteOffset,
        res.bytes.byteOffset + res.bytes.byteLength
      ) as ArrayBuffer;
      this.demuxer.appendRange(offset, ab, isLast);
    } catch (err) {
      if (gen !== this.generation || !this.seekGen.isCurrent(sg)) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.fail(
        "RANGE_FETCH_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      if (streamIdForCleanup !== null) this.activeStreamIds.delete(streamIdForCleanup);
      if (gen === this.generation && this.seekGen.isCurrent(sg)) {
        this.fetchingRange = false;
        const queued = this.pendingNeedRange;
        this.pendingNeedRange = null;
        if (queued) {
          void this.fetchSpecificRange(queued.offset, queued.length);
        }
      }
    }
  }

  private async onMetadataReady(meta: {
    generation: number;
    durationSec: number;
    tracks: Array<{ id: number; kind: string; mimeType: string; nbSamples: number }>;
  }): Promise<void> {
    this.setState("checking-codecs");
    const supported = meta.tracks.filter(
      (t) =>
        (t.kind === "video" || t.kind === "audio") &&
        MSEController.isTypeSupported(t.mimeType)
    );

    const hasVideo = supported.some((t) => t.kind === "video");
    if (
      supported.length === 0 ||
      (!hasVideo && meta.tracks.some((t) => t.kind === "video"))
    ) {
      this.lastError = "No MSE-compatible video/audio tracks in MP4";
      this.setState("unsupported");
      this.stopInternal(false);
      return;
    }

    this.diagnostics.recordMetadataReady(supported.map((t) => t.mimeType));
    this.knownDurationSec = meta.durationSec;
    this.setState("initializing");

    try {
      await this.mse.attach(this.videoEl!);
      if (meta.generation !== this.generation) return;

      for (const tr of supported) {
        this.mse.addTrack(tr.id, tr.mimeType);
      }
      this.mse.setDuration(meta.durationSec);

      this.setState("buffering");
      this.demuxer.configureTracks(
        supported.map((tr) => ({ id: tr.id, nbSamples: 30 }))
      );
    } catch (err) {
      this.fail(
        "MSE_INIT_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private async onInitSegments(
    segments: Array<{ trackId: number; buffer: ArrayBuffer }>
  ): Promise<void> {
    try {
      for (const seg of segments) {
        await this.mse.appendSegment(seg.trackId, seg.buffer);
      }
      if (this.knownDurationSec > 0) {
        this.mse.setDuration(this.knownDurationSec);
      }
      await this.pumpBufferDemand();
    } catch (err) {
      this.fail(
        "INIT_APPEND_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private async onMediaSegment(seg: {
    trackId: number;
    buffer: ArrayBuffer;
    isLast: boolean;
  }): Promise<void> {
    const sg = this.seekGen.id;
    try {
      await this.mse.appendSegment(seg.trackId, seg.buffer);
      if (!this.seekGen.isCurrent(sg)) return;

      if (this.videoEl) {
        if (this.state === "seeking" && this.pendingSeekTargetSec !== null) {
          const target = this.pendingSeekTargetSec;
          const buffered = this.videoEl.buffered;
          const targetBuffered = computeBufferAheadSec(target, buffered) > 0 ||
            (this.eofReached && target >= this.knownDurationSec - 0.1);
          if (targetBuffered) {
            this.suppressSeekingUntilMs = performance.now() + 500;
            this.videoEl.currentTime = target;
            this.pendingSeekTargetSec = null;
          }
        }
        const ahead = computeBufferAheadSec(
          this.videoEl.currentTime,
          this.videoEl.buffered
        );
        if (
          this.state === "buffering" &&
          (ahead >= this.bufferManager.targets.startupBufferSec || this.eofReached)
        ) {
          this.setState("ready");
        } else if (
          this.state === "seeking" &&
          !this.awaitingSeekReady &&
          this.pendingSeekTargetSec === null &&
          (ahead >= 0.5 || this.eofReached)
        ) {
          this.seekDiagnostics.recordSeekFirstFrame();
          if (this.seekController.resumeAfterSeek) {
            this.setState("buffering");
            void this.play().catch(err => this.fail("SEEK_PLAY_ERROR", err instanceof Error ? err.message : String(err)));
          } else {
            this.seekDiagnostics.recordSeekResumed(this.videoEl.currentTime);
            this.setState("paused");
          }
        } else if (
          this.state === "stalled" &&
          ahead >= this.bufferManager.targets.startupBufferSec
        ) {
          this.diagnostics.recordRebufferEnd();
          this.setState(this.videoEl.paused ? "paused" : "playing");
        }
      }
      await this.pumpBufferDemand();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.fail(
        "SEGMENT_APPEND_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private async onSeekReady(res: {
    seekGeneration: number;
    targetTimeSec: number;
    actualTimeSec: number;
    offset: number;
  }): Promise<void> {
    if (!this.planner || !this.videoEl) return;
    this.seekDiagnostics.updateRapAndOffset(res.actualTimeSec, res.offset);

    try {
      await this.mse.removeAllRanges();
      if (!this.seekGen.isCurrent(res.seekGeneration)) return;

      this.awaitingSeekReady = false;
      this.eofReached = false;
      this.workerPaused = false;
      this.fetchingRange = false;
      this.pendingSeekTargetSec = res.targetTimeSec;

      const planned = this.planner.planSeekAt(res.offset, undefined, true);
      if (planned) {
        await this.fetchRange(planned.offset, planned.length, planned.isLast);
      } else {
        this.eofReached = true;
        await this.mse.endOfStream();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.fail(
        "SEEK_ERROR",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private async pumpBufferDemand(): Promise<void> {
    if (
      !this.videoEl ||
      !this.planner ||
      !this.mediaItem ||
      this.awaitingSeekReady ||
      this.state === "idle" ||
      this.state === "loading-metadata" ||
      this.state === "checking-codecs" ||
      this.state === "initializing" ||
      this.state === "error" ||
      this.state === "unsupported"
    ) {
      return;
    }

    const decision = this.bufferManager.evaluate(
      this.pendingSeekTargetSec ?? this.videoEl.currentTime,
      this.videoEl.buffered,
      this.mse.totalPendingBytes,
      this.eofReached || this.planner.isAtEnd
    );

    if (decision.evictBeforeSec !== null && !this.evictionPending && this.state !== "seeking") {
      this.evictionPending = true;
      void this.mse.evictBefore(decision.evictBeforeSec).catch(() => {}).finally(() => { this.evictionPending = false; });
    }

    if (decision.shouldPauseWorker && !this.workerPaused) {
      this.workerPaused = true;
      this.demuxer.setBufferDemandPaused(true);
    } else if (!decision.shouldPauseWorker && this.workerPaused) {
      this.workerPaused = false;
      this.demuxer.setBufferDemandPaused(false);
    }

    if (decision.shouldFetchMore && !this.fetchingRange && !this.planner.isAtEnd) {
      const next = this.planner.planNextSequential();
      if (next) {
        await this.fetchRange(next.offset, next.length, next.isLast);
      }
    }
  }

  // --- Public Seek & Scrub API ---

  beginScrubbing(): void {
    const playing = Boolean(this.videoEl && !this.videoEl.paused);
    this.seekController.beginScrubbing(playing);
  }

  updateScrubPosition(timeSec: number): void {
    this.seekController.updateScrubPosition(timeSec);
  }

  commitScrubPosition(timeSec?: number): void {
    this.seekController.commitScrubPosition(timeSec);
  }

  cancelScrubbing(): void {
    this.seekController.cancelScrubbing();
  }

  seek(timeSec: number): void {
    if (this.videoEl) {
      this.seekController.setPlayIntent(!this.videoEl.paused);
    }
    this.executeSeek(timeSec);
  }

  private executeSeek(rawTimeSec: number): void {
    if (!this.videoEl || !this.mediaItem || !Number.isFinite(rawTimeSec)) return;
    const duration = Number.isFinite(this.videoEl.duration)
      ? this.videoEl.duration
      : Infinity;
    const targetTimeSec = Math.max(0, Math.min(rawTimeSec, duration));

    // An in-flight seek has already invalidated the demuxer; do not reuse its old buffer.
    const buffered = this.videoEl.buffered;
    for (let i = 0; !this.awaitingSeekReady && this.state !== "seeking" && i < buffered.length; i++) {
      if (
        targetTimeSec >= buffered.start(i) &&
        targetTimeSec <= buffered.end(i)
      ) {
        if (this.awaitingSeekReady) {
          this.seekGen.advance();
          this.awaitingSeekReady = false;
        }
        this.seekDiagnostics.beginSeek(
          targetTimeSec,
          targetTimeSec,
          this.planner?.totalTransportBytes ?? 0
        );
        this.suppressSeekingUntilMs = performance.now() + 300;
        this.videoEl.currentTime = targetTimeSec;
        this.seekDiagnostics.recordSeekFirstFrame();
        this.seekDiagnostics.recordSeekResumed(targetTimeSec);
        return;
      }
    }

    // 2. Unbuffered random-access seek: advance generation, cancel obsolete work
    const sg = this.seekGen.advance();
    this.workerSeekGeneration = sg;
    this.pendingNeedRange = null;
    this.pendingSeekTargetSec = targetTimeSec;
    for (const id of this.activeStreamIds) {
      this.rangeManager.cancelTransfer(id, "Superseded by seek");
      this.seekDiagnostics.recordCancelledRequest();
    }
    this.activeStreamIds.clear();
    this.fetchingRange = false;
    this.awaitingSeekReady = true;
    this.mse.clearPendingAll();

    this.seekDiagnostics.beginSeek(
      targetTimeSec,
      null,
      this.planner?.totalTransportBytes ?? 0
    );
    this.setState("seeking");
    this.demuxer.seek(targetTimeSec, sg, true);
  }

  async play(): Promise<void> {
    if (!this.videoEl) return;
    try {
      this.autoplayBlocked = false;
      await this.videoEl.play();
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        this.autoplayBlocked = true;
        this.emit("stateChange", this.getSnapshot());
        return;
      }
      throw err;
    }
  }

  pause(): void {
    this.seekController.setPlayIntent(false);
    this.videoEl?.pause();
  }

  setVolume(volume: number): void {
    if (this.videoEl) {
      this.videoEl.volume = Math.min(1, Math.max(0, volume));
    }
  }

  setMuted(muted: boolean): void {
    if (this.videoEl) {
      this.videoEl.muted = muted;
    }
  }

  setPlaybackRate(rate: number): void {
    if (this.videoEl && rate > 0 && rate <= 4) {
      this.videoEl.playbackRate = rate;
    }
  }

  cancel(): void {
    this.generation += 1;
    this.seekGen.advance();
    this.seekController.cancelScrubbing();
    this.stopInternal(true);
    this.setState("idle");
  }

  private fail(_code: string, message: string): void {
    this.lastError = message;
    this.stopInternal(false);
    this.setState("error");
  }

  private stopInternal(clearMediaItem: boolean): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    for (const id of this.activeStreamIds) {
      this.rangeManager.cancelTransfer(id, "Progressive playback stopped");
    }
    this.activeStreamIds.clear();
    this.demuxer.cancel();
    this.mse.destroy();
    if (this.videoEl) {
      this.videoEl.removeAttribute("src");
      this.videoEl.load();
    }
    if (clearMediaItem) {
      this.mediaItem = null;
    }
    this.fetchingRange = false;
    this.awaitingSeekReady = false;
    this.pendingSeekTargetSec = null;
    this.pendingNeedRange = null;
  }

  destroy(): void {
    this.cancel();
    this.seekController.destroy();
    this.demuxer.destroy();
    if (this.videoBindAbort) {
      this.videoBindAbort.abort();
      this.videoBindAbort = null;
    }
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.videoEl = null;
    this.removeAllListeners();
  }
}
