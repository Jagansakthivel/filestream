export interface DemuxedTrackInfo {
  id: number;
  kind: "video" | "audio" | "other";
  codec: string;
  mimeType: string;
  timescale: number;
  duration: number;
  width?: number;
  height?: number;
  sampleRate?: number;
  channelCount?: number;
  nbSamples: number;
}

export type WorkerInMessage =
  | {
      type: "init";
      generation: number;
      fileSize: number;
      maxMetadataBytes: number;
      maxPendingSegmentBytes: number;
    }
  | {
      type: "append-range";
      generation: number;
      fileStart: number;
      buffer: ArrayBuffer;
      isLast?: boolean;
    }
  | {
      type: "configure-tracks";
      generation: number;
      tracks: Array<{ id: number; nbSamples: number }>;
    }
  | {
      type: "seek";
      generation: number;
      seekGeneration: number;
      timeSec: number;
      useRap: boolean;
    }
  | {
      type: "buffer-demand";
      generation: number;
      paused: boolean;
    }
  | {
      type: "release-samples";
      trackId: number;
      sampleNum: number;
    }
  | {
      type: "cancel";
      generation: number;
    };

export type WorkerOutMessage =
  | {
      type: "need-range";
      generation: number;
      offset: number;
      length: number;
    }
  | {
      type: "metadata-ready";
      generation: number;
      durationSec: number;
      timescale: number;
      isFragmented: boolean;
      hasFtyp: boolean;
      tracks: DemuxedTrackInfo[];
    }
  | {
      type: "init-segments";
      generation: number;
      segments: Array<{
        trackId: number;
        codec: string;
        mimeType: string;
        buffer: ArrayBuffer;
      }>;
    }
  | {
      type: "media-segment";
      generation: number;
      seekGeneration: number;
      trackId: number;
      buffer: ArrayBuffer;
      nextSample: number;
      isLast: boolean;
      processingMs: number;
    }
  | {
      type: "seek-ready";
      generation: number;
      seekGeneration: number;
      targetTimeSec: number;
      actualTimeSec: number;
      offset: number;
    }
  | {
      type: "end-of-stream";
      generation: number;
      seekGeneration: number;
    }
  | {
      type: "error";
      generation: number;
      code: string;
      message: string;
    };
