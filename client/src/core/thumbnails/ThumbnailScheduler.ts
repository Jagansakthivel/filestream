import type { MediaControlMessage } from "@filestream/protocol/media";
import type { MediaRegistry } from "../media/MediaRegistry.js";
import type { ControlChannel } from "../transport/ControlChannel.js";
import type { CachedThumbnail, ThumbnailCache } from "./ThumbnailCache.js";
import type { GeneratedThumbnail, ThumbnailGenerator } from "./ThumbnailGenerator.js";

export type ThumbnailPriority = "high" | "normal" | "low";

interface QueuedLocalTask {
  mediaId: string;
  priority: ThumbnailPriority;
  abortController: AbortController;
  promise: Promise<GeneratedThumbnail>;
  resolve: (res: GeneratedThumbnail) => void;
  reject: (err: Error) => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Coordinates lazy, deduplicated, priority-scheduled thumbnail generation
 * (max 2 concurrent tasks) and remote thumbnail request/response over ControlChannel.
 */
export class ThumbnailScheduler {
  private readonly queues: Record<ThumbnailPriority, QueuedLocalTask[]> = {
    high: [],
    normal: [],
    low: [],
  };
  private readonly inFlightLocal = new Map<string, QueuedLocalTask>();
  private readonly inFlightRemote = new Map<
    string,
    {
      promise: Promise<CachedThumbnail>;
      resolve: (t: CachedThumbnail) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private activeLocalCount = 0;

  constructor(
    private readonly generator: ThumbnailGenerator,
    private readonly cache: ThumbnailCache,
    private readonly localRegistry: MediaRegistry,
    private readonly maxConcurrent = 2,
    private readonly maxEdgePx = 320
  ) {}

  requestLocal(
    mediaId: string,
    priority: ThumbnailPriority = "normal"
  ): Promise<GeneratedThumbnail> {
    const existing = this.inFlightLocal.get(mediaId);
    if (existing) {
      return existing.promise; // Deduplicate
    }

    let resolve!: (r: GeneratedThumbnail) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<GeneratedThumbnail>((res, rej) => {
      resolve = res;
      reject = rej;
    });

    const task: QueuedLocalTask = {
      mediaId,
      priority,
      abortController: new AbortController(),
      promise,
      resolve,
      reject,
    };

    this.inFlightLocal.set(mediaId, task);
    this.queues[priority].push(task);
    this.pumpLocal();
    return promise;
  }

  requestRemote(
    mediaId: string,
    controlChannel: ControlChannel,
    priority: ThumbnailPriority = "normal"
  ): Promise<CachedThumbnail> {
    const cached = this.cache.get(mediaId);
    if (cached) {
      return Promise.resolve(cached);
    }

    const existing = this.inFlightRemote.get(mediaId);
    if (existing) {
      return existing.promise; // Deduplicate
    }

    if (!controlChannel.isOpen) {
      return Promise.reject(new Error("Control channel is not open"));
    }

    let resolve!: (t: CachedThumbnail) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<CachedThumbnail>((res, rej) => {
      resolve = res;
      reject = rej;
    });

    const timer = setTimeout(() => {
      const pending = this.inFlightRemote.get(mediaId);
      if (pending) {
        this.inFlightRemote.delete(mediaId);
        pending.reject(new Error("Thumbnail request timed out"));
      }
    }, 15_000);

    this.inFlightRemote.set(mediaId, { promise, resolve, reject, timer });
    controlChannel.send({
      v: 1,
      type: "media:thumbnail-request",
      mediaId,
      maxWidth: this.maxEdgePx,
      maxHeight: this.maxEdgePx,
      priority,
    });

    return promise;
  }

  handleControlMessage(
    msg: MediaControlMessage,
    controlChannel: ControlChannel
  ): void {
    if (msg.type === "media:thumbnail-request") {
      const entry = this.localRegistry.getEntry(msg.mediaId);
      if (!entry) {
        controlChannel.send({
          v: 1,
          type: "media:error",
          mediaId: msg.mediaId,
          code: "NOT_FOUND",
          message: "Media item not shared",
        });
        return;
      }

      this.requestLocal(msg.mediaId, msg.priority)
        .then((thumb) => {
          if (!controlChannel.isOpen) return;
          controlChannel.send({
            v: 1,
            type: "media:thumbnail-response",
            mediaId: msg.mediaId,
            mimeType: thumb.mimeType,
            byteLength: thumb.bytes.byteLength,
            dataBase64: bytesToBase64(thumb.bytes),
          });
        })
        .catch((err) => {
          if (!controlChannel.isOpen) return;
          controlChannel.send({
            v: 1,
            type: "media:error",
            mediaId: msg.mediaId,
            code: "UNSUPPORTED_FORMAT",
            message: err instanceof Error ? err.message.slice(0, 200) : "Thumbnail failed",
          });
        });
      return;
    }

    if (msg.type === "media:thumbnail-response") {
      const pending = this.inFlightRemote.get(msg.mediaId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.inFlightRemote.delete(msg.mediaId);

      if (!msg.dataBase64) {
        pending.reject(new Error("Missing thumbnail payload"));
        return;
      }
      const bytes = base64ToBytes(msg.dataBase64);
      const cached = this.cache.set(msg.mediaId, msg.mimeType, bytes);
      pending.resolve(cached);
      return;
    }

    if (msg.type === "media:error" && msg.mediaId) {
      const pending = this.inFlightRemote.get(msg.mediaId);
      if (pending) {
        clearTimeout(pending.timer);
        this.inFlightRemote.delete(msg.mediaId);
        pending.reject(new Error(`${msg.code}: ${msg.message}`));
      }
    }
  }

  cancel(mediaId: string): void {
    const local = this.inFlightLocal.get(mediaId);
    if (local) {
      local.abortController.abort();
      this.inFlightLocal.delete(mediaId);
    }
    const remote = this.inFlightRemote.get(mediaId);
    if (remote) {
      clearTimeout(remote.timer);
      this.inFlightRemote.delete(mediaId);
      remote.reject(new DOMException("Thumbnail cancelled", "AbortError"));
    }
  }

  cancelAll(): void {
    for (const id of [...this.inFlightLocal.keys()]) {
      this.cancel(id);
    }
    for (const id of [...this.inFlightRemote.keys()]) {
      this.cancel(id);
    }
    this.queues.high.length = 0;
    this.queues.normal.length = 0;
    this.queues.low.length = 0;
  }

  private pumpLocal(): void {
    while (this.activeLocalCount < this.maxConcurrent) {
      const next =
        this.queues.high.shift() ??
        this.queues.normal.shift() ??
        this.queues.low.shift();
      if (!next) break;

      if (next.abortController.signal.aborted) {
        this.inFlightLocal.delete(next.mediaId);
        continue;
      }

      this.activeLocalCount += 1;
      void this.runLocalTask(next);
    }
  }

  private async runLocalTask(task: QueuedLocalTask): Promise<void> {
    try {
      const entry = this.localRegistry.getEntry(task.mediaId);
      if (!entry) {
        throw new Error("Media not found in local registry");
      }
      const freshFile = await this.localRegistry.getFreshFile(task.mediaId);
      if (!freshFile) {
        throw new Error("Media file unavailable or permission revoked");
      }
      const result = await this.generator.generate(
        freshFile,
        entry.item.mimeType,
        this.maxEdgePx,
        task.abortController.signal
      );
      task.resolve(result);
    } catch (err) {
      task.reject(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.inFlightLocal.delete(task.mediaId);
      this.activeLocalCount -= 1;
      this.pumpLocal();
    }
  }
}
