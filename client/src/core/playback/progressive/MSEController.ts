import { TypedEventEmitter } from "../../../utils/events.js";
import type { ObjectUrlRegistry } from "../../../utils/objectUrls.js";
import { SourceBufferQueue } from "./SourceBufferQueue.js";

export type MSEControllerEvents = {
  quotaExceeded: { trackId: number; pendingBytes: number };
  error: Error;
};

/**
 * Manages MediaSource lifecycle, per-track SourceBuffer creation,
 * initialization/media segment appending, eviction, and endOfStream.
 */
export class MSEController extends TypedEventEmitter<MSEControllerEvents> {
  private mediaSource: MediaSource | null = null;
  private objectUrl: string | null = null;
  private readonly queues = new Map<number, SourceBufferQueue>();
  private openPromise: Promise<void> | null = null;

  constructor(private readonly urlRegistry: ObjectUrlRegistry) {
    super();
  }

  static isTypeSupported(mimeType: string): boolean {
    return (
      typeof window !== "undefined" &&
      typeof window.MediaSource === "function" &&
      window.MediaSource.isTypeSupported(mimeType)
    );
  }

  get totalPendingBytes(): number {
    let sum = 0;
    for (const q of this.queues.values()) {
      sum += q.pendingBytes;
    }
    return sum;
  }

  get isOpen(): boolean {
    return this.mediaSource?.readyState === "open";
  }

  attach(videoEl: HTMLVideoElement): Promise<void> {
    this.destroy();
    const ms = new MediaSource();
    this.mediaSource = ms;
    this.objectUrl = this.urlRegistry.create(ms as unknown as Blob);

    this.openPromise = new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ms.removeEventListener("sourceopen", onOpen);
        resolve();
      };
      const onError = () => {
        reject(new Error("MediaSource failed to open"));
      };
      ms.addEventListener("sourceopen", onOpen);
      ms.addEventListener("error", onError, { once: true });
    });

    videoEl.src = this.objectUrl;
    return this.openPromise;
  }

  setDuration(durationSec: number): void {
    if (
      this.mediaSource &&
      this.mediaSource.readyState === "open" &&
      Number.isFinite(durationSec) &&
      durationSec > 0
    ) {
      try {
        this.mediaSource.duration = durationSec;
      } catch {
        // Ignore if SourceBuffer is updating
      }
    }
  }

  addTrack(trackId: number, mimeType: string): void {
    if (!this.mediaSource || this.mediaSource.readyState !== "open") {
      throw new Error("MediaSource is not open");
    }
    if (!MSEController.isTypeSupported(mimeType)) {
      throw new Error(`Unsupported MSE MIME type: ${mimeType}`);
    }
    if (this.queues.has(trackId)) return;

    const sb = this.mediaSource.addSourceBuffer(mimeType);
    const queue = new SourceBufferQueue(sb);
    queue.on("quotaExceeded", ({ pendingBytes }) => {
      this.emit("quotaExceeded", { trackId, pendingBytes });
    });
    queue.on("error", (err) => this.emit("error", err));
    this.queues.set(trackId, queue);
  }

  appendSegment(trackId: number, buffer: ArrayBuffer): Promise<void> {
    const q = this.queues.get(trackId);
    if (!q) {
      return Promise.reject(new Error(`No SourceBuffer for track ${trackId}`));
    }
    return q.append(buffer);
  }

  async evictBefore(cutoffSec: number): Promise<void> {
    if (cutoffSec <= 0) return;
    for (const q of this.queues.values()) {
      const ranges = q.buffered;
      if (ranges.length > 0) {
        const start = ranges.start(0);
        if (cutoffSec > start + 0.5) {
          await q.remove(start, cutoffSec, true);
        }
      }
    }
  }

  clearPendingAll(): void {
    for (const q of this.queues.values()) {
      q.clearPending();
    }
  }

  async removeAllRanges(): Promise<void> {
    this.clearPendingAll();
    for (const q of this.queues.values()) {
      const ranges = q.buffered;
      if (ranges.length > 0) {
        const start = ranges.start(0);
        const end = ranges.end(ranges.length - 1);
        if (end > start) {
          await q.remove(start, end, true);
        }
      }
    }
  }

  async endOfStream(): Promise<void> {
    if (!this.mediaSource || this.mediaSource.readyState !== "open") return;
    // Wait for all queues to become idle before calling endOfStream()
    for (const q of this.queues.values()) {
      if (q.isBusy) {
        await new Promise<void>((resolve) => {
          const unsub = q.on("idle", () => {
            unsub();
            resolve();
          });
        });
      }
    }
    if (this.mediaSource?.readyState === "open") {
      try {
        this.mediaSource.endOfStream();
      } catch {
        // ignore
      }
    }
  }

  destroy(): void {
    for (const q of this.queues.values()) {
      q.destroy();
    }
    this.queues.clear();

    if (this.mediaSource && this.mediaSource.readyState === "open") {
      try {
        this.mediaSource.endOfStream();
      } catch {
        // ignore
      }
    }
    this.mediaSource = null;

    if (this.objectUrl) {
      this.urlRegistry.revoke(this.objectUrl);
      this.objectUrl = null;
    }
    this.openPromise = null;
  }
}
