import type { BinaryChunkHeader } from "@filestream/protocol/media";
import { computeSha256Hex } from "../../utils/crypto.js";
import type { ControlChannel } from "./ControlChannel.js";
import type { ChunkScheduler } from "./ChunkScheduler.js";

export interface OutboundRangeProvider {
  getBlobForMedia(mediaId: string): Blob | null;
}

export interface RangeTransferResult {
  streamId: number;
  mediaId: string;
  bytes: Uint8Array;
  sha256: string;
  durationMs: number;
}

interface PendingInboundStream {
  streamId: number;
  mediaId: string;
  offset: number;
  maxLength: number;
  expectedTotalLength: number | null;
  expectedSeq: number;
  expectedOffset: number;
  receivedBytes: number;
  chunks: Uint8Array[];
  startTime: number;
  timeoutId: ReturnType<typeof setTimeout>;
  resolve: (res: RangeTransferResult) => void;
  reject: (err: Error) => void;
}

/**
 * Manages outbound and inbound byte-range transfers over ControlChannel + MediaChannel.
 * Enforces strict bounds, chunk sequencing, timeouts, concurrent request limits, and cancellation.
 */
export class RangeRequestManager {
  private nextStreamId = 1;
  private readonly inboundStreams = new Map<number, PendingInboundStream>();
  private readonly abortedLocalStreams = new Set<number>();
  private errorCount = 0;
  private cancelCount = 0;

  constructor(
    private readonly controlChannel: ControlChannel,
    private readonly scheduler: ChunkScheduler,
    private readonly maxConcurrentRequests: number,
    private readonly maxMemoryBytes: number,
    private readonly transferTimeoutMs: number,
    private readonly outboundProvider: OutboundRangeProvider
  ) {}

  get activeInboundCount(): number {
    return this.inboundStreams.size;
  }

  get activeOutboundCount(): number {
    return this.scheduler.activeCount;
  }

  get stats(): { errorCount: number; cancelCount: number } {
    return { errorCount: this.errorCount, cancelCount: this.cancelCount };
  }

  requestRange(params: {
    mediaId: string;
    offset: number;
    length: number;
    preferredChunkSize?: number;
  }): { streamId: number; promise: Promise<RangeTransferResult> } {
    if (
      !Number.isSafeInteger(params.offset) ||
      params.offset < 0 ||
      !Number.isSafeInteger(params.length) ||
      params.length <= 0 ||
      !Number.isSafeInteger(params.offset + params.length)
    ) {
      throw new Error("Invalid byte range or integer overflow");
    }
    if (params.length > this.maxMemoryBytes) {
      throw new Error(
        `Requested range (${params.length} bytes) exceeds memory limit (${this.maxMemoryBytes} bytes)`
      );
    }

    // Ownership routing: if this device owns the media locally, read directly from
    // the local File/Blob instead of transferring over WebRTC DataChannels.
    const localBlob = this.outboundProvider.getBlobForMedia(params.mediaId);
    if (localBlob) {
      if (params.offset >= localBlob.size) {
        throw new Error("Requested byte range out of bounds for local media");
      }
      const streamId = this.nextStreamId++;
      const startTime = performance.now();
      const end = Math.min(localBlob.size, params.offset + params.length);
      const promise = localBlob
        .slice(params.offset, end)
        .arrayBuffer()
        .then(async (ab) => {
          if (this.abortedLocalStreams.delete(streamId)) {
            throw new DOMException("Cancelled by receiver", "AbortError");
          }
          const bytes = new Uint8Array(ab);
          const sha256 = await computeSha256Hex(bytes);
          return {
            streamId,
            mediaId: params.mediaId,
            bytes,
            sha256,
            durationMs: Math.max(0, performance.now() - startTime),
          };
        });
      return { streamId, promise };
    }

    if (!this.controlChannel.isOpen) {
      throw new Error("Control channel is not open");
    }
    if (this.inboundStreams.size >= this.maxConcurrentRequests) {
      throw new Error("Maximum concurrent media requests reached");
    }

    const streamId = this.nextStreamId++;
    const promise = new Promise<RangeTransferResult>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.failInbound(streamId, new Error("Media transfer timed out"));
      }, this.transferTimeoutMs);

      this.inboundStreams.set(streamId, {
        streamId,
        mediaId: params.mediaId,
        offset: params.offset,
        maxLength: params.length,
        expectedTotalLength: null,
        expectedSeq: 0,
        expectedOffset: params.offset,
        receivedBytes: 0,
        chunks: [],
        startTime: performance.now(),
        timeoutId,
        resolve,
        reject,
      });

      this.controlChannel.send({
        v: 1,
        type: "media:range-request",
        streamId,
        mediaId: params.mediaId,
        offset: params.offset,
        length: params.length,
        preferredChunkSize: params.preferredChunkSize,
      });
    });

    return { streamId, promise };
  }

  cancelTransfer(streamId: number, reason = "Cancelled by receiver"): void {
    this.abortedLocalStreams.add(streamId);
    const inbound = this.inboundStreams.get(streamId);
    if (inbound) {
      this.cancelCount += 1;
      clearTimeout(inbound.timeoutId);
      inbound.chunks.length = 0;
      this.inboundStreams.delete(streamId);
      this.controlChannel.send({
        v: 1,
        type: "media:cancel",
        streamId,
        reason,
      });
      inbound.reject(new DOMException(reason, "AbortError"));
    }
    if (this.scheduler.cancel(streamId)) {
      this.cancelCount += 1;
    }
  }

  handleControlMessage(
    msg: import("@filestream/protocol/media").MediaControlMessage
  ): void {
    if (msg.type === "media:range-request") {
      this.handleInboundRangeRequest(msg);
      return;
    }

    if (msg.type === "media:cancel") {
      if (this.scheduler.cancel(msg.streamId)) {
        this.cancelCount += 1;
      }
      const inbound = this.inboundStreams.get(msg.streamId);
      if (inbound) {
        this.cancelCount += 1;
        clearTimeout(inbound.timeoutId);
        inbound.chunks.length = 0;
        this.inboundStreams.delete(msg.streamId);
        inbound.reject(new DOMException(msg.reason ?? "Cancelled", "AbortError"));
      }
      return;
    }

    if (msg.type === "media:range-response") {
      const inbound = this.inboundStreams.get(msg.streamId);
      if (!inbound) return;
      if (
        msg.mediaId !== inbound.mediaId ||
        msg.offset !== inbound.offset ||
        msg.totalLength > inbound.maxLength ||
        msg.totalLength > this.maxMemoryBytes
      ) {
        this.failInbound(
          msg.streamId,
          new Error("Invalid or oversized range-response metadata")
        );
        return;
      }
      inbound.expectedTotalLength = msg.totalLength;
      if (msg.totalLength === 0) {
        void this.completeInbound(inbound);
      }
      return;
    }

    if (msg.type === "media:error" && msg.streamId !== undefined) {
      this.failInbound(msg.streamId, new Error(`${msg.code}: ${msg.message}`));
    }
  }

  private handleInboundRangeRequest(msg: {
    streamId: number;
    mediaId: string;
    offset: number;
    length: number;
    preferredChunkSize?: number;
  }): void {
    const blob = this.outboundProvider.getBlobForMedia(msg.mediaId);
    if (!blob) {
      this.errorCount += 1;
      this.controlChannel.send({
        v: 1,
        type: "media:error",
        streamId: msg.streamId,
        mediaId: msg.mediaId,
        code: "NOT_FOUND",
        message: "Media item not shared or no longer available",
      });
      return;
    }

    if (msg.offset >= blob.size || !Number.isSafeInteger(msg.offset + msg.length)) {
      this.errorCount += 1;
      this.controlChannel.send({
        v: 1,
        type: "media:error",
        streamId: msg.streamId,
        mediaId: msg.mediaId,
        code: "RANGE_OUT_OF_BOUNDS",
        message: "Requested byte offset out of bounds",
      });
      return;
    }

    const totalLength = Math.min(msg.length, blob.size - msg.offset);
    const chunkSize = this.scheduler.computeChunkSize(msg.preferredChunkSize);

    this.controlChannel.send({
      v: 1,
      type: "media:range-response",
      streamId: msg.streamId,
      mediaId: msg.mediaId,
      offset: msg.offset,
      totalLength,
      chunkSize,
    });

    const priority = totalLength <= 512 * 1024 ? "high" : "normal";
    this.scheduler.enqueue({
      streamId: msg.streamId,
      priority,
      source: blob,
      offset: msg.offset,
      length: totalLength,
      chunkSize,
      abortController: new AbortController(),
      onComplete: (bytesTransferred) => {
        this.controlChannel.send({
          v: 1,
          type: "media:complete",
          streamId: msg.streamId,
          bytesTransferred,
        });
      },
      onError: (err) => {
        this.errorCount += 1;
        this.controlChannel.send({
          v: 1,
          type: "media:error",
          streamId: msg.streamId,
          mediaId: msg.mediaId,
          code: "INTERNAL_ERROR",
          message: err.message.slice(0, 200),
        });
      },
    });
  }

  handleIncomingChunk(header: BinaryChunkHeader, payload: Uint8Array): void {
    const inbound = this.inboundStreams.get(header.streamId);
    if (!inbound) {
      // Unexpected or already-cancelled stream chunk — ignore safely
      return;
    }

    if (
      header.chunkSeq !== inbound.expectedSeq ||
      header.byteOffset !== inbound.expectedOffset
    ) {
      this.failInbound(
        header.streamId,
        new Error(
          `Chunk sequence/offset mismatch (got seq=${header.chunkSeq} off=${header.byteOffset}, expected seq=${inbound.expectedSeq} off=${inbound.expectedOffset})`
        )
      );
      return;
    }

    const nextBytes = inbound.receivedBytes + payload.byteLength;
    const cap = inbound.expectedTotalLength ?? inbound.maxLength;
    if (nextBytes > cap || nextBytes > this.maxMemoryBytes) {
      this.failInbound(
        header.streamId,
        new Error("Received bytes exceed expected length or memory limit")
      );
      return;
    }

    // Copy payload view so underlying ArrayBuffer isn't retained if shared
    inbound.chunks.push(new Uint8Array(payload));
    inbound.expectedSeq += 1;
    inbound.expectedOffset += payload.byteLength;
    inbound.receivedBytes = nextBytes;

    // Refresh inactivity timeout
    clearTimeout(inbound.timeoutId);
    inbound.timeoutId = setTimeout(() => {
      this.failInbound(inbound.streamId, new Error("Media transfer timed out"));
    }, this.transferTimeoutMs);

    if (header.isLastChunk) {
      if (
        inbound.expectedTotalLength !== null &&
        inbound.receivedBytes !== inbound.expectedTotalLength
      ) {
        this.failInbound(
          header.streamId,
          new Error("Final chunk received before expected totalLength")
        );
        return;
      }
      void this.completeInbound(inbound);
    }
  }

  private async completeInbound(inbound: PendingInboundStream): Promise<void> {
    clearTimeout(inbound.timeoutId);
    this.inboundStreams.delete(inbound.streamId);

    const assembled = new Uint8Array(inbound.receivedBytes);
    let writeOffset = 0;
    for (const chunk of inbound.chunks) {
      assembled.set(chunk, writeOffset);
      writeOffset += chunk.byteLength;
    }
    inbound.chunks.length = 0;

    const sha256 = await computeSha256Hex(assembled);
    const durationMs = performance.now() - inbound.startTime;
    inbound.resolve({
      streamId: inbound.streamId,
      mediaId: inbound.mediaId,
      bytes: assembled,
      sha256,
      durationMs,
    });
  }

  private failInbound(streamId: number, err: Error): void {
    const inbound = this.inboundStreams.get(streamId);
    if (!inbound) return;
    this.errorCount += 1;
    clearTimeout(inbound.timeoutId);
    inbound.chunks.length = 0;
    this.inboundStreams.delete(streamId);
    inbound.reject(err);
  }

  cancelAll(): void {
    for (const streamId of [...this.inboundStreams.keys()]) {
      this.cancelTransfer(streamId, "Session closed");
    }
    this.scheduler.cancelAll();
  }
}
