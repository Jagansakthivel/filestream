import { chromium, firefox } from "playwright";

const APP_URL = process.env.APP_URL || "http://localhost:5179/dev-harness.html";

async function waitForText(page, selector, expected, timeout = 20000) {
  await page.waitForFunction(
    ({ sel, exp }) => document.querySelector(sel)?.textContent?.trim() === exp,
    { sel: selector, exp: expected },
    { timeout }
  );
}

/**
 * Generates real playable H.264 MP4 fixtures inside the browser using WebCodecs VideoEncoder + mp4box.
 */
async function generateAndShareFixtures(hostPage) {
  return await hostPage.evaluate(async () => {
    const { createFile, DataStream, MP4BoxBuffer } = await import("/node_modules/mp4box/dist/mp4box.all.mjs");
    const engine = window.__FILESTREAM_ENGINE__;

    // Encode 30 frames (1 second @ 30fps) of 640x360 H.264 with high-entropy pixels so size is substantial
    const width = 640;
    const height = 360;
    const encodedChunks = [];
    let avcConfig = null;

    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description && !avcConfig) {
          avcConfig = new Uint8Array(meta.decoderConfig.description);
        }
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        encodedChunks.push({
          data: buf,
          isKey: chunk.type === "key",
          duration: chunk.duration ?? 33333,
        });
      },
      error: (e) => {
        throw e;
      },
    });

    encoder.configure({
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
      // Draw high-detail grid so H.264 frames carry realistic bitrate
      for (let y = 0; y < height; y += 24) {
        for (let x = 0; x < width; x += 24) {
          ctx.fillStyle = `rgb(${(x * 7 + i * 31) % 255}, ${(y * 11 + i * 17) % 255}, ${((x + y) * 3 + i * 53) % 255})`;
          ctx.fillRect(x, y, 24, 24);
        }
      }
      const frame = new VideoFrame(canvas, { timestamp: i * 33333, duration: 33333 });
      encoder.encode(frame, { keyFrame: i === 0 });
      frame.close();
    }
    await encoder.flush();
    encoder.close();

    function buildMp4(repeatSeconds) {
      const iso = createFile();
      const trackId = iso.addTrack({
        type: "avc1",
        width,
        height,
        timescale: 30000,
        avcDecoderConfigRecord: avcConfig.buffer,
      });
      let dts = 0;
      for (let sec = 0; sec < repeatSeconds; sec++) {
        for (const c of encodedChunks) {
          iso.addSample(trackId, new Uint8Array(c.data), {
            duration: 1000,
            dts,
            cts: dts,
            is_sync: c.isKey,
          });
          dts += 1000;
        }
      }
      const ds = iso.getBuffer();
      return new Uint8Array(ds.buffer, 0, ds.byteLength);
    }

    // 1. Standard H.264 MP4 (40 seconds)
    const stdBytes = buildMp4(40);
    const stdFile = new File([stdBytes], "h264-40s.mp4", { type: "video/mp4" });

    // 2. Large H.264 MP4 (> 64 MiB so Blob fallback cannot be used; must stream progressively!)
    // Repeat until >= 66 MiB
    const oneSecSize = encodedChunks.reduce((s, c) => s + c.data.byteLength, 0);
    const neededSeconds = Math.max(45, Math.ceil((68 * 1024 * 1024) / Math.max(100_000, oneSecSize)));
    const largeBytes = buildMp4(Math.min(neededSeconds, 180));
    const largeFile = new File([largeBytes], "large-h264.mp4", { type: "video/mp4" });

    // 3. MP4 with moov at the end (place ftyp + mdat + moov)
    function moveMoovToEnd(mp4Bytes) {
      const view = new DataView(mp4Bytes.buffer, mp4Bytes.byteOffset, mp4Bytes.byteLength);
      const ftypSize = view.getUint32(0, false);
      const box2Size = view.getUint32(ftypSize, false);
      const box2Type = String.fromCharCode(
        mp4Bytes[ftypSize + 4], mp4Bytes[ftypSize + 5], mp4Bytes[ftypSize + 6], mp4Bytes[ftypSize + 7]
      );
      if (box2Type !== "moov") return mp4Bytes;

      const ftyp = mp4Bytes.slice(0, ftypSize);
      const moov = mp4Bytes.slice(ftypSize, ftypSize + box2Size);
      const mdat = mp4Bytes.slice(ftypSize + box2Size);

      // Adjust stco chunk offsets by -moov.byteLength (since moov moved after mdat)
      const mdatShift = -moov.byteLength;
      const mView = new DataView(moov.buffer);
      for (let i = 0; i + 16 < moov.byteLength; i++) {
        if (
          moov[i + 4] === 0x73 &&
          moov[i + 5] === 0x74 &&
          moov[i + 6] === 0x63 &&
          moov[i + 7] === 0x6f
        ) {
          const count = mView.getUint32(i + 12, false);
          for (let j = 0; j < count; j++) {
            const offPos = i + 16 + j * 4;
            mView.setUint32(offPos, mView.getUint32(offPos, false) + mdatShift, false);
          }
          break;
        }
      }
      const out = new Uint8Array(ftyp.byteLength + mdat.byteLength + moov.byteLength);
      out.set(ftyp, 0);
      out.set(mdat, ftyp.byteLength);
      out.set(moov, ftyp.byteLength + mdat.byteLength);
      return out;
    }

    const moovEndBytes = moveMoovToEnd(stdBytes);
    const moovEndFile = new File([moovEndBytes], "moov-end.mp4", { type: "video/mp4" });

    // 4. Malformed MP4
    const badBytes = new Uint8Array(4096);
    crypto.getRandomValues(badBytes);
    const badFile = new File([badBytes], "malformed.mp4", { type: "video/mp4" });

    await engine.addLocalFiles([stdFile, largeFile, moovEndFile, badFile]);
    return {
      stdSize: stdFile.size,
      largeSize: largeFile.size,
      moovEndSize: moovEndFile.size,
      badSize: badFile.size,
    };
  });
}

async function runChromiumSuite() {
  const browser = await chromium.launch({ headless: true });
  const results = {
    browser: "chromium",
    fixtures: null,
    largeMp4Streaming: null,
    moovEndStreaming: null,
    malformedMp4: null,
    pauseResumeSeek: null,
    unshareDuringPlayback: null,
    consoleErrors: [],
  };

  try {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

    host.on("pageerror", (e) => results.consoleErrors.push(`host: ${e.message}`));
    guest.on("pageerror", (e) => results.consoleErrors.push(`guest: ${e.message}`));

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

    results.fixtures = await generateAndShareFixtures(host);
    console.log("Generated fixtures:", results.fixtures);

    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length === 4
    );

    // A. Stream large-h264.mp4 progressively
    await guest.locator('#remoteList .media-item:has-text("large-h264.mp4") button:not(.secondary)').click();
    try {
      await guest.waitForFunction(() => {
        const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
        return st === "ready" || st === "playing" || st === "error" || st === "unsupported";
      }, null, { timeout: 15000 });
    } catch (e) {
      const diag = await guest.evaluate(() => ({
        snap: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getSnapshot(),
        diag: window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics(),
        log: document.querySelector("#eventLog")?.textContent,
      }));
      console.error("DIAG_ON_TIMEOUT:", JSON.stringify(diag, null, 2));
      throw e;
    }

    await guest.evaluate(async () => {
      const eng = window.__FILESTREAM_ENGINE__;
      await eng.playback.progressivePlayback.play();
    });

    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.3 && v.readyState >= 2;
    }, null, { timeout: 15000 });

    const largeDiag = await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics()
    );
    results.largeMp4Streaming = {
      state: largeDiag.state,
      sourceFileSize: largeDiag.sourceFileSize,
      bytesReceivedAtFirstPlayback: largeDiag.bytesReceivedAtFirstPlayback,
      sourceBytesReceived: largeDiag.sourceBytesReceived,
      timeToMetadataMs: Number(largeDiag.timeToMetadataMs?.toFixed(1)),
      timeToFirstPlaybackMs: Number(largeDiag.timeToFirstPlaybackMs?.toFixed(1)),
      bufferAheadSec: Number(largeDiag.bufferAheadSec.toFixed(2)),
      pendingSegmentBytes: largeDiag.pendingSegmentBytes,
      codecs: largeDiag.codecs,
      startedBeforeFullDownload:
        largeDiag.bytesReceivedAtFirstPlayback < largeDiag.sourceFileSize,
    };
    console.log("Large MP4 Streaming:", results.largeMp4Streaming);

    // Pause, Resume, Buffered Seek
    await guest.evaluate(() => {
      const p = window.__FILESTREAM_ENGINE__.playback.progressivePlayback;
      p.pause();
      p.seek(1.5);
    });
    await guest.waitForTimeout(200);
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    const timeAfterSeek = await guest.evaluate(
      () => document.querySelector("#videoPlayer").currentTime
    );
    results.pauseResumeSeek = timeAfterSeek >= 1.4 ? "PASS" : `FAIL(${timeAfterSeek})`;

    // B. Switch to moov-end.mp4 (moov at end)
    await guest.locator('#remoteList .media-item:has-text("moov-end.mp4") button:not(.secondary)').click();
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "ready" || st === "playing" || st === "error";
    }, null, { timeout: 20000 });
    await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.play()
    );
    await guest.waitForFunction(() => {
      const v = document.querySelector("#videoPlayer");
      return v && v.currentTime > 0.2;
    }, null, { timeout: 10000 });
    const moovDiag = await guest.evaluate(() =>
      window.__FILESTREAM_ENGINE__.playback.progressivePlayback.getDiagnostics()
    );
    results.moovEndStreaming = {
      state: moovDiag.state,
      sourceFileSize: moovDiag.sourceFileSize,
      bytesReceivedAtFirstPlayback: moovDiag.bytesReceivedAtFirstPlayback,
      startedBeforeFullDownload:
        moovDiag.bytesReceivedAtFirstPlayback < moovDiag.sourceFileSize,
    };
    console.log("moov-at-end Streaming:", results.moovEndStreaming);

    // C. Unshare during playback -> immediate cancellation
    await host.click("#btnClearLocal");
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "idle";
    }, null, { timeout: 10000 });
    results.unshareDuringPlayback = "PASS";

    // D. Malformed MP4 -> clean error state
    await host.evaluate(async () => {
      const bad = new Uint8Array(4096);
      crypto.getRandomValues(bad);
      await window.__FILESTREAM_ENGINE__.addLocalFiles([
        new File([bad], "malformed.mp4", { type: "video/mp4" }),
      ]);
    });
    await guest.click("#btnRefreshRemote");
    await guest.waitForFunction(
      () => document.querySelectorAll("#remoteList .media-item").length === 1
    );
    await guest.locator('#remoteList .media-item:has-text("malformed.mp4") button:not(.secondary)').click();
    await guest.waitForFunction(() => {
      const st = window.__FILESTREAM_ENGINE__.playback.progressivePlayback.currentState;
      return st === "error";
    }, null, { timeout: 10000 });
    results.malformedMp4 = "PASS";

    await hostCtx.close();
    await guestCtx.close();
  } finally {
    await browser.close();
  }
  return results;
}

async function runFirefoxCheck() {
  const browser = await firefox.launch({ headless: true });
  try {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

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

    const mseSupport = await guest.evaluate(() => ({
      hasMediaSource: typeof window.MediaSource === "function",
      h264Aac: window.MediaSource?.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') ?? false,
      h264: window.MediaSource?.isTypeSupported('video/mp4; codecs="avc1.42001e"') ?? false,
    }));

    await hostCtx.close();
    await guestCtx.close();
    return { browser: "firefox", webrtcDataChannels: "PASS", mseSupport };
  } finally {
    await browser.close();
  }
}

const chromiumReport = await runChromiumSuite();
const firefoxReport = await runFirefoxCheck();
console.log("PHASE3_PROGRESSIVE_REPORT:", JSON.stringify({ chromiumReport, firefoxReport }, null, 2));
