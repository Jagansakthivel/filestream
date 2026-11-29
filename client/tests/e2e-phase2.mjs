import { chromium } from "playwright";

const APP_URL = process.env.APP_URL || "http://localhost:5179/dev-harness.html";

async function waitForText(page, selector, expected, timeout = 15000) {
  await page.waitForFunction(
    ({ sel, exp }) => document.querySelector(sel)?.textContent?.trim() === exp,
    { sel: selector, exp: expected },
    { timeout }
  );
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const report = {
    e2e: {},
    benchmarks: {
      indexing: {},
      thumbnailGenMs: [],
      thumbnailTransferMs: [],
      imageTransferMs: [],
      tenMiBTransfers: [],
      peakBufferedAmount: 0,
    },
    consoleErrors: [],
  };

  try {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

    host.on("pageerror", (e) => report.consoleErrors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => report.consoleErrors.push(`guest: ${e.message}`));

    await host.goto(APP_URL);
    await guest.goto(APP_URL);

    // 1. Create and pair devices
    await host.click("#btnCreate");
    await host.waitForFunction(() =>
      document.querySelector("#sessionInfo")?.textContent?.includes("PIN:")
    );
    const sessionText = await host.textContent("#sessionInfo");
    const pinMatch = /PIN:\s*(\d{4})/.exec(sessionText ?? "");
    const pin = pinMatch[1];

    await guest.fill("#pinInput", pin);
    await guest.click("#btnJoinPin");
    await host.waitForFunction(
      () => !document.querySelector("#btnApprove").disabled
    );
    await host.click("#btnApprove");

    await waitForText(host, "#dRtc", "connected");
    await waitForText(guest, "#dRtc", "connected");
    await waitForText(host, "#dCtrl", "open");
    await waitForText(guest, "#dCtrl", "open");
    await waitForText(host, "#dMedia", "open");
    await waitForText(guest, "#dMedia", "open");
    report.e2e.pairingAndWebRtc = "PASS";

    // 2. Share fixture media (real PNG + real 1.5s WebM generated in-browser)
    await host.evaluate(async () => {
      const engine = window.__FILESTREAM_ENGINE__;

      // Generate real PNG
      const imgCanvas = document.createElement("canvas");
      imgCanvas.width = 640;
      imgCanvas.height = 480;
      const ictx = imgCanvas.getContext("2d");
      ictx.fillStyle = "#2563eb";
      ictx.fillRect(0, 0, 640, 480);
      ictx.fillStyle = "#facc15";
      ictx.fillRect(160, 120, 320, 240);
      const pngBlob = await new Promise((r) => imgCanvas.toBlob(r, "image/png"));
      const pngFile = new File([pngBlob], "fixture-photo.png", {
        type: "image/png",
        lastModified: Date.now(),
      });

      // Generate real WebM video via MediaRecorder
      const vidCanvas = document.createElement("canvas");
      vidCanvas.width = 320;
      vidCanvas.height = 240;
      const vctx = vidCanvas.getContext("2d");
      const stream = vidCanvas.captureStream(24);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const stopped = new Promise((r) => (recorder.onstop = r));
      recorder.start();
      for (let f = 0; f < 24; f++) {
        vctx.fillStyle = f % 2 === 0 ? "#10b981" : "#059669";
        vctx.fillRect(0, 0, 320, 240);
        await new Promise((r) => setTimeout(r, 35));
      }
      recorder.stop();
      await stopped;
      const webmBlob = new Blob(chunks, { type: "video/webm" });
      const webmFile = new File([webmBlob], "fixture-clip.webm", {
        type: "video/webm",
        lastModified: Date.now(),
      });

      await engine.addLocalFiles([pngFile, webmFile]);
    });
    report.e2e.shareFixtureMedia = "PASS";

    // 3. Browse remote media manifest
    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length === 2
    );
    report.e2e.browseRemoteManifest = "PASS";

    // 4 & 5. Receive image thumbnail & video thumbnail
    const thumbCount = await guest.locator("#remoteList .media-item button.secondary").count();
    for (let i = 0; i < thumbCount; i++) {
      await guest.locator("#remoteList .media-item button.secondary").nth(i).click();
    }
    await guest.waitForFunction(() => {
      const imgs = Array.from(document.querySelectorAll("#remoteList img.thumb"));
      return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    }, null, { timeout: 15000 });
    report.e2e.imageThumbnail = "PASS";
    report.e2e.videoThumbnail = "PASS";

    // 6. Open remote image
    await guest.locator('#remoteList .media-item:has-text("fixture-photo.png") button:not(.secondary)').click();
    await guest.waitForFunction(() => {
      const img = document.querySelector("#imageViewer");
      return img && img.style.display !== "none" && img.complete && img.naturalWidth === 640;
    });
    report.e2e.openRemoteImage = "PASS";

    // 7. Play supported small video
    await guest.locator('#remoteList .media-item:has-text("fixture-clip.webm") button:not(.secondary)').click();
    await guest.waitForFunction(() => {
      const vid = document.querySelector("#videoPlayer");
      return vid && vid.style.display !== "none" && vid.readyState >= 2;
    }, null, { timeout: 15000 });
    await guest.evaluate(() => document.querySelector("#videoPlayer").play());
    report.e2e.playSmallVideo = "PASS";

    // 8. Cancel an active transfer
    const cancelRes = await guest.evaluate(async () => {
      const engine = window.__FILESTREAM_ENGINE__;
      const items = engine.remoteLibrary.query();
      const target = items[0];
      const { streamId, promise } = engine.rangeManager.requestRange({
        mediaId: target.id,
        offset: 0,
        length: target.size,
      });
      engine.rangeManager.cancelTransfer(streamId, "E2E cancel test");
      try {
        await promise;
        return "NOT_CANCELLED";
      } catch (e) {
        return e.name === "AbortError" ? "PASS" : `ERR:${e.message}`;
      }
    });
    report.e2e.cancelTransfer = cancelRes;

    // 9. Revoke media access (Unshare)
    await host.click("#btnClearLocal");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length === 0
    );
    report.e2e.revokeMediaAccess = "PASS";

    // 10. Disconnect & Reconnect WS (preserving healthy WebRTC)
    await guest.click("#btnReconnect");
    await waitForText(guest, "#dSignaling", "connected");
    await waitForText(guest, "#dRtc", "connected");
    report.e2e.reconnectAndPreserveRtc = "PASS";

    // --- BENCHMARKS (repeated 3x) ---
    for (const count of [10, 100, 500]) {
      const runs = [];
      for (let r = 0; r < 3; r++) {
        const ms = await host.evaluate(async (n) => {
          const engine = window.__FILESTREAM_ENGINE__;
          const files = [];
          for (let i = 0; i < n; i++) {
            files.push(
              new File([new Uint8Array([i & 0xff])], `bench_${i}.jpg`, {
                type: "image/jpeg",
                lastModified: 1732860000000 + i,
              })
            );
          }
          const res = await engine.localIndexer.indexFiles(files, new Set());
          return res.durationMs;
        }, count);
        runs.push(Number(ms.toFixed(2)));
      }
      report.benchmarks.indexing[count] = runs;
    }

    // Re-share 1 MiB image & 10 MiB binary item for repeated transfer benchmarks
    await host.evaluate(async () => {
      const engine = window.__FILESTREAM_ENGINE__;
      const c = document.createElement("canvas");
      c.width = 1280;
      c.height = 720;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#3b82f6";
      ctx.fillRect(0, 0, 1280, 720);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      const imgFile = new File([blob], "bench-hd.png", { type: "image/png" });

      const tenMb = new Uint8Array(10 * 1024 * 1024);
      for (let i = 0; i < tenMb.length; i += 4096) tenMb[i] = i & 0xff;
      const binFile = new File([tenMb], "bench-10mb.mp4", { type: "video/mp4" });

      await engine.addLocalFiles([imgFile, binFile]);
    });

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length === 2
    );

    // Thumbnail generation & transfer latency (3x)
    for (let r = 0; r < 3; r++) {
      const genMs = await host.evaluate(async () => {
        const engine = window.__FILESTREAM_ENGINE__;
        const item = engine.localRegistry.listAll().find((i) => i.filename === "bench-hd.png");
        const t0 = performance.now();
        await engine.thumbnailScheduler.requestLocal(item.id, "high");
        return performance.now() - t0;
      });
      report.benchmarks.thumbnailGenMs.push(Number(genMs.toFixed(2)));

      const xferMs = await guest.evaluate(async () => {
        const engine = window.__FILESTREAM_ENGINE__;
        const item = engine.remoteLibrary.query().find((i) => i.filename === "bench-hd.png");
        engine.thumbnailCache.delete(item.id);
        const t0 = performance.now();
        await engine.thumbnailScheduler.requestRemote(item.id, engine.controlChannel, "high");
        return performance.now() - t0;
      });
      report.benchmarks.thumbnailTransferMs.push(Number(xferMs.toFixed(2)));
    }

    // Full image transfer latency (3x)
    for (let r = 0; r < 3; r++) {
      const imgMs = await guest.evaluate(async () => {
        const engine = window.__FILESTREAM_ENGINE__;
        const item = engine.remoteLibrary.query().find((i) => i.filename === "bench-hd.png");
        const res = await engine.playback.imageViewer.load(item);
        return res.durationMs;
      });
      report.benchmarks.imageTransferMs.push(Number(imgMs.toFixed(2)));
    }

    // 10 MiB transfer latency (3x) to investigate SCTP ramp-up variance
    for (let r = 0; r < 3; r++) {
      const res = await guest.evaluate(async () => {
        const engine = window.__FILESTREAM_ENGINE__;
        const item = engine.remoteLibrary.query().find((i) => i.filename === "bench-10mb.mp4");
        const { promise } = engine.rangeManager.requestRange({
          mediaId: item.id,
          offset: 0,
          length: item.size,
        });
        const out = await promise;
        return {
          durationMs: Number(out.durationMs.toFixed(1)),
          throughputMiBs: Number(((out.bytes.byteLength / (1024 * 1024)) / (out.durationMs / 1000)).toFixed(2)),
        };
      });
      report.benchmarks.tenMiBTransfers.push(res);
    }

    const hostDiag = await host.evaluate(() =>
      window.__FILESTREAM_ENGINE__.getDiagnostics()
    );
    report.benchmarks.peakBufferedAmount = hostDiag.peakBufferedAmount;

    await host.click("#btnDisconnect");
    await guest.click("#btnDisconnect");
    await hostCtx.close();
    await guestCtx.close();

    console.log("PHASE2_E2E_REPORT:", JSON.stringify(report, null, 2));
    if (report.consoleErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("PHASE2_E2E_FAILED:", err);
  process.exit(1);
});
