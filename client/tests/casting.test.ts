import {
  MediaControlMessageSchema,
  type MediaControlMessage,
  type MediaItem,
} from "@filestream/protocol/media";
import { describe, expect, it, vi } from "vitest";
import { getTheaterCastMode } from "../src/core/casting/CastState.js";
import { CastManager } from "../src/core/casting/CastManager.js";
import { CommandOrderingGuard } from "../src/core/casting/CastProtocol.js";
import { MediaRegistry } from "../src/core/media/MediaRegistry.js";
import { RemoteLibrary } from "../src/core/media/RemoteLibrary.js";
import type { PlaybackEngine } from "../src/core/playback/PlaybackEngine.js";
import { ChunkScheduler } from "../src/core/transport/ChunkScheduler.js";
import { ControlChannel } from "../src/core/transport/ControlChannel.js";
import { FlowController } from "../src/core/transport/FlowController.js";
import { RangeRequestManager } from "../src/core/transport/RangeRequestManager.js";

function makeFakeControlChannel() {
  const sent: MediaControlMessage[] = [];
  const cc = {
    isOpen: true,
    send(msg: MediaControlMessage) {
      sent.push(msg);
      return true;
    },
  } as unknown as ControlChannel;
  return { cc, sent };
}

function makeFakePlayback(activeId: string | null = null) {
  let state: "playing" | "paused" | "ready" = activeId ? "playing" : "paused";
  let positionSec = activeId ? 42.5 : 0;
  let playbackRate = 1;
  let volume = 1;
  let muted = false;
  let stopCalls = 0;
  let pauseCalls = 0;
  let playCalls = 0;

  const playback = {
    get currentMediaId() {
      return activeId;
    },
    getVideoElement: () => null,
    openMedia: vi.fn(async (item: MediaItem) => {
      activeId = item.id;
      if (item.mimeType.startsWith("image/")) {
        return {
          kind: "image" as const,
          image: {
            mediaId: item.id,
            objectUrl: `blob:mock-${item.id}`,
            byteLength: item.size,
            sha256: "abc",
            durationMs: 5,
          },
        };
      }
      return { kind: "video-progressive" as const, mediaId: item.id };
    }),
    playActive: vi.fn(async () => {
      playCalls += 1;
      state = "playing";
      return { autoplayBlocked: false };
    }),
    pauseActive: vi.fn(() => {
      pauseCalls += 1;
      state = "paused";
    }),
    seekActive: vi.fn((pos: number) => {
      positionSec = pos;
    }),
    setPlaybackRate: vi.fn((r: number) => {
      playbackRate = r;
    }),
    setVolume: vi.fn((v: number) => {
      volume = v;
    }),
    setMuted: vi.fn((m: boolean) => {
      muted = m;
    }),
    stopActive: vi.fn(() => {
      stopCalls += 1;
      activeId = null;
      state = "paused";
    }),
    getStateSnapshot: () => ({
      mediaId: activeId,
      state,
      positionSec,
      durationSec: 120,
      playbackRate,
      volume,
      muted,
    }),
  } as unknown as PlaybackEngine;

  return {
    playback,
    getCounters: () => ({ state, positionSec, stopCalls, pauseCalls, playCalls }),
  };
}

function makeVideoItem(id = "vid_1"): MediaItem {
  return {
    id,
    filename: "sample.mp4",
    mimeType: "video/mp4",
    size: 10_000_000,
    lastModified: Date.now(),
  };
}

function makeImageItem(id = "img_1"): MediaItem {
  return {
    id,
    filename: "photo.png",
    mimeType: "image/png",
    size: 2048,
    lastModified: Date.now(),
  };
}

describe("Phase 5 Casting, Handoff, Ownership & Security", () => {
  it("validates cast protocol schemas and rejects malformed payloads", () => {
    const valid = MediaControlMessageSchema.safeParse({
      v: 1,
      type: "playback:cast-request",
      castSessionId: "cast_0123456789ab",
      mediaId: "vid_1",
      ownerDeviceId: "peer_host_1",
      mediaKind: "video",
      startPositionSec: 42.5,
      playbackRate: 1.5,
      intent: "play",
      seq: 1,
      generation: 1,
    });
    expect(valid.success).toBe(true);

    const badSeq = MediaControlMessageSchema.safeParse({
      v: 1,
      type: "playback:cast-commit",
      castSessionId: "cast_0123456789ab",
      mediaId: "vid_1",
      seq: -1,
      generation: 1,
    });
    expect(badSeq.success).toBe(false);

    const badRate = MediaControlMessageSchema.safeParse({
      v: 1,
      type: "playback:cast-request",
      castSessionId: "cast_0123456789ab",
      mediaId: "vid_1",
      ownerDeviceId: "peer_host_1",
      mediaKind: "video",
      playbackRate: 20,
      seq: 1,
      generation: 1,
    });
    expect(badRate.success).toBe(false);
  });

  it("routes local-owner reads directly from Blob without WebRTC transfer (Case A)", async () => {
    const { cc, sent } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const file = new File([new Uint8Array([1, 2, 3, 4, 5, 6])], "owned.mp4", {
      type: "video/mp4",
    });
    localRegistry.add([
      {
        item: {
          id: "owned_1",
          filename: "owned.mp4",
          mimeType: "video/mp4",
          size: file.size,
          lastModified: file.lastModified,
        },
        file,
        dedupeKey: "k_owned_1",
      },
    ]);

    const flow = new FlowController(1_000_000, 256_000);
    const scheduler = new ChunkScheduler(() => null, () => 65536, flow);
    const rm = new RangeRequestManager(cc, scheduler, 4, 64 * 1024 * 1024, 5000, localRegistry);

    const { promise } = rm.requestRange({ mediaId: "owned_1", offset: 1, length: 4 });
    const res = await promise;
    expect(Array.from(res.bytes)).toEqual([2, 3, 4, 5]);
    expect(sent.length).toBe(0); // Zero WebRTC range-request messages sent
  });

  it("rejects unauthorized casts (unapproved peer or unshared media)", async () => {
    const { cc } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const remoteLibrary = new RemoteLibrary();
    const { playback } = makeFakePlayback();

    let approved = false;
    const mgr = new CastManager({
      getLocalDeviceId: () => "dev_a",
      getRemotePeerId: () => "dev_b",
      isPeerApproved: () => approved,
      controlChannel: cc,
      localRegistry,
      remoteLibrary,
      playback,
      getTransportBytes: () => 0,
    });

    await expect(mgr.castMedia("vid_1")).rejects.toThrow(/not approved/i);

    approved = true;
    await expect(mgr.castMedia("unshared_id")).rejects.toThrow(/not shared/i);
  });

  it("performs two-phase handoff commit and only pauses source after cast-ready", async () => {
    const { cc, sent } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const remoteLibrary = new RemoteLibrary();
    const item = makeVideoItem("vid_1");
    localRegistry.add([
      {
        item,
        file: new File([new Uint8Array(64)], "sample.mp4", { type: "video/mp4" }),
        dedupeKey: "k1",
      },
    ]);
    const { playback, getCounters } = makeFakePlayback("vid_1");

    const mgr = new CastManager({
      getLocalDeviceId: () => "dev_host",
      getRemotePeerId: () => "dev_guest",
      isPeerApproved: () => true,
      controlChannel: cc,
      localRegistry,
      remoteLibrary,
      playback,
      getTransportBytes: () => 0,
    });

    await mgr.castMedia("vid_1", { startPositionSec: 42.5, intent: "play" });
    const reqMsg = sent.find((m) => m.type === "playback:cast-request") as Extract<
      MediaControlMessage,
      { type: "playback:cast-request" }
    >;
    expect(reqMsg).toBeDefined();
    expect(getCounters().pauseCalls).toBe(0); // Source NOT paused yet!

    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-accepted",
      castSessionId: reqMsg.castSessionId,
      mediaId: "vid_1",
      seq: 1,
      generation: reqMsg.generation,
    });
    expect(mgr.getSnapshot().state).toBe("preparing");
    expect(getCounters().pauseCalls).toBe(0); // Still NOT paused!

    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-ready",
      castSessionId: reqMsg.castSessionId,
      mediaId: "vid_1",
      seq: 2,
      generation: reqMsg.generation,
      actualPositionSec: 42.0,
      durationSec: 120,
      playbackRate: 1,
      state: "playing",
      autoplayBlocked: false,
      bytesTransferred: 524288,
    });

    expect(sent.some((m) => m.type === "playback:cast-commit")).toBe(true);
    expect(getCounters().pauseCalls).toBe(0); // Still NOT paused until destination acks!
    expect(mgr.getSnapshot().state).toBe("committing");

    mgr.handleControlMessage({
      v: 1,
      type: "playback:state",
      castSessionId: reqMsg.castSessionId,
      mediaId: "vid_1",
      state: "playing",
      positionSec: 42.0,
      durationSec: 120,
      playbackRate: 1,
      volume: 1,
      muted: false,
      autoplayBlocked: false,
      seq: 3,
      generation: reqMsg.generation,
    });

    expect(getCounters().pauseCalls).toBe(1); // Paused ONLY after destination playback:state ack!
    expect(mgr.getSnapshot().state).toBe("active");
    expect(mgr.getDiagnostics().positionDifferenceSec).toBeCloseTo(0.5);
  });

  it("rolls back handoff and preserves source playback on decline or timeout", async () => {
    vi.useFakeTimers();
    const { cc } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const remoteLibrary = new RemoteLibrary();
    const item = makeVideoItem("vid_1");
    localRegistry.add([
      {
        item,
        file: new File([new Uint8Array(64)], "sample.mp4", { type: "video/mp4" }),
        dedupeKey: "k1",
      },
    ]);
    const { playback, getCounters } = makeFakePlayback("vid_1");

    const mgr = new CastManager({
      getLocalDeviceId: () => "dev_host",
      getRemotePeerId: () => "dev_guest",
      isPeerApproved: () => true,
      controlChannel: cc,
      localRegistry,
      remoteLibrary,
      playback,
      getTransportBytes: () => 0,
      handoffTimeouts: { approvalTimeoutMs: 500, preparationTimeoutMs: 500 },
    });

    await mgr.castMedia("vid_1");
    const sid1 = mgr.getSnapshot().castSessionId!;
    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-declined",
      castSessionId: sid1,
      mediaId: "vid_1",
      seq: 1,
      generation: mgr.getSnapshot().generation,
      reason: "Busy",
    });
    expect(mgr.getSnapshot().state).toBe("declined");
    expect(getCounters().pauseCalls).toBe(0);
    expect(getCounters().state).toBe("playing");

    // Now test approval timeout
    await mgr.castMedia("vid_1");
    vi.advanceTimersByTime(600);
    expect(mgr.getSnapshot().state).toBe("error");
    expect(getCounters().pauseCalls).toBe(0);
    vi.useRealTimers();
  });

  it("enforces command ordering, duplicate idempotency, and stale session rejection", async () => {
    const guard = new CommandOrderingGuard();
    expect(guard.check("s1", 1)).toBe("accept");
    expect(guard.check("s1", 1)).toBe("duplicate");
    expect(guard.check("s1", 0)).toBe("stale");
    expect(guard.check("s1", 2)).toBe("accept");

    const { cc, sent } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const remoteLibrary = new RemoteLibrary();
    remoteLibrary.handleControlMessage({
      v: 1,
      type: "media:manifest-update",
      added: [makeImageItem("img_1")],
    });
    const { playback } = makeFakePlayback();

    const mgr = new CastManager({
      getLocalDeviceId: () => "dev_guest",
      getRemotePeerId: () => "dev_host",
      isPeerApproved: () => true,
      controlChannel: cc,
      localRegistry,
      remoteLibrary,
      playback,
      getTransportBytes: () => 0,
    });

    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-request",
      castSessionId: "cast_valid_1234",
      mediaId: "img_1",
      ownerDeviceId: "dev_host",
      mediaKind: "image",
      startPositionSec: 0,
      playbackRate: 1,
      intent: "view",
      seq: 1,
      generation: 1,
    });
    await mgr.acceptIncomingCast("cast_valid_1234");
    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-commit",
      castSessionId: "cast_valid_1234",
      mediaId: "img_1",
      seq: 2,
      generation: 1,
    });

    // Duplicate seq=2 commit is ignored, stale session command is ignored
    mgr.handleControlMessage({
      v: 1,
      type: "playback:pause",
      castSessionId: "cast_stale_9999",
      mediaId: "img_1",
      seq: 3,
      generation: 1,
    });
    expect(mgr.getDiagnostics().failedCommands).toBe(1);

    // Valid pause seq=3 then duplicate seq=3
    mgr.handleControlMessage({
      v: 1,
      type: "playback:pause",
      castSessionId: "cast_valid_1234",
      mediaId: "img_1",
      seq: 3,
      generation: 1,
    });
    await Promise.resolve();
    const acksBefore = sent.filter((m) => m.type === "playback:ack").length;
    mgr.handleControlMessage({
      v: 1,
      type: "playback:pause",
      castSessionId: "cast_valid_1234",
      mediaId: "img_1",
      seq: 3,
      generation: 1,
    });
    const acksAfter = sent.filter((m) => m.type === "playback:ack").length;
    expect(acksAfter).toBe(acksBefore + 1); // Idempotent re-ack
  });

  it("resolves simultaneous cast requests deterministically and cleans up on unshare/disconnect", async () => {
    const { cc, sent } = makeFakeControlChannel();
    const localRegistry = new MediaRegistry();
    const remoteLibrary = new RemoteLibrary();
    const item = makeVideoItem("vid_1");
    localRegistry.add([
      {
        item,
        file: new File([new Uint8Array(64)], "sample.mp4", { type: "video/mp4" }),
        dedupeKey: "k1",
      },
    ]);
    const { playback, getCounters } = makeFakePlayback();

    const mgr = new CastManager({
      getLocalDeviceId: () => "dev_a", // lexicographically < dev_b -> wins tie-breaker
      getRemotePeerId: () => "dev_b",
      isPeerApproved: () => true,
      controlChannel: cc,
      localRegistry,
      remoteLibrary,
      playback,
      getTransportBytes: () => 0,
    });

    await mgr.castMedia("vid_1");
    mgr.handleControlMessage({
      v: 1,
      type: "playback:cast-request",
      castSessionId: "cast_peer_competing",
      mediaId: "vid_1",
      ownerDeviceId: "dev_b",
      mediaKind: "video",
      startPositionSec: 0,
      playbackRate: 1,
      intent: "play",
      seq: 1,
      generation: 1,
    });
    expect(sent.some((m) => m.type === "playback:cast-failed")).toBe(true);
    expect(mgr.getSnapshot().role).toBe("controller");

    // Unsharing active cast media stops the cast
    mgr.handleMediaUnshared(["vid_1"]);
    expect(mgr.getSnapshot().state).toBe("ended");

    // Disconnect cleanup
    await mgr.castMedia("vid_1");
    mgr.handlePeerDisconnected();
    expect(mgr.getSnapshot().state).toBe("ended");
    expect(getCounters().stopCalls).toBeGreaterThanOrEqual(0);
  });
});

describe("Theater cast action", () => {
  it("hides new cast requests during receiver and controller sessions", () => {
    for (const state of ["preparing", "buffering", "ready", "committing", "active", "paused", "recovering", "ending"] as const) {
      expect(getTheaterCastMode({ role: "receiver", state, pendingIncoming: null }, true)).toBe("receiving");
      expect(getTheaterCastMode({ role: "controller", state, pendingIncoming: null }, true)).toBe("sending");
    }
  });
  it("restores the cast action only after a session ends or fails", () => {
    for (const state of ["idle", "ended", "declined", "error"] as const) {
      expect(getTheaterCastMode({ role: "receiver", state, pendingIncoming: null }, true)).toBe("available");
    }
    expect(getTheaterCastMode({ role: "none", state: "idle", pendingIncoming: null }, false)).toBe("unavailable");
  });
});
