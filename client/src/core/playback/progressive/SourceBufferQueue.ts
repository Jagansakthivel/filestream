import { TypedEventEmitter } from "../../../utils/events.js";

type QueueOp =
  | { kind: "append"; buffer: ArrayBuffer; resolve: () => void; reject: (e: Error) => void }
  | { kind: "remove"; start: number; end: number; resolve: () => void; reject: (e: Error) => void };

export type SourceBufferQueueEvents = {
  quotaExceeded: { pendingBytes: number };
  error: Error;
  idle: void;
};

/**
 * Strictly sequences appendBuffer() and remove() operations on a single MSE SourceBuffer
 * using `updateend`, never calling appendBuffer() while `updating === true`.
 */
export class SourceBufferQueue extends TypedEventEmitter<SourceBufferQueueEvents> {
  private readonly queue: QueueOp[] = [];
  private pendingAppendBytes = 0;
  private processing = false;
  private destroyed = false;

  constructor(private readonly sb: SourceBuffer) {
    super();
    this.sb.addEventListener("updateend", this.onUpdateEnd);
    this.sb.addEventListener("error", this.onError);
  }

  get pendingBytes(): number {
    return this.pendingAppendBytes;
  }

  get isBusy(): boolean {
    return this.sb.updating || this.queue.length > 0;
  }

  get buffered(): TimeRanges {
    return this.sb.buffered;
  }

  append(buffer: ArrayBuffer): Promise<void> {
    if (this.destroyed) {
      return Promise.reject(new Error("SourceBufferQueue destroyed"));
    }
    return new Promise<void>((resolve, reject) => {
      this.pendingAppendBytes += buffer.byteLength;
      this.queue.push({ kind: "append", buffer, resolve, reject });
      this.pump();
    });
  }

  remove(start: number, end: number, prioritize = false): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    if (end <= start) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const op: QueueOp = { kind: "remove", start, end, resolve, reject };
      if (prioritize) {
        // Never insert before the currently executing operation; updateend
        // must resolve that exact operation, not an unrelated eviction.
        this.queue.splice(this.processing ? 1 : 0, 0, op);
      } else {
        this.queue.push(op);
      }
      this.pump();
    });
  }

  clearPending(): void {
    const cancelled = this.queue.splice(0);
    this.pendingAppendBytes = 0;
    for (const op of cancelled) {
      op.reject(new DOMException("SourceBuffer queue cleared", "AbortError"));
    }
    try {
      if (this.sb.updating) {
        this.sb.abort();
      }
    } catch {
      // ignore
    }
    this.processing = false;
  }

  private pump(): void {
    if (this.destroyed || this.processing || this.sb.updating) return;
    const next = this.queue[0];
    if (!next) {
      this.emit("idle", undefined);
      return;
    }

    this.processing = true;
    try {
      if (next.kind === "append") {
        this.sb.appendBuffer(next.buffer);
      } else {
        this.sb.remove(next.start, next.end);
      }
    } catch (err) {
      this.processing = false;
      if (err instanceof DOMException && err.name === "QuotaExceededError") {
        this.emit("quotaExceeded", { pendingBytes: this.pendingAppendBytes });
        return; // Keep op at head of queue for retry after eviction
      }
      this.queue.shift();
      if (next.kind === "append") {
        this.pendingAppendBytes = Math.max(
          0,
          this.pendingAppendBytes - next.buffer.byteLength
        );
      }
      const error = err instanceof Error ? err : new Error(String(err));
      next.reject(error);
      this.emit("error", error);
      this.pump();
    }
  }

  private readonly onUpdateEnd = (): void => {
    this.processing = false;
    const finished = this.queue.shift();
    if (finished) {
      if (finished.kind === "append") {
        this.pendingAppendBytes = Math.max(
          0,
          this.pendingAppendBytes - finished.buffer.byteLength
        );
      }
      finished.resolve();
    }
    this.pump();
  };

  private readonly onError = (): void => {
    this.processing = false;
    const failed = this.queue.shift();
    if (failed) {
      if (failed.kind === "append") {
        this.pendingAppendBytes = Math.max(
          0,
          this.pendingAppendBytes - failed.buffer.byteLength
        );
      }
      failed.reject(new Error("SourceBuffer decode/append error"));
    }
    this.emit("error", new Error("SourceBuffer error"));
  };

  destroy(): void {
    this.destroyed = true;
    this.clearPending();
    this.sb.removeEventListener("updateend", this.onUpdateEnd);
    this.sb.removeEventListener("error", this.onError);
    this.removeAllListeners();
  }
}
