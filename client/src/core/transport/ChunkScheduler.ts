import {
  BINARY_FRAME_HEADER_BYTES,
  DEFAULT_MEDIA_CHUNK_SIZE_BYTES,
} from "@filestream/protocol/constants";
import { encodeBinaryChunkFrame } from "@filestream/protocol/media";
import type { FlowController } from "./FlowController.js";

export interface ScheduledSendTask {
  streamId: number;
  priority: "high" | "normal";
  source: Blob;
  offset: number;
  length: number;
  chunkSize: number;
  abortController: AbortController;
  onComplete?: (bytesSent: number) => void;
  onError?: (err: Error) => void;
}

/**
 * Fair round-robin chunk scheduler with high-priority lane (thumbnails/small images)
 * so large video range transfers cannot starve control or thumbnail responses.
 * Reads ranges lazily via Blob.slice() — never loads entire files into RAM.
 */
export class ChunkScheduler {
  private readonly highQueue: ScheduledSendTask[] = [];
  private readonly normalQueue: ScheduledSendTask[] = [];
  private readonly activeTasks = new Map<number, ScheduledSendTask>();
  private running = false;
  private bytesSent = 0;

  constructor(
    private readonly getChannel: () => RTCDataChannel | null,
    private readonly getSctpMaxMessageSize: () => number,
    private readonly flowController: FlowController
  ) {}

  get totalBytesSent(): number {
    return this.bytesSent;
  }

  get activeCount(): number {
    return this.activeTasks.size;
  }

  computeChunkSize(preferredChunkSize?: number): number {
    const sctpMax = this.getSctpMaxMessageSize();
    const maxPayload = Math.max(1024, sctpMax - BINARY_FRAME_HEADER_BYTES);
    const target = preferredChunkSize ?? DEFAULT_MEDIA_CHUNK_SIZE_BYTES;
    return Math.min(target, maxPayload);
  }

  enqueue(task: ScheduledSendTask): void {
    this.activeTasks.set(task.streamId, task);
    if (task.priority === "high") {
      this.highQueue.push(task);
    } else {
      this.normalQueue.push(task);
    }
    if (!this.running) {
      void this.pump();
    }
  }

  cancel(streamId: number): boolean {
    const task = this.activeTasks.get(streamId);
    if (!task) return false;
    task.abortController.abort();
    this.activeTasks.delete(streamId);
    return true;
  }

  cancelAll(): void {
    for (const task of this.activeTasks.values()) {
      task.abortController.abort();
    }
    this.activeTasks.clear();
    this.highQueue.length = 0;
    this.normalQueue.length = 0;
  }

  private async pump(): Promise<void> {
    this.running = true;
    const states = new Map<
      number,
      { seq: number; cursor: number; end: number; sent: number }
    >();

    try {
      while (this.highQueue.length > 0 || this.normalQueue.length > 0) {
        const dc = this.getChannel();
        if (!dc || dc.readyState !== "open") {
          break;
        }

        // Always drain high-priority tasks first; round-robin normal tasks
        const queue =
          this.highQueue.length > 0 ? this.highQueue : this.normalQueue;
        const task = queue.shift()!;

        if (task.abortController.signal.aborted) {
          this.activeTasks.delete(task.streamId);
          states.delete(task.streamId);
          continue;
        }

        let st = states.get(task.streamId);
        if (!st) {
          st = {
            seq: 0,
            cursor: task.offset,
            end: task.offset + task.length,
            sent: 0,
          };
          states.set(task.streamId, st);
        }

        try {
          await this.flowController.waitForCapacity(
            dc,
            task.abortController.signal
          );

          const sliceEnd = Math.min(st.cursor + task.chunkSize, st.end);
          const sliceBlob = task.source.slice(st.cursor, sliceEnd);
          const buf = new Uint8Array(await sliceBlob.arrayBuffer());

          if (task.abortController.signal.aborted) {
            this.activeTasks.delete(task.streamId);
            states.delete(task.streamId);
            continue;
          }

          const isLastChunk = sliceEnd >= st.end;
          const frame = encodeBinaryChunkFrame(
            {
              streamId: task.streamId,
              chunkSeq: st.seq++,
              byteOffset: st.cursor,
              isLastChunk,
            },
            buf
          );

          dc.send(frame as unknown as ArrayBuffer);
          this.flowController.recordBufferedAmount(dc.bufferedAmount);

          st.cursor = sliceEnd;
          st.sent += buf.byteLength;
          this.bytesSent += buf.byteLength;

          if (isLastChunk) {
            this.activeTasks.delete(task.streamId);
            states.delete(task.streamId);
            task.onComplete?.(st.sent);
          } else {
            // Re-queue for fair interleaving
            queue.push(task);
          }
        } catch (err) {
          this.activeTasks.delete(task.streamId);
          states.delete(task.streamId);
          if (!(err instanceof DOMException && err.name === "AbortError")) {
            task.onError?.(err instanceof Error ? err : new Error(String(err)));
          }
        }
      }
    } finally {
      this.running = false;
    }
  }
}
