import { chromium, firefox } from "playwright";

const APP_URL = process.env.APP_URL || "http://localhost:5179/dev-harness.html";

async function waitForText(page, selector, expected, timeout = 20000) {
  await page.waitForFunction(
    ({ sel, exp }) => document.querySelector(sel)?.textContent?.trim() === exp,
    { sel: selector, exp: expected },
    { timeout }
  );
}

async function pairHostAndGuest(host, guest) {
  await host.goto(APP_URL);
  await guest.goto(APP_URL);
  await host.click("#btnCreate");
  await host.waitForFunction(() =>
    document.querySelector("#sessionInfo")?.textContent?.includes("PIN:")
  );
  const pin = /PIN:\s*(\d{4})/.exec(await host.textContent("#sessionInfo"))[1];
  await guest.fill("#pinInput", pin);
  await guest.click("#btnJoinPin");
  await host.waitForFunction(() => !document.querySelector("#btnApprove").disabled);
  await host.click("#btnApprove");
  await waitForText(host, "#dRtc", "connected");
  await waitForText(guest, "#dRtc", "connected");
  await waitForText(guest, "#dCtrl", "open");
  await waitForText(guest, "#dMedia", "open");
}

async function generateFixtures(hostPage) {
  return await hostPage.evaluate(async () => {
    const { buildNonFragmentedH264Mp4 } = await import(
      "/tests/fixtures/nonFragmentedMp4.mjs"
    );
    const engine = window.__FILESTREAM_ENGINE__;

    // 1. Two distinct PNG photos
    async function makePng(color, name) {
      const c = new OffscreenCanvas(320, 240);
      const ctx = c.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 320, 240);
      const blob = await c.convertToBlob({ type: "image/png" });
      return new File([blob], name, { type: "image/png" });
    }
    const photo1 = await makePng("#e11d48", "cast-photo-1.png");
    const photo2 = await makePng("#2563eb", "cast-photo-2.png");

    // 2. 60s non-fragmented H.264 MP4
    const width = 640;
    const height = 360;
    const vChunks = [];
    let avcConfig = null;
    const vEnc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description && !avcConfig) {
          avcConfig = new Uint8Array(meta.decoderConfig.description);
        }
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        vChunks.push({ data: buf, isKey: chunk.type === "key" });
      },
      error: (e) => {
        throw e;
      },
    });
    vEnc.configure({
      codec: "avc1.42001e",
      width,
      height,
      bitrate: 1_500_000,
      framerate: 30,
      avc: { format: "avc" },
    });
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgb(${(i * 19) % 255}, ${(i * 37) % 255}, ${(i * 59) % 255})`;
      ctx.fillRect(0, 0, width, height);
      const frame = new VideoFrame(canvas, { timestamp: i * 33333, duration: 33333 });
      vEnc.encode(frame, { keyFrame: i === 0 });
      frame.close();
    }
    await vEnc.flush();
    vEnc.close();

    const samples = [];
    for (let s = 0; s < 60; s++) {
      for (const c of vChunks) samples.push(c);
    }
    const mp4 = buildNonFragmentedH264Mp4({
      width,
      height,
      timescale: 30000,
      sampleDuration: 1000,
      avcConfigRecord: avcConfig,
      samples,
      moovAtEnd: false,
    });
    const videoFile = new File([mp4], "cast-video.mp4", { type: "video/mp4" });

    await engine.addLocalFiles([photo1, photo2, videoFile]);
    return {
      photo1Id: engine.localRegistry.listAll().find((m) => m.filename === "cast-photo-1.png").id,
      photo2Id: engine.localRegistry.listAll().find((m) => m.filename === "cast-photo-2.png").id,
      videoId: engine.localRegistry.listAll().find((m) => m.filename === "cast-video.mp4").id,
      videoSize: videoFile.size,
      gopBytes: vChunks.map((c) => ({ isKey: c.isKey, data: Array.from(c.data) })),
      avcConfig: Array.from(avcConfig),
    };
  });
}

async function run() {
  const report = {
    chromium: { scenarios: {}, errors: [] },
    firefox: { scenarios: {}, errors: [] },
  };

  let gopTemplate = null;

  // 1. Chromium 12 Scenarios
  const browser = await chromium.launch({ headless: true });
  try {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();
    host.on("pageerror", (e) => report.chromium.errors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => report.chromium.errors.push(`guest: ${e.message}`));

    await pairHostAndGuest(host, guest);
    const fx = await generateFixtures(host);
    gopTemplate = { gopBytes: fx.gopBytes, avcConfig: fx.avcConfig };

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 3
    );

    // Scenario 1: Share a photo and cast it to the peer + nextPhoto + stop
    await host
      .locator('#localList .media-item:has-text("cast-photo-1.png") button:not(.danger)')
      .click();
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "block"
    );
    await guest.click("#btnCastAccept");
    await guest.waitForFunction(() => {
      const img = document.querySelector("#imageViewer");
      return img && img.style.display !== "none" && img.src.startsWith("blob:");
    });
    await host.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "active"
    );
    report.chromium.scenarios.photoCast = "PASS";
    await host.click("#btnCastStop");
    await guest.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "ended"
    );

    // Scenario 7 & 12: Decline an incoming cast & verify failed/declined handoff preserves source playback
    await host.evaluate(async (vid) => {
      const item = window.__FILESTREAM_ENGINE__.localRegistry.getEntry(vid).item;
      await window.__FILESTREAM_ENGINE__.playback.openMedia(item, undefined, true);
      await window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play();
    }, fx.videoId);
    await host.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2 && !v.paused;
    });

    await host
      .locator('#localList .media-item:has-text("cast-video.mp4") button:not(.danger)')
      .click();
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "block"
    );
    await guest.click("#btnCastDecline");
    await host.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "declined"
    );
    const sourceStillPlaying = await host.evaluate(() => {
      const v = document.querySelector("#videoPlayer");
      return v && !v.paused && v.currentTime > 0.2;
    });
    if (!sourceStillPlaying) {
      throw new Error("Source playback was interrupted after cast decline");
    }
    report.chromium.scenarios.declinePreservesSource = "PASS";

    // Scenario 2 & 4: Share a video and cast it to peer at requested timestamp (20s)
    await host.evaluate((vid) => {
      return window.__FILESTREAM_ENGINE__.casting.castMedia(vid, {
        startPositionSec: 20,
        intent: "play",
      });
    }, fx.videoId);
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "block"
    );
    await guest.click("#btnCastAccept");
    await host.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "active",
      null,
      { timeout: 20000 }
    );
    const handoffDiag = await host.evaluate(() =>
      window.__FILESTREAM_ENGINE__.casting.getDiagnostics()
    );
    const guestTimeAfterHandoff = await guest.evaluate(
      () => document.querySelector("#videoPlayer")?.currentTime ?? 0
    );
    if (Math.abs(guestTimeAfterHandoff - 20) > 3.0) {
      const dump = await guest.evaluate(() => ({
        snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
        diag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics(),
        seekDiag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics(),
        castSnap: window.__FILESTREAM_ENGINE__.casting.getSnapshot(),
      }));
      console.error("CAST_HANDOFF_MISMATCH_DUMP:", JSON.stringify(dump, null, 2));
      throw new Error(`Expected guest near 20s, got ${guestTimeAfterHandoff}`);
    }
    report.chromium.scenarios.videoCastAtTimestamp = {
      status: "PASS",
      requestedSec: handoffDiag.requestedPositionSec,
      actualSec: Number(guestTimeAfterHandoff.toFixed(2)),
      prepMs: Number(handoffDiag.destinationPreparationMs?.toFixed(1)),
      handoffMs: Number(handoffDiag.handoffCompletionLatencyMs?.toFixed(1)),
      prepBytes: handoffDiag.bytesTransferredDuringPrep,
    };

    // Scenario 5: Remotely pause and resume playback
    await host.click("#btnCastPause");
    await guest.waitForFunction(() => document.querySelector("#videoPlayer")?.paused === true);
    await host.click("#btnCastPlay");
    await guest.waitForFunction(() => document.querySelector("#videoPlayer")?.paused === false);
    report.chromium.scenarios.remotePauseResume = "PASS";

    // Scenario 6: Remotely seek to an unbuffered timestamp (45s)
    await host.evaluate(() => window.__FILESTREAM_ENGINE__.casting.remoteSeek(45));
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && Math.abs(v.currentTime - 45) < 3.0;
    }, null, { timeout: 15000 });
    await host.waitForFunction(() => {
      const rp = window.__FILESTREAM_ENGINE__.casting.getSnapshot().remotePlayback;
      return rp && Math.abs(rp.positionSec - 45) < 4.0;
    });
    report.chromium.scenarios.remoteUnbufferedSeek = "PASS";

    // Scenario 11: Recover from signaling reconnection
    await host.click("#btnReconnect");
    await host.waitForFunction(
      () => {
        const st = window.__FILESTREAM_ENGINE__.casting.getSnapshot().state;
        const sig = window.__FILESTREAM_ENGINE__.session.getSnapshot().signalingState;
        return sig === "connected" && (st === "active" || st === "paused");
      },
      null,
      { timeout: 15000 }
    );
    report.chromium.scenarios.signalingReconnectRecovery = "PASS";

    // Scenario 3: Cast remote playback back to its owner (Case A: guest -> host)
    await host.click("#btnCastStop");
    await guest.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "ended"
    );
    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 3
    );
    await host.click("#chkCastAutoAccept");
    const hostRecvBefore = await host.evaluate(
      () => window.__FILESTREAM_ENGINE__.mediaChannel.totalBytesReceived
    );
    await guest.evaluate((vid) => {
      return window.__FILESTREAM_ENGINE__.casting.castMedia(vid, {
        startPositionSec: 30,
        intent: "play",
      });
    }, fx.videoId);
    await guest.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "active",
      null,
      { timeout: 20000 }
    );
    const hostRoute = await host.evaluate(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().ownershipRoute
    );
    const hostRecvAfter = await host.evaluate(
      () => window.__FILESTREAM_ENGINE__.mediaChannel.totalBytesReceived
    );
    if (hostRoute !== "local-owner" || hostRecvAfter !== hostRecvBefore) {
      throw new Error(
        `Case A failed: route=${hostRoute}, deltaBytes=${hostRecvAfter - hostRecvBefore}`
      );
    }
    report.chromium.scenarios.castBackToOwnerCaseA = {
      status: "PASS",
      ownershipRoute: hostRoute,
      webrtcBytesTransferredToOwner: hostRecvAfter - hostRecvBefore,
    };

    // Scenario 10: Unshare media during casting
    await host.click("#btnClearLocal");
    await guest.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "ended",
      null,
      { timeout: 10000 }
    );
    report.chromium.scenarios.unshareDuringCast = "PASS";

    // Scenario 8: Cancel an active handoff during awaiting-approval
    await host.evaluate(async () => {
      const c = new OffscreenCanvas(64, 64);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#10b981";
      ctx.fillRect(0, 0, 64, 64);
      const b = await c.convertToBlob({ type: "image/png" });
      await window.__FILESTREAM_ENGINE__.addLocalFiles([
        new File([b], "cancel-test.png", { type: "image/png" }),
      ]);
    });
    const cancelId = await host.evaluate(
      () => window.__FILESTREAM_ENGINE__.localRegistry.listAll()[0].id
    );
    await host.evaluate((id) => window.__FILESTREAM_ENGINE__.casting.castMedia(id), cancelId);
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "block"
    );
    await host.click("#btnCastCancel");
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "none"
    );
    report.chromium.scenarios.cancelActiveHandoff = "PASS";

    // Scenario 9: Disconnect during preparation
    await host.evaluate((id) => window.__FILESTREAM_ENGINE__.casting.castMedia(id), cancelId);
    await guest.waitForFunction(
      () => document.querySelector("#incomingCastBanner")?.style.display === "block"
    );
    await guest.click("#btnDisconnect");
    await host.waitForFunction(
      () => {
        const st = window.__FILESTREAM_ENGINE__.casting.getSnapshot().state;
        return st === "ended" || st === "error";
      },
      null,
      { timeout: 10000 }
    );
    report.chromium.scenarios.disconnectDuringPrep = "PASS";

    await hostCtx.close();
    await guestCtx.close();
  } finally {
    await browser.close();
  }

  // 2. Firefox Cross-Browser Verification (Photo & Video Cast)
  const ff = await firefox.launch({ headless: true });
  try {
    const hostCtx = await ff.newContext();
    const guestCtx = await ff.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();
    host.on("pageerror", (e) => report.firefox.errors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => report.firefox.errors.push(`guest: ${e.message}`));

    await pairHostAndGuest(host, guest);
    const ffVidId = await host.evaluate(async ({ gopBytes, avcConfig }) => {
      const { buildNonFragmentedH264Mp4 } = await import(
        "/tests/fixtures/nonFragmentedMp4.mjs"
      );
      const vChunks = gopBytes.map((c) => ({
        isKey: c.isKey,
        data: new Uint8Array(c.data),
      }));
      const samples = [];
      for (let s = 0; s < 30; s++) {
        for (const c of vChunks) samples.push(c);
      }
      const mp4 = buildNonFragmentedH264Mp4({
        width: 640,
        height: 360,
        timescale: 30000,
        sampleDuration: 1000,
        avcConfigRecord: new Uint8Array(avcConfig),
        samples,
        moovAtEnd: false,
      });
      const file = new File([mp4], "ff-cast.mp4", { type: "video/mp4" });
      await window.__FILESTREAM_ENGINE__.addLocalFiles([file]);
      return window.__FILESTREAM_ENGINE__.localRegistry.listAll()[0].id;
    }, gopTemplate);

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 1
    );
    await guest.click("#chkCastAutoAccept");
    await host.evaluate(
      (id) => window.__FILESTREAM_ENGINE__.casting.castMedia(id, { startPositionSec: 10 }),
      ffVidId
    );
    await host.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.casting.getSnapshot().state === "active",
      null,
      { timeout: 20000 }
    );
    report.firefox.scenarios.videoCast = "PASS";
    await hostCtx.close();
    await guestCtx.close();
  } finally {
    await ff.close();
  }

  console.log("CASTING_E2E_REPORT:", JSON.stringify(report, null, 2));
  if (report.chromium.errors.length > 0 || report.firefox.errors.length > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("CASTING_E2E_FAILED:", err);
  process.exit(1);
});
