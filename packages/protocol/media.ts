import { z } from "zod";
import { MEDIA_PROTOCOL_VERSION } from "./constants.js";

/**
 * Versioned Peer-to-Peer Media & Playback Protocol.
 *
 * IMPORTANT:
 * - Messages defined here travel exclusively over WebRTC Data Channels
 *   (`filestream-control` for JSON, `filestream-media` for binary chunks).
 * - They MUST NEVER be sent through the Cloudflare signaling server.
 * - Absolute filesystem paths MUST NEVER be transmitted.
 */

export const OpaqueMediaIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Media ID must be an opaque identifier");

/**
 * Basename only — rejects directory separators and path traversal segments.
 */
export const SafeFilenameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (name) =>
      !name.includes("/") &&
      !name.includes("\\") &&
      name !== "." &&
      name !== ".." &&
      !name.includes("\0"),
    { message: "Filename must be a basename without path separators" }
  );

export const MediaResolutionSchema = z.object({
  width: z.number().int().positive().max(65535),
  height: z.number().int().positive().max(65535),
});

export const MediaItemSchema = z.object({
  id: OpaqueMediaIdSchema,
  filename: SafeFilenameSchema,
  mimeType: z.string().min(3).max(127),
  size: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative().nullable().optional(),
  resolution: MediaResolutionSchema.nullable().optional(),
  lastModified: z.number().int().nonnegative(),
});

export type MediaItem = z.infer<typeof MediaItemSchema>;

const BaseMediaEnvelope = {
  v: z.literal(MEDIA_PROTOCOL_VERSION),
  requestId: z.string().min(1).max(64).optional(),
};

export const MediaManifestRequestSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:manifest-request"),
  cursor: z.string().max(128).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export const MediaManifestResponseSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:manifest-response"),
  items: z.array(MediaItemSchema).max(500),
  nextCursor: z.string().max(128).nullable().optional(),
  totalCount: z.number().int().nonnegative().optional(),
});

export const MediaManifestUpdateSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:manifest-update"),
  added: z.array(MediaItemSchema).max(200).optional(),
  removedIds: z.array(OpaqueMediaIdSchema).max(200).optional(),
});

export const MediaThumbnailRequestSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:thumbnail-request"),
  mediaId: OpaqueMediaIdSchema,
  maxWidth: z.number().int().min(32).max(1024).default(320),
  maxHeight: z.number().int().min(32).max(1024).default(320),
  priority: z.enum(["high", "normal", "low"]).default("normal"),
});

export const MediaThumbnailResponseSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:thumbnail-response"),
  mediaId: OpaqueMediaIdSchema,
  mimeType: z.enum(["image/jpeg", "image/webp", "image/png"]),
  byteLength: z.number().int().nonnegative().max(512 * 1024),
  // Binary payload follows on binary channel or base64 for small thumbnails
  dataBase64: z.string().max(700_000).optional(),
});

export const MediaOpenSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:open"),
  mediaId: OpaqueMediaIdSchema,
});

export const MediaRangeRequestSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:range-request"),
  streamId: z.number().int().nonnegative().max(0xffffffff),
  mediaId: OpaqueMediaIdSchema,
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive().max(64 * 1024 * 1024),
  preferredChunkSize: z.number().int().min(1024).max(64 * 1024).optional(),
});

export const MediaRangeResponseSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:range-response"),
  streamId: z.number().int().nonnegative().max(0xffffffff),
  mediaId: OpaqueMediaIdSchema,
  offset: z.number().int().nonnegative(),
  totalLength: z.number().int().nonnegative(),
  chunkSize: z.number().int().positive().max(64 * 1024),
});

export const MediaCancelSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:cancel"),
  streamId: z.number().int().nonnegative().max(0xffffffff),
  reason: z.string().max(128).optional(),
});

export const MediaCompleteSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:complete"),
  streamId: z.number().int().nonnegative().max(0xffffffff),
  bytesTransferred: z.number().int().nonnegative(),
});

export const MediaErrorSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("media:error"),
  streamId: z.number().int().nonnegative().max(0xffffffff).optional(),
  mediaId: OpaqueMediaIdSchema.optional(),
  code: z.enum([
    "NOT_FOUND",
    "ACCESS_DENIED",
    "RANGE_OUT_OF_BOUNDS",
    "CANCELLED",
    "UNSUPPORTED_FORMAT",
    "INTERNAL_ERROR",
  ]),
  message: z.string().max(256),
});

// Playback / Cast control messages
export const CastSessionIdSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid cast session ID format");

export const DeviceIdSchema = z
  .string()
  .min(4)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid device ID format");

export const CastIntentSchema = z.enum(["play", "pause", "view"]);
export const CastMediaKindSchema = z.enum(["image", "video"]);
export const CastPlaybackRateSchema = z.number().finite().min(0.25).max(4);
export const CastTimestampSecSchema = z.number().finite().nonnegative().max(86400 * 30);

const CastSessionEnvelope = {
  ...BaseMediaEnvelope,
  castSessionId: CastSessionIdSchema,
  mediaId: OpaqueMediaIdSchema,
  seq: z.number().int().nonnegative(),
  generation: z.number().int().nonnegative(),
};

export const PlaybackCastRequestSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-request"),
  ownerDeviceId: DeviceIdSchema,
  mediaKind: CastMediaKindSchema,
  startPositionSec: CastTimestampSecSchema.default(0),
  playbackRate: CastPlaybackRateSchema.default(1),
  intent: CastIntentSchema.default("play"),
});

export const PlaybackCastAcceptedSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-accepted"),
});

export const PlaybackCastDeclinedSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-declined"),
  reason: z.string().max(128).optional(),
});

export const PlaybackCastReadySchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-ready"),
  actualPositionSec: CastTimestampSecSchema,
  durationSec: CastTimestampSecSchema.nullable().optional(),
  playbackRate: CastPlaybackRateSchema.default(1),
  state: z.enum(["playing", "paused", "ready", "buffering"]),
  autoplayBlocked: z.boolean().default(false),
  bytesTransferred: z.number().int().nonnegative().default(0),
});

export const PlaybackCastCommitSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-commit"),
});

export const PlaybackCastFailedSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-failed"),
  code: z.enum([
    "UNAUTHORIZED",
    "NOT_FOUND",
    "DECLINED",
    "TIMEOUT",
    "DECODE_ERROR",
    "UNSUPPORTED",
    "CANCELLED",
    "STALE_SESSION",
    "INTERNAL_ERROR",
  ]),
  reason: z.string().max(256),
});

export const PlaybackCastCancelSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-cancel"),
  reason: z.string().max(128).optional(),
});

export const PlaybackCastEndedSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:cast-ended"),
  reason: z.string().max(128).optional(),
});

export const PlaybackPlaySchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("playback:play"),
  castSessionId: CastSessionIdSchema.optional(),
  mediaId: OpaqueMediaIdSchema,
  positionSec: CastTimestampSecSchema.optional(),
  playbackRate: CastPlaybackRateSchema.optional(),
  seq: z.number().int().nonnegative().optional(),
  generation: z.number().int().nonnegative().optional(),
});

export const PlaybackPauseSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("playback:pause"),
  castSessionId: CastSessionIdSchema.optional(),
  mediaId: OpaqueMediaIdSchema,
  positionSec: CastTimestampSecSchema.optional(),
  seq: z.number().int().nonnegative().optional(),
  generation: z.number().int().nonnegative().optional(),
});

export const PlaybackSeekSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("playback:seek"),
  castSessionId: CastSessionIdSchema.optional(),
  mediaId: OpaqueMediaIdSchema,
  positionSec: CastTimestampSecSchema,
  seq: z.number().int().nonnegative().optional(),
  generation: z.number().int().nonnegative().optional(),
});

export const PlaybackVolumeSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:volume"),
  volume: z.number().finite().min(0).max(1).optional(),
  muted: z.boolean().optional(),
  playbackRate: CastPlaybackRateSchema.optional(),
});

export const PlaybackStateSchema = z.object({
  ...BaseMediaEnvelope,
  type: z.literal("playback:state"),
  castSessionId: CastSessionIdSchema.optional(),
  mediaId: OpaqueMediaIdSchema,
  state: z.enum(["playing", "paused", "buffering", "ended", "error", "ready"]),
  positionSec: CastTimestampSecSchema,
  durationSec: CastTimestampSecSchema.nullable().optional(),
  playbackRate: CastPlaybackRateSchema.optional(),
  volume: z.number().finite().min(0).max(1).optional(),
  muted: z.boolean().optional(),
  autoplayBlocked: z.boolean().optional(),
  seq: z.number().int().nonnegative().optional(),
  generation: z.number().int().nonnegative().optional(),
});

export const PlaybackAckSchema = z.object({
  ...CastSessionEnvelope,
  type: z.literal("playback:ack"),
  ackedSeq: z.number().int().nonnegative(),
  ackedType: z.string().min(1).max(64),
  ok: z.boolean().default(true),
  message: z.string().max(256).optional(),
});

export const MediaControlMessageSchema = z.discriminatedUnion("type", [
  MediaManifestRequestSchema,
  MediaManifestResponseSchema,
  MediaManifestUpdateSchema,
  MediaThumbnailRequestSchema,
  MediaThumbnailResponseSchema,
  MediaOpenSchema,
  MediaRangeRequestSchema,
  MediaRangeResponseSchema,
  MediaCancelSchema,
  MediaCompleteSchema,
  MediaErrorSchema,
  PlaybackCastRequestSchema,
  PlaybackCastAcceptedSchema,
  PlaybackCastDeclinedSchema,
  PlaybackCastReadySchema,
  PlaybackCastCommitSchema,
  PlaybackCastFailedSchema,
  PlaybackCastCancelSchema,
  PlaybackCastEndedSchema,
  PlaybackPlaySchema,
  PlaybackPauseSchema,
  PlaybackSeekSchema,
  PlaybackVolumeSchema,
  PlaybackStateSchema,
  PlaybackAckSchema,
]);

export type MediaControlMessage = z.infer<typeof MediaControlMessageSchema>;

/**
 * Binary frame header layout (24 bytes, big-endian) for `filestream-media`:
 * - Bytes 0..3   : Magic `0x46 0x53 0x4D 0x31` ("FSM1")
 * - Bytes 4..7   : uint32 streamId
 * - Bytes 8..11  : uint32 chunkSeq
 * - Bytes 12..19 : uint64 byteOffset (safe up to Number.MAX_SAFE_INTEGER)
 * - Bytes 20..21 : uint16 payloadLength
 * - Bytes 22     : uint8 flags (bit 0 = isLastChunk)
 * - Bytes 23     : uint8 reserved (0)
 */
export const BINARY_FRAME_MAGIC = 0x46534d31; // "FSM1"

export interface BinaryChunkHeader {
  streamId: number;
  chunkSeq: number;
  byteOffset: number;
  payloadLength: number;
  isLastChunk: boolean;
}

export function encodeBinaryChunkFrame(
  header: Omit<BinaryChunkHeader, "payloadLength">,
  payload: Uint8Array
): Uint8Array {
  const frame = new Uint8Array(24 + payload.byteLength);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  view.setUint32(0, BINARY_FRAME_MAGIC, false);
  view.setUint32(4, header.streamId >>> 0, false);
  view.setUint32(8, header.chunkSeq >>> 0, false);
  view.setBigUint64(12, BigInt(header.byteOffset), false);
  view.setUint16(20, payload.byteLength, false);
  view.setUint8(22, header.isLastChunk ? 1 : 0);
  view.setUint8(23, 0);
  frame.set(payload, 24);
  return frame;
}

export function decodeBinaryChunkFrame(frame: Uint8Array): {
  header: BinaryChunkHeader;
  payload: Uint8Array;
} {
  if (frame.byteLength < 24) {
    throw new Error("Binary frame shorter than 24-byte header");
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const magic = view.getUint32(0, false);
  if (magic !== BINARY_FRAME_MAGIC) {
    throw new Error("Invalid binary frame magic");
  }
  const streamId = view.getUint32(4, false);
  const chunkSeq = view.getUint32(8, false);
  const byteOffset = Number(view.getBigUint64(12, false));
  const payloadLength = view.getUint16(20, false);
  const flags = view.getUint8(22);

  if (frame.byteLength !== 24 + payloadLength) {
    throw new Error("Binary frame payload length mismatch");
  }

  return {
    header: {
      streamId,
      chunkSeq,
      byteOffset,
      payloadLength,
      isLastChunk: (flags & 1) === 1,
    },
    payload: frame.subarray(24),
  };
}
