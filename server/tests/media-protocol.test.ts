import { describe, expect, it } from "vitest";
import {
  MediaControlMessageSchema,
  MediaItemSchema,
  decodeBinaryChunkFrame,
  encodeBinaryChunkFrame,
} from "@filestream/protocol/media";

describe("Media Protocol Schemas & Binary Framing", () => {
  it("validates safe media items and rejects path traversal filenames", () => {
    const valid = MediaItemSchema.safeParse({
      id: "media_01JABC",
      filename: "vacation-video.mp4",
      mimeType: "video/mp4",
      size: 10485760,
      durationMs: 120000,
      resolution: { width: 1920, height: 1080 },
      lastModified: 1732860000000,
    });
    expect(valid.success).toBe(true);

    const withSlash = MediaItemSchema.safeParse({
      id: "media_02",
      filename: "/Users/alice/Movies/secret.mp4",
      mimeType: "video/mp4",
      size: 1024,
      lastModified: 1732860000000,
    });
    expect(withSlash.success).toBe(false);

    const withTraversal = MediaItemSchema.safeParse({
      id: "media_03",
      filename: "..",
      mimeType: "video/mp4",
      size: 1024,
      lastModified: 1732860000000,
    });
    expect(withTraversal.success).toBe(false);
  });

  it("validates all media and playback control messages", () => {
    const messages = [
      { v: 1, type: "media:manifest-request", limit: 100 },
      {
        v: 1,
        type: "media:manifest-response",
        items: [
          {
            id: "m1",
            filename: "photo.jpg",
            mimeType: "image/jpeg",
            size: 204800,
            lastModified: 1732860000000,
          },
        ],
      },
      { v: 1, type: "media:manifest-update", removedIds: ["m1"] },
      {
        v: 1,
        type: "media:thumbnail-request",
        mediaId: "m1",
        maxWidth: 256,
        maxHeight: 256,
        priority: "high",
      },
      {
        v: 1,
        type: "media:thumbnail-response",
        mediaId: "m1",
        mimeType: "image/webp",
        byteLength: 4096,
      },
      { v: 1, type: "media:open", mediaId: "m1" },
      {
        v: 1,
        type: "media:range-request",
        streamId: 1,
        mediaId: "m1",
        offset: 0,
        length: 65536,
        preferredChunkSize: 16384,
      },
      {
        v: 1,
        type: "media:range-response",
        streamId: 1,
        mediaId: "m1",
        offset: 0,
        totalLength: 65536,
        chunkSize: 16384,
      },
      { v: 1, type: "media:cancel", streamId: 1, reason: "seek" },
      { v: 1, type: "media:complete", streamId: 1, bytesTransferred: 65536 },
      {
        v: 1,
        type: "media:error",
        streamId: 1,
        code: "NOT_FOUND",
        message: "Media not shared",
      },
      {
        v: 1,
        type: "playback:cast-request",
        castSessionId: "cast_0123456789ab",
        mediaId: "m1",
        ownerDeviceId: "peer_host_1",
        mediaKind: "video",
        startPositionSec: 12.5,
        playbackRate: 1,
        intent: "play",
        seq: 1,
        generation: 1,
      },
      {
        v: 1,
        type: "playback:cast-accepted",
        castSessionId: "cast_0123456789ab",
        mediaId: "m1",
        seq: 2,
        generation: 1,
      },
      {
        v: 1,
        type: "playback:cast-declined",
        castSessionId: "cast_0123456789ab",
        mediaId: "m1",
        seq: 2,
        generation: 1,
      },
      { v: 1, type: "playback:play", mediaId: "m1", positionSec: 12.5 },
      { v: 1, type: "playback:pause", mediaId: "m1", positionSec: 15.0 },
      { v: 1, type: "playback:seek", mediaId: "m1", positionSec: 30.0 },
      {
        v: 1,
        type: "playback:state",
        mediaId: "m1",
        state: "playing",
        positionSec: 30.0,
        durationSec: 120.0,
      },
    ];

    for (const msg of messages) {
      const res = MediaControlMessageSchema.safeParse(msg);
      expect(res.success).toBe(true);
    }
  });

  it("encodes and decodes 24-byte binary chunk frames accurately", () => {
    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    const frame = encodeBinaryChunkFrame(
      {
        streamId: 42,
        chunkSeq: 7,
        byteOffset: 16384 * 7,
        isLastChunk: true,
      },
      payload
    );
    expect(frame.byteLength).toBe(24 + 5);

    const decoded = decodeBinaryChunkFrame(frame);
    expect(decoded.header.streamId).toBe(42);
    expect(decoded.header.chunkSeq).toBe(7);
    expect(decoded.header.byteOffset).toBe(16384 * 7);
    expect(decoded.header.payloadLength).toBe(5);
    expect(decoded.header.isLastChunk).toBe(true);
    expect(Array.from(decoded.payload)).toEqual([10, 20, 30, 40, 50]);
  });
});
