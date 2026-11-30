import { TypedEventEmitter } from "../../../utils/events.js";
import type {
  DemuxedTrackInfo,
  WorkerInMessage,
  WorkerOutMessage,
} from "../workers/workerProtocol.js";

export interface InitSegmentPayload {
  trackId: number;
  codec: string;
  mimeType: string;
  buffer: ArrayBuffer;
}

export interface MediaSegmentPayload {
  trackId: number;
  buffer: ArrayBuffer;
  nextSample: number;
  isLast: boolean;
  processingMs: number;
}

export type MP4DemuxerEvents = {
  needRange: { generation: number; offset: number; length: number };
  metadataReady: {
    generation: number;
    durationSec: number;
    timescale: number;
    isFragmented: boolean;
    hasFtyp: boolean;
    tracks: DemuxedTrackInfo[];
  };
  initSegments: { generation: number; segments: InitSegmentPayload[] };
  mediaSegment: { generation: number; seekGeneration: number } & MediaSegmentPayload;
  seekReady: {
    generation: number;
    seekGeneration: number;
    targetTimeSec: number;
    actualTimeSec: number;
    offset: number;
  };
  endOfStream: { generation: number; seekGeneration: number };
  error: { generation: number; code: string; message: string };
};

/**
 * Main-thread bridge to the dedicated MP4Box.js Web Worker.
 * Uses transferable ArrayBuffers and generation IDs to discard stale messages.
 */
export class MP4Demuxer extends TypedEventEmitter<MP4DemuxerEvents> {
  private worker: Worker | null = null;
  private generation = 0;

  get currentGeneration(): number {
    return this.generation;
  }

  init(
    fileSize: number,
    maxMetadataBytes = 32 * 1024 * 1024,
    maxPendingSegmentBytes = 16 * 1024 * 1024
  ): number {
    this.ensureWorker();
    this.generation += 1;
    this.post({
      type: "init",
      generation: this.generation,
      fileSize,
      maxMetadataBytes,
      maxPendingSegmentBytes,
    });
    return this.generation;
  }

  private ensureWorker(): void {
    if (this.worker) return;
    const worker = new Worker(
      new URL("../workers/mp4.worker.ts", import.meta.url),
      { type: "module" }
    );
    worker.addEventListener("message", (ev: MessageEvent<WorkerOutMessage>) => {
      const msg = ev.data;
      if (msg.generation !== this.generation) return;

      switch (msg.type) {
        case "need-range":
          this.emit("needRange", msg);
          break;
        case "metadata-ready":
          this.emit("metadataReady", msg);
          break;
        case "init-segments":
          this.emit("initSegments", msg);
          break;
        case "media-segment":
          this.emit("mediaSegment", msg);
          break;
        case "seek-ready":
          this.emit("seekReady", msg);
          break;
        case "end-of-stream":
          this.emit("endOfStream", msg);
          break;
        case "error":
          this.emit("error", msg);
          break;
      }
    });
    worker.addEventListener("error", (ev) => {
      this.emit("error", {
        generation: this.generation,
        code: "WORKER_CRASH",
        message: ev.message || "MP4 Worker crashed",
      });
    });
    this.worker = worker;
  }

  private post(msg: WorkerInMessage, transfer?: Transferable[]): void {
    if (!this.worker) return;
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(msg, transfer);
    } else {
      this.worker.postMessage(msg);
    }
  }

  appendRange(fileStart: number, buffer: ArrayBuffer, isLast = false): void {
    const transferable = buffer;
    this.post(
      {
        type: "append-range",
        generation: this.generation,
        fileStart,
        buffer: transferable,
        isLast,
      },
      [transferable]
    );
  }

  configureTracks(tracks: Array<{ id: number; nbSamples: number }>): void {
    this.post({
      type: "configure-tracks",
      generation: this.generation,
      tracks,
    });
  }

  seek(timeSec: number, seekGeneration: number, useRap = true): void {
    this.post({
      type: "seek",
      generation: this.generation,
      seekGeneration,
      timeSec,
      useRap,
    });
  }

  setBufferDemandPaused(paused: boolean): void {
    this.post({
      type: "buffer-demand",
      generation: this.generation,
      paused,
    });
  }

  cancel(): void {
    this.generation += 1;
    this.post({ type: "cancel", generation: this.generation - 1 });
  }

  destroy(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.removeAllListeners();
  }
}
