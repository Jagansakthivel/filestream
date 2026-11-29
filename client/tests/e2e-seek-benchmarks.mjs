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

async function generateLargeNonFragmentedFixtures(hostPage) {
  return await hostPage.evaluate(async () => {
    const { buildNonFragmentedH264Mp4 } = await import(
      "/tests/fixtures/nonFragmentedMp4.mjs"
    );
    const engine = window.__FILESTREAM_ENGINE__;

    // Check audio encoder capabilities in headless Chromium
    const audioCaps = {
      aac: (
        await AudioEncoder.isConfigSupported({
          codec: "mp4a.40.2",
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128000,
        })
      ).supported,
      opus: (
        await AudioEncoder.isConfigSupported({
          codec: "opus",
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128000,
        })
      ).supported,
    };

    // Encode 1s (30 frames) of high-entropy 640x360 H.264 (~450 KB/s)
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
      bitrate: 4_000_000,
      framerate: 30,
      avc: { format: "avc" },
    });

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    for (let i = 0; i < 30; i++) {
      for (let y = 0; y < height; y += 24) {
        for (let x = 0; x < width; x += 24) {
          ctx.fillStyle = `rgb(${(x * 7 + i * 31) % 255}, ${(y * 11 + i * 17) % 255}, ${((x + y) * 3 + i * 53) % 255})`;
          ctx.fillRect(x, y, 24, 24);
        }
      }
      const frame = new VideoFrame(canvas, { timestamp: i * 33333, duration: 33333 });
      vEnc.encode(frame, { keyFrame: i === 0 });
      frame.close();
    }
    await vEnc.flush();
    vEnc.close();

    // Build 300s (~112+ MiB) non-fragmented MP4 (moov-at-start)
    const samples300 = [];
    for (let sec = 0; sec < 300; sec++) {
      for (let f = 0; f < 30; f++) {
        samples300.push(vChunks[f]);
      }
    }
    const mp4Large = buildNonFragmentedH264Mp4({
      width,
      height,
      timescale: 30000,
      sampleDuration: 1000,
      avcConfigRecord: avcConfig,
      samples: samples300,
      moovAtEnd: false,
    });

    // Build 120s (~45 MB) non-fragmented MP4 (moov-at-end)
    const samples120 = samples300.slice(0, 120 * 30);
    const mp4MoovEnd = buildNonFragmentedH264Mp4({
      width,
      height,
      timescale: 30000,
      sampleDuration: 1000,
      avcConfigRecord: avcConfig,
      samples: samples120,
      moovAtEnd: true,
    });

    const fileLarge = new File([mp4Large], "bench-100mb-moov-start.mp4", {
      type: "video/mp4",
    });
    const fileMoovEnd = new File([mp4MoovEnd], "bench-moov-end.mp4", {
      type: "video/mp4",
    });

    await engine.addLocalFiles([fileLarge, fileMoovEnd]);

    return {
      audioCaps,
      largeSize: fileLarge.size,
      moovEndSize: fileMoovEnd.size,
      // Export compact 1s GOP template so Firefox test can reuse if needed
      gopBytes: vChunks.map((c) => ({
        isKey: c.isKey,
        data: Array.from(c.data),
      })),
      avcConfig: Array.from(avcConfig),
    };
  });
}

async function measureSeek(guest, label, targetSec, fileSize) {
  await guest.evaluate((t) => {
    window.__FILESTREAM_ENGINE__.playback.progressivePlayback.seek(t);
  }, targetSec);

  try {
    await guest.waitForFunction(
      (t) => {
        const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
        const v = document.querySelector("#videoPlayer");
        return (
          (p.currentState === "playing" || p.currentState === "paused") &&
          v &&
          Math.abs(v.currentTime - t) < 3.0
        );
      },
      targetSec,
      { timeout: 15000 }
    );
  } catch (e) {
    const dump = await guest.evaluate(() => ({
      snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
      diag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics(),
      seekDiag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics(),
      log: document.querySelector("#eventLog")?.textContent,
    }));
    console.error(`SEEK_TIMEOUT_DUMP_${label}:`, JSON.stringify(dump, null, 2));
    throw e;
  }

  const d = await guest.evaluate(() =>
    window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics()
  );

  const entry = {
    label,
    targetSec: Number(targetSec.toFixed(2)),
    chosenRapTimeSec: Number(d.chosenRapTimeSec?.toFixed(2)),
    actualResumedTimeSec: Number(d.actualResumedTimeSec?.toFixed(2)),
    firstRequestedOffset: d.firstRequestedOffset,
    firstOffsetPct:
      d.firstRequestedOffset != null
        ? Number(((d.firstRequestedOffset / fileSize) * 100).toFixed(2))
        : null,
    seekLatencyMs: Number(d.seekLatencyMs?.toFixed(1)),
    bytesTransferredBeforeSeek: d.bytesTransferredBeforeSeek,
    bytesTransferredForSeek: d.bytesTransferredForSeek,
    totalTransportBytes: d.totalTransportBytes,
    uniqueSourceBytes: d.uniqueSourceBytes,
    reseekBytes: d.reseekBytes,
    duplicateSourceBytes: d.duplicateSourceBytes,
    cancelledBytes: d.cancelledBytes,
    protocolOverheadBytes: d.protocolOverheadBytes,
  };
  console.log(`Seek [${label}]:`, JSON.stringify(entry));
  return entry;
}

async function run() {
  const report = {
    chromium: {
      fixtures: null,
      largeMoovStart: [],
      moovEnd: [],
      evictedBackwardSeek: null,
      errors: [],
    },
    firefox: {
      supported: false,
      seeks: [],
      errors: [],
    },
  };

  let gopTemplate = null;

  // 1. Chromium Benchmarks
  const browser = await chromium.launch({ headless: true });
  try {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();
    host.on("pageerror", (e) => report.chromium.errors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => report.chromium.errors.push(`guest: ${e.message}`));

    await pairHostAndGuest(host, guest);
    const fx = await generateLargeNonFragmentedFixtures(host);
    gopTemplate = { gopBytes: fx.gopBytes, avcConfig: fx.avcConfig };
    report.chromium.fixtures = {
      audioCaps: fx.audioCaps,
      largeSize: fx.largeSize,
      moovEndSize: fx.moovEndSize,
    };
    console.log("Chromium Fixtures:", report.chromium.fixtures);

    if (fx.largeSize < 100 * 1024 * 1024) {
      throw new Error(`Expected >= 100 MiB fixture, got ${fx.largeSize}`);
    }

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 2
    );

    // Open >= 100 MiB moov-at-start file
    await guest
      .locator('#remoteList .media-item:has-text("bench-100mb-moov-start.mp4") button:not(.secondary)')
      .click();
    try {
      await guest.waitForFunction(() => {
        const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
        return st === "ready" || st === "playing";
      }, null, { timeout: 20000 });
    } catch (e) {
      const dump = await guest.evaluate(() => ({
        snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
        diag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics(),
        log: document.querySelector("#eventLog")?.textContent,
      }));
      console.error("READY_TIMEOUT_DUMP:", JSON.stringify(dump, null, 2));
      throw e;
    }
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2 && Number.isFinite(v.duration) && v.duration >= 299;
    }, null, { timeout: 15000 });

    const durLarge = await guest.evaluate(
      () => document.querySelector("#videoPlayer").duration
    );

    // 3 repetitions of unbuffered seeks across 50%, 90%, 10%, near-end
    const targets = [
      ["rep1_50pct", durLarge * 0.5],
      ["rep1_90pct", durLarge * 0.9],
      ["rep1_10pct", durLarge * 0.1],
      ["rep1_near_end", durLarge - 4],
      ["rep2_52pct", durLarge * 0.52],
      ["rep2_92pct", durLarge * 0.92],
      ["rep2_12pct", durLarge * 0.12],
      ["rep3_54pct", durLarge * 0.54],
      ["rep3_94pct", durLarge * 0.94],
      ["rep3_14pct", durLarge * 0.14],
    ];

    for (const [label, t] of targets) {
      const res = await measureSeek(guest, label, t, fx.largeSize);
      report.chromium.largeMoovStart.push(res);
      if (res.bytesTransferredForSeek > 3 * 1024 * 1024) {
        throw new Error(
          `Seek ${label} transferred ${res.bytesTransferredForSeek} bytes (> 3 MiB), expected O(1) jump`
        );
      }
    }

    // Backward seek to 0s (already-downloaded offset 0 -> tests reseek/cached behavior)
    report.chromium.evictedBackwardSeek = await measureSeek(
      guest,
      "backward_0s",
      0,
      fx.largeSize
    );

    // Switch to moov-at-end file
    await guest
      .locator('#remoteList .media-item:has-text("bench-moov-end.mp4") button:not(.secondary)')
      .click();
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "ready" || st === "playing";
    }, null, { timeout: 20000 });
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2 && Number.isFinite(v.duration) && v.duration >= 119;
    }, null, { timeout: 15000 });

    const durEnd = await guest.evaluate(
      () => document.querySelector("#videoPlayer").duration
    );
    for (const [label, t] of [
      ["moov_end_50pct", durEnd * 0.5],
      ["moov_end_90pct", durEnd * 0.9],
      ["moov_end_10pct", durEnd * 0.1],
    ]) {
      const res = await measureSeek(guest, label, t, fx.moovEndSize);
      report.chromium.moovEnd.push(res);
      if (res.bytesTransferredForSeek > 3 * 1024 * 1024) {
        throw new Error(
          `moov-at-end seek ${label} transferred ${res.bytesTransferredForSeek} bytes (> 3 MiB)`
        );
      }
    }

    if (report.chromium.errors.length > 0) {
      throw new Error(`Chromium console errors: ${report.chromium.errors.join("; ")}`);
    }
  } finally {
    await browser.close();
  }

  // 2. Firefox Progressive Seek Verification (using pre-encoded H.264 GOP template)
  const ff = await firefox.launch({ headless: true });
  try {
    const hostCtx = await ff.newContext();
    const guestCtx = await ff.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();
    host.on("pageerror", (e) => report.firefox.errors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => report.firefox.errors.push(`guest: ${e.message}`));

    await pairHostAndGuest(host, guest);
    const ffSize = await host.evaluate(async ({ gopBytes, avcConfig }) => {
      const { buildNonFragmentedH264Mp4 } = await import(
        "/tests/fixtures/nonFragmentedMp4.mjs"
      );
      const vChunks = gopBytes.map((c) => ({
        isKey: c.isKey,
        data: new Uint8Array(c.data),
      }));
      const samples = [];
      for (let sec = 0; sec < 120; sec++) {
        for (let f = 0; f < 30; f++) samples.push(vChunks[f]);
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
      const file = new File([mp4], "ff-bench.mp4", { type: "video/mp4" });
      await window.__FILESTREAM_ENGINE__.addLocalFiles([file]);
      return file.size;
    }, gopTemplate);

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 1
    );
    await guest
      .locator('#remoteList .media-item:has-text("ff-bench.mp4") button:not(.secondary)')
      .click();
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "ready" || st === "playing";
    }, null, { timeout: 20000 });
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2 && Number.isFinite(v.duration) && v.duration >= 119;
    }, null, { timeout: 15000 });

    const durFf = await guest.evaluate(
      () => document.querySelector("#videoPlayer").duration
    );
    report.firefox.supported = true;
    report.firefox.seeks.push(
      await measureSeek(guest, "ff_50pct", durFf * 0.5, ffSize)
    );
    report.firefox.seeks.push(
      await measureSeek(guest, "ff_90pct", durFf * 0.9, ffSize)
    );
  } finally {
    await ff.close();
  }

  console.log("BENCHMARK_REPORT_JSON:", JSON.stringify(report, null, 2));
}

run().catch((err) => {
  console.error("BENCHMARK_FAILED:", err);
  process.exit(1);
});
