import type { MediaItem } from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";
import type { ObjectUrlRegistry } from "../../utils/objectUrls.js";
import { isVideoMime } from "../media/MediaMetadata.js";
import type { RangeRequestManager } from "../transport/RangeRequestManager.js";
import { canPlayVideoMime } from "./MediaCapabilities.js";

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "ended" | "error";

export interface PlaybackSnapshot {
  mediaId: string | null;
  status: PlaybackStatus;
  positionSec: number;
  durationSec: number | null;
  objectUrl: string | null;
  error: string | null;
}

export type BlobPlaybackEvents = {
  stateChange: PlaybackSnapshot;
};

/**
 * Bounded full-file Blob playback compatibility fallback (max 64 MiB default).
 * Not progressive streaming — rejects larger files gracefully rather than
 * risking browser memory exhaustion.
 */
export class BlobPlayback extends TypedEventEmitter<BlobPlaybackEvents> {
  private currentUrl: string | null = null;
  private activeStreamId: number | null = null;
  private currentMediaId: string | null = null;
  private status: PlaybackStatus = "idle";
  private lastError: string | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private videoBindAbort: AbortController | null = null;

  constructor(
    private readonly rangeManager: RangeRequestManager,
    private readonly urlRegistry: ObjectUrlRegistry,
    private readonly maxBlobBytes: number
  ) {
    super();
  }

  getSnapshot(): PlaybackSnapshot {
    return {
      mediaId: this.currentMediaId,
      status: this.status,
      positionSec: this.videoEl?.currentTime ?? 0,
      durationSec:
        this.videoEl && Number.isFinite(this.videoEl.duration)
          ? this.videoEl.duration
          : null,
      objectUrl: this.currentUrl,
      error: this.lastError,
    };
  }

  bindVideoElement(videoEl: HTMLVideoElement): void {
    if (this.videoBindAbort) {
      this.videoBindAbort.abort();
    }
    const abort = new AbortController();
    this.videoBindAbort = abort;
    const opts = { signal: abort.signal };

    this.videoEl = videoEl;
    videoEl.addEventListener("play", () => {
      if (!this.currentUrl || videoEl.getAttribute("src") !== this.currentUrl) return;
      this.status = "playing";
      this.emit("stateChange", this.getSnapshot());
    }, opts);
    videoEl.addEventListener("pause", () => {
      if (!this.currentUrl || videoEl.getAttribute("src") !== this.currentUrl) return;
      if (this.status !== "ended") {
        this.status = "paused";
        this.emit("stateChange", this.getSnapshot());
      }
    }, opts);
    videoEl.addEventListener("ended", () => {
      if (!this.currentUrl || videoEl.getAttribute("src") !== this.currentUrl) return;
      this.status = "ended";
      this.emit("stateChange", this.getSnapshot());
    }, opts);
    videoEl.addEventListener("error", () => {
      if (!this.currentUrl || videoEl.getAttribute("src") !== this.currentUrl) return;
      this.status = "error";
      this.lastError = videoEl.error?.message || `Video playback error (code ${videoEl.error?.code ?? "unknown"})`;
      this.emit("stateChange", this.getSnapshot());
    }, opts);
  }

  async load(item: MediaItem): Promise<PlaybackSnapshot> {
    if (!isVideoMime(item.mimeType)) {
      throw new Error(`Unsupported video MIME type: ${item.mimeType}`);
    }
    if (!canPlayVideoMime(item.mimeType)) {
      throw new Error(`Browser cannot play MIME type: ${item.mimeType}`);
    }
    if (item.size <= 0 || item.size > this.maxBlobBytes) {
      throw new Error(
        `Video size (${item.size} bytes) exceeds bounded Blob playback limit (${this.maxBlobBytes} bytes)`
      );
    }

    this.cancelPending();
    this.currentMediaId = item.id;
    this.status = "loading";
    this.lastError = null;
    this.emit("stateChange", this.getSnapshot());

    const { streamId, promise } = this.rangeManager.requestRange({
      mediaId: item.id,
      offset: 0,
      length: item.size,
    });
    this.activeStreamId = streamId;

    try {
      const res = await promise;
      const blob = new Blob([new Uint8Array(res.bytes)], {
        type: item.mimeType,
      });
      const nextUrl = this.urlRegistry.create(blob);
      this.revokeCurrent();
      this.currentUrl = nextUrl;

      if (this.videoEl) {
        this.videoEl.src = nextUrl;
      }
      this.status = "paused";
      const snap = this.getSnapshot();
      this.emit("stateChange", snap);
      return snap;
    } catch (err) {
      this.status = "error";
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emit("stateChange", this.getSnapshot());
      throw err;
    } finally {
      if (this.activeStreamId === streamId) {
        this.activeStreamId = null;
      }
    }
  }

  async play(): Promise<void> {
    if (this.videoEl) {
      await this.videoEl.play();
    }
  }

  pause(): void {
    this.videoEl?.pause();
  }

  seek(positionSec: number): void {
    if (this.videoEl && Number.isFinite(positionSec) && positionSec >= 0) {
      this.videoEl.currentTime = positionSec;
    }
  }

  setVolume(volume: number): void {
    if (this.videoEl) {
      this.videoEl.volume = Math.min(1, Math.max(0, volume));
    }
  }

  cancelPending(): void {
    if (this.activeStreamId !== null) {
      this.rangeManager.cancelTransfer(this.activeStreamId, "Video load cancelled");
      this.activeStreamId = null;
    }
  }

  revokeCurrent(): void {
    if (this.videoEl && this.currentUrl && this.videoEl.getAttribute("src") === this.currentUrl) {
      this.videoEl.removeAttribute("src");
      this.videoEl.load();
    }
    if (this.currentUrl) {
      this.urlRegistry.revoke(this.currentUrl);
      this.currentUrl = null;
    }
  }

  destroy(): void {
    this.cancelPending();
    this.revokeCurrent();
    if (this.videoBindAbort) {
      this.videoBindAbort.abort();
      this.videoBindAbort = null;
    }
    this.videoEl = null;
    this.removeAllListeners();
  }
}
