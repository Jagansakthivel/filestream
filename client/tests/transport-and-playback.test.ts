import { describe, expect, it } from "vitest";
import { encodeBinaryChunkFrame } from "@filestream/protocol/media";
import { MediaRegistry } from "../src/core/media/MediaRegistry.js";
import { ImageViewer } from "../src/core/playback/ImageViewer.js";
import { ChunkScheduler } from "../src/core/transport/ChunkScheduler.js";
import { ControlChannel } from "../src/core/transport/ControlChannel.js";
import { FlowController } from "../src/core/transport/FlowController.js";
import { MediaChannel } from "../src/core/transport/MediaChannel.js";
import { RangeRequestManager } from "../src/core/transport/RangeRequestManager.js";
import { ObjectUrlRegistry } from "../src/utils/objectUrls.js";

function createMockChannelPair() {
  const listenersA = new Map<string, Set<(ev: any) => void>>();
  const listenersB = new Map<string, Set<(ev: any) => void>>();

  const makeSide = (
    own: Map<string, Set<(ev: any) => void>>,
    peer: Map<string, Set<(ev: any) => void>>
  ) =>
    ({
      readyState: "open",
      binaryType: "arraybuffer",
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      addEventListener(type: string, fn: (ev: any) => void) {
        let s = own.get(type);
        if (!s) {
          s = new Set();
          own.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener(type: string, fn: (ev: any) => void) {
        own.get(type)?.delete(fn);
      },
      send(data: string | ArrayBuffer | Uint8Array) {
        const payload =
          data instanceof Uint8Array
            ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
            : data;
        queueMicrotask(() => {
          for (const fn of peer.get("message") ?? []) {
            fn({ data: payload });
          }
        });
      },
    }) as unknown as RTCDataChannel;

  return {
    dcA: makeSide(listenersA, listenersB),
    dcB: makeSide(listenersB, listenersA),
  };
}

describe("Binary Transport, Framing, Backpressure, & Limits", () => {
  it("transfers byte ranges end-to-end with FSM1 framing and rejects unshared media", async () => {
    const ctrlPair = createMockChannelPair();
    const mediaPair = createMockChannelPair();

    const hostCtrl = new ControlChannel();
    const guestCtrl = new ControlChannel();
    hostCtrl.attach(ctrlPair.dcA);
    guestCtrl.attach(ctrlPair.dcB);

    const hostMedia = new MediaChannel();
    const guestMedia = new MediaChannel();
    hostMedia.attach(mediaPair.dcA);
    guestMedia.attach(mediaPair.dcB);

    const payloadBytes = new Uint8Array(40_000);
    for (let i = 0; i < payloadBytes.length; i++) payloadBytes[i] = i & 0xff;

    const hostReg = new MediaRegistry();
    hostReg.add([
      {
        item: {
          id: "m_test_1",
          filename: "sample.jpg",
          mimeType: "image/jpeg",
          size: payloadBytes.byteLength,
          lastModified: 1,
        },
        file: new File([payloadBytes], "sample.jpg", { type: "image/jpeg" }),
        dedupeKey: "sample.jpg:40000:1",
      },
    ]);

    const hostFlow = new FlowController(1024 * 1024, 256 * 1024);
    const hostSched = new ChunkScheduler(
      () => hostMedia.channel,
      () => 65536,
      hostFlow
    );
    const hostMgr = new RangeRequestManager(
      hostCtrl,
      hostSched,
      4,
      64 * 1024 * 1024,
      5000,
      hostReg
    );
    hostCtrl.on("message", (m) => hostMgr.handleControlMessage(m));

    const guestFlow = new FlowController(1024 * 1024, 256 * 1024);
    const guestSched = new ChunkScheduler(
      () => guestMedia.channel,
      () => 65536,
      guestFlow
    );
    const guestMgr = new RangeRequestManager(
      guestCtrl,
      guestSched,
      4,
      100_000, // 100 KB limit for test
      5000,
      new MediaRegistry()
    );
    guestCtrl.on("message", (m) => guestMgr.handleControlMessage(m));
    guestMedia.on("chunk", ({ header, payload }) =>
      guestMgr.handleIncomingChunk(header, payload)
    );

    // 1. Valid byte-range request
    const { promise } = guestMgr.requestRange({
      mediaId: "m_test_1",
      offset: 1000,
      length: 20_000,
      preferredChunkSize: 16384,
    });
    const res = await promise;
    expect(res.bytes.byteLength).toBe(20_000);
    expect(res.bytes).toEqual(payloadBytes.subarray(1000, 21_000));

    // 2. Unshared mediaId rejected
    await expect(
      guestMgr.requestRange({
        mediaId: "m_not_shared",
        offset: 0,
        length: 1024,
      }).promise
    ).rejects.toThrow(/NOT_FOUND/);

    // 3. Oversized payload rejected before transfer
    expect(() =>
      guestMgr.requestRange({
        mediaId: "m_test_1",
        offset: 0,
        length: 200_000, // > 100_000 limit
      })
    ).toThrow(/exceeds memory limit/);
  });

  it("rejects out-of-order / duplicate FSM1 chunks and supports cancellation & timeouts", async () => {
    const ctrlPair = createMockChannelPair();
    const guestCtrl = new ControlChannel();
    guestCtrl.attach(ctrlPair.dcB);

    const mgr = new RangeRequestManager(
      guestCtrl,
      new ChunkScheduler(() => null, () => 65536, new FlowController()),
      4,
      1024 * 1024,
      40, // 40ms timeout
      new MediaRegistry()
    );

    // Timeout check
    const { promise: timeoutPromise } = mgr.requestRange({
      mediaId: "m_1",
      offset: 0,
      length: 1024,
    });
    await expect(timeoutPromise).rejects.toThrow(/timed out/);

    // Out-of-order chunk rejection
    const { streamId, promise: orderPromise } = mgr.requestRange({
      mediaId: "m_1",
      offset: 0,
      length: 1024,
    });
    const badFrame = encodeBinaryChunkFrame(
      { streamId, chunkSeq: 1, byteOffset: 0, isLastChunk: true },
      new Uint8Array([1, 2, 3])
    );
    expect(badFrame.byteLength).toBe(27);
    mgr.handleIncomingChunk(
      {
        streamId,
        chunkSeq: 1,
        byteOffset: 0,
        payloadLength: 3,
        isLastChunk: true,
      },
      new Uint8Array([1, 2, 3])
    );
    await expect(orderPromise).rejects.toThrow(/sequence\/offset mismatch/);

    // Cancellation check
    const { streamId: cancelId, promise: cancelPromise } = mgr.requestRange({
      mediaId: "m_1",
      offset: 0,
      length: 1024,
    });
    mgr.cancelTransfer(cancelId, "User cancelled");
    await expect(cancelPromise).rejects.toThrow(/User cancelled/);
  });

  it("enforces backpressure via FlowController and rejects unsupported image formats", async () => {
    const flow = new FlowController(1000, 200);
    const listeners = new Map<string, Set<() => void>>();
    const mockDc = {
      readyState: "open" as RTCDataChannelState,
      bufferedAmount: 1500,
      bufferedAmountLowThreshold: 0,
      addEventListener(type: string, fn: () => void) {
        let s = listeners.get(type);
        if (!s) {
          s = new Set();
          listeners.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };

    flow.configureChannel(mockDc);
    expect(mockDc.bufferedAmountLowThreshold).toBe(200);

    let resolved = false;
    const waitP = flow
      .waitForCapacity(mockDc as unknown as RTCDataChannel)
      .then(() => {
        resolved = true;
      });
    await new Promise((r) => setTimeout(r, 10));
    expect(resolved).toBe(false);

    mockDc.bufferedAmount = 100;
    for (const fn of listeners.get("bufferedamountlow") ?? []) fn();
    await waitP;
    expect(resolved).toBe(true);
    expect(flow.peakBufferedAmount).toBe(1500);

    // ImageViewer rejects unsupported format (e.g. SVG)
    const viewer = new ImageViewer(
      {} as RangeRequestManager,
      new ObjectUrlRegistry(),
      1024 * 1024
    );
    await expect(
      viewer.load({
        id: "m_svg",
        filename: "bad.svg",
        mimeType: "image/svg+xml",
        size: 100,
        lastModified: 1,
      })
    ).rejects.toThrow(/Unsupported image MIME/);
  });
});
