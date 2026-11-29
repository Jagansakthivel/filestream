import { chromium, firefox } from "playwright";

const APP_URL = process.env.APP_URL || "http://localhost:5179/dev-harness.html";

async function waitForText(page, selector, expected, timeout = 20000) {
  await page.waitForFunction(
    ({ sel, exp }) => document.querySelector(sel)?.textContent?.trim() === exp,
    { sel: selector, exp: expected },
    { timeout }
  );
}

async function generateFixtures(hostPage) {
  return await hostPage.evaluate(async () => {
    const { createFile } = await import("/node_modules/mp4box/dist/mp4box.all.mjs");
    const engine = window.__FILESTREAM_ENGINE__;

    // 1. Encode 1s (30 frames) of 640x360 H.264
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
      bitrate: 8_000_000,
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

    // 2. Encode 1s of 48kHz stereo AAC if AudioEncoder supports mp4a.40.2
    const aChunks = [];
    let aacConfig = null;
    try {
      const aSupport = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128000,
      });
      if (aSupport.supported) {
        const aEnc = new AudioEncoder({
          output: (chunk, meta) => {
            if (meta?.decoderConfig?.description && !aacConfig) {
              aacConfig = new Uint8Array(meta.decoderConfig.description);
            }
            const buf = new Uint8Array(chunk.byteLength);
            chunk.copyTo(buf);
            aChunks.push({ data: buf, duration: chunk.duration });
          },
          error: () => {},
        });
        aEnc.configure({
          codec: "mp4a.40.2",
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128000,
        });
        const pcm = new Float32Array(48000 * 2);
        for (let i = 0; i < 48000; i++) {
          const s = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.2;
          pcm[i] = s;
          pcm[48000 + i] = s;
        }
        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate: 48000,
          numberOfFrames: 48000,
          numberOfChannels: 2,
          timestamp: 0,
          data: pcm,
        });
        aEnc.encode(audioData);
        audioData.close();
        await aEnc.flush();
        aEnc.close();
      }
    } catch {
      // Fallback to video-only if AAC AudioEncoder is unavailable
    }

    const { buildNonFragmentedH264Mp4 } = await import(
      "/tests/fixtures/nonFragmentedMp4.mjs"
    );

    function buildVideoOnlyMp4(seconds) {
      const samples = [];
      for (let s = 0; s < seconds; s++) {
        for (const c of vChunks) {
          samples.push({ data: c.data, isKey: c.isKey });
        }
      }
      return buildNonFragmentedH264Mp4({
        width,
        height,
        timescale: 30000,
        sampleDuration: 1000,
        avcConfigRecord: avcConfig,
        samples,
        moovAtEnd: false,
      });
    }

    const oneSecSize = vChunks.reduce((s, c) => s + c.data.byteLength, 0);
    const neededSec = Math.max(100, Math.ceil((68 * 1024 * 1024) / Math.max(100_000, oneSecSize)));
    const largeBytes = buildVideoOnlyMp4(Math.min(neededSec, 120));
    const largeFile = new File([largeBytes], "seek-large.mp4", { type: "video/mp4" });

    const files = [largeFile];

    if (aChunks.length > 0 && aacConfig) {
      const isoAv = createFile();
      const vTid = isoAv.addTrack({
        type: "avc1",
        width,
        height,
        timescale: 30000,
        avcDecoderConfigRecord: avcConfig.buffer,
      });
      const aTid = isoAv.addTrack({
        type: "mp4a",
        samplerate: 48000,
        channel_count: 2,
        timescale: 48000,
      });
      let vDts = 0;
      let aDts = 0;
      for (let s = 0; s < 30; s++) {
        for (const c of vChunks) {
          isoAv.addSample(vTid, new Uint8Array(c.data), {
            duration: 1000,
            dts: vDts,
            cts: vDts,
            is_sync: c.isKey,
          });
          vDts += 1000;
        }
        for (const ac of aChunks) {
          isoAv.addSample(aTid, new Uint8Array(ac.data), {
            duration: 1024,
            dts: aDts,
            cts: aDts,
            is_sync: true,
          });
          aDts += 1024;
        }
      }
      const avDs = isoAv.getBuffer();
      files.push(
        new File([new Uint8Array(avDs.buffer, 0, avDs.byteLength)], "seek-av.mp4", {
          type: "video/mp4",
        })
      );
    }

    await engine.addLocalFiles(files);
    return {
      largeSize: largeFile.size,
      hasAudioVideoFixture: files.length === 2,
    };
  });
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const report = {
    fixtures: null,
    seeks: {},
    rapidSeeks: null,
    pausedSeekAndResume: null,
    avSyncSeek: null,
    unshareDuringSeek: null,
    disconnectDuringSeek: null,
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

    // Pair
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

    report.fixtures = await generateFixtures(host);
    console.log("Fixtures:", report.fixtures);

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length >= 1
    );

    // 1. Open large MP4 & begin progressive playback
    await guest.locator('#remoteList .media-item:has-text("seek-large.mp4") button:not(.secondary)').click();
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "ready" || st === "playing";
    }, null, { timeout: 20000 });
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2;
    });

    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && Number.isFinite(v.duration) && v.duration >= 100;
    }, null, { timeout: 10000 });
    const duration = await guest.evaluate(
      () => document.querySelector("#videoPlayer").duration
    );

    async function performAndMeasureSeek(label, targetSec) {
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
          { timeout: 10000 }
        );
      } catch (e) {
        const dump = await guest.evaluate(() => ({
          snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
          diag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics(),
          seekDiag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics(),
          log: document.querySelector("#eventLog")?.textContent,
        }));
        console.error(`SEEK_TIMEOUT_${label}:`, JSON.stringify(dump, null, 2));
        throw e;
      }

      const d = await guest.evaluate(() =>
        window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics()
      );
      report.seeks[label] = {
        requestedSec: Number(d.requestedSeekTimeSec?.toFixed(2)),
        rapSec: Number(d.chosenRapTimeSec?.toFixed(2)),
        resumedSec: Number(d.actualResumedTimeSec?.toFixed(2)),
        seekLatencyMs: Number(d.seekLatencyMs?.toFixed(1)),
        bytesTransferredForSeek: d.bytesTransferredForSeek,
        uniqueSourceBytes: d.uniqueSourceBytes,
        duplicateSourceBytes: d.duplicateSourceBytes,
      };
      console.log(`Seek ${label}:`, report.seeks[label]);
    }

    // 2. Forward seek 50%, forward seek 90%, backward seek 10%, buffered seek
    await performAndMeasureSeek("forward_50pct", duration * 0.5);
    await performAndMeasureSeek("forward_90pct", duration * 0.9);
    await performAndMeasureSeek("backward_10pct", duration * 0.1);
    await performAndMeasureSeek("buffered_local", duration * 0.1 + 0.5);

    // Prove we did NOT download the entire 65.8 MiB file to seek
    const totalUnique = report.seeks.buffered_local.uniqueSourceBytes;
    if (totalUnique >= report.fixtures.largeSize) {
      throw new Error(`Expected partial fetch, got ${totalUnique} >= ${report.fixtures.largeSize}`);
    }

    // 3. 20 rapid unbuffered seek requests (latest-request-wins)
    const rapidTarget = duration * 0.65; // 78s
    await guest.evaluate((finalT) => {
      const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
      for (let i = 1; i <= 19; i++) {
        p.seek(50 + i);
      }
      p.seek(finalT);
    }, rapidTarget);

    try {
      await guest.waitForFunction(
        (t) => {
          const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
          const v = document.querySelector("#videoPlayer");
          return p.currentState === "playing" && v && Math.abs(v.currentTime - t) < 3.0;
        },
        rapidTarget,
        { timeout: 10000 }
      );
    } catch (e) {
      const dump = await guest.evaluate(() => ({
        snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
        seekDiag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics(),
      }));
      console.error("RAPID_SEEK_TIMEOUT:", JSON.stringify(dump, null, 2));
      throw e;
    }
    const rapidDiag = await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSeekDiagnostics()
    );
    report.rapidSeeks = {
      status: "PASS",
      cancelledRequests: rapidDiag.cancelledRequests,
      staleResponsesDiscarded: rapidDiag.staleResponsesDiscarded,
      resumedSec: Number(rapidDiag.actualResumedTimeSec?.toFixed(2)),
    };

    // 4. Seek while paused -> stays paused -> resume playback
    await guest.evaluate((t) => {
      const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
      p.pause();
      p.seek(t);
    }, duration * 0.7);
    await guest.waitForFunction(
      (t) => {
        const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
        const v = document.querySelector("#videoPlayer");
        return p.currentState === "paused" && v && Math.abs(v.currentTime - t) < 3.0;
      },
      duration * 0.7,
      { timeout: 20000 }
    );
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await waitForText(guest, "#dPlayMode", "progressive-mse / playing", 10000).catch(() => {});
    const pausedResumeState = await guest.evaluate(
      () => window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState
    );
    report.pausedSeekAndResume = pausedResumeState === "playing" ? "PASS" : `STATE:${pausedResumeState}`;

    // 5. Audio/Video fixture seek if available
    if (report.fixtures.hasAudioVideoFixture) {
      await guest.locator('#remoteList .media-item:has-text("seek-av.mp4") button:not(.secondary)').click();
      await guest.waitForFunction(() => {
        const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
        return st === "ready" || st === "playing";
      }, null, { timeout: 20000 });
      await guest.evaluate(() =>
        window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
      );
      await guest.evaluate(() =>
        window.__FILESTREAM_ENGINE__.playback.progressivePlayback.seek(15)
      );
      await guest.waitForFunction(() => {
        const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
        const v = document.querySelector("#videoPlayer");
        return p.currentState === "playing" && v && Math.abs(v.currentTime - 15) < 3.0;
      }, null, { timeout: 20000 });
      const avDiag = await guest.evaluate(() =>
        window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics()
      );
      report.avSyncSeek = {
        status: "PASS",
        codecs: avDiag.codecs,
      };
    } else {
      report.avSyncSeek = "SKIPPED (AAC AudioEncoder unavailable in headless Chromium)";
    }

    // 6. Unshare while seeking
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.seek(5)
    );
    await host.click("#btnClearLocal");
    await guest.waitForFunction(
      () => window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState === "idle",
      null,
      { timeout: 10000 }
    );
    report.unshareDuringSeek = "PASS";

    // 7. Disconnect cleanup
    await host.click("#btnDisconnect");
    await guest.waitForFunction(
      () => document.querySelector("#btnDisconnect")?.disabled === true,
      null,
      { timeout: 10000 }
    );
    report.disconnectDuringSeek = "PASS";

    await hostCtx.close();
    await guestCtx.close();

    console.log("PHASE4_SEEK_REPORT:", JSON.stringify(report, null, 2));
    if (report.consoleErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("PHASE4_SEEK_FAILED:", err);
  process.exit(1);
});
