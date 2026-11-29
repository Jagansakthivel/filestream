import {
  DEFAULT_MEDIA_CHUNK_SIZE_BYTES,
  MAX_WEBRTC_MESSAGE_BYTES,
} from "@filestream/protocol/constants";

export interface EngineConfig {
  serverUrl: string;
  iceServers: RTCIceServer[];
  chunkSizeBytes: number;
  maxWebRtcMessageBytes: number;
  highWatermarkBytes: number;
  lowWatermarkBytes: number;
  maxBlobPlaybackBytes: number;
  maxThumbnailEdgePx: number;
  maxThumbnailCacheEntries: number;
  maxThumbnailCacheBytes: number;
  maxConcurrentThumbnails: number;
  maxConcurrentMediaRequests: number;
  transferTimeoutMs: number;
  manifestPageSize: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  serverUrl: "http://localhost:8787",
  // Local Wi-Fi optimized: host candidates + optional STUN, no TURN by default
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  chunkSizeBytes: DEFAULT_MEDIA_CHUNK_SIZE_BYTES, // 16 KiB conservative start
  maxWebRtcMessageBytes: MAX_WEBRTC_MESSAGE_BYTES, // 64 KiB ceiling
  highWatermarkBytes: 1024 * 1024, // 1 MiB
  lowWatermarkBytes: 256 * 1024, // 256 KiB
  maxBlobPlaybackBytes: 64 * 1024 * 1024, // 64 MiB conservative Blob limit
  maxThumbnailEdgePx: 320,
  maxThumbnailCacheEntries: 200,
  maxThumbnailCacheBytes: 16 * 1024 * 1024, // 16 MiB
  maxConcurrentThumbnails: 2,
  maxConcurrentMediaRequests: 4,
  transferTimeoutMs: 30_000,
  manifestPageSize: 100,
};
