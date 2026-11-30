import { chromium, firefox } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { buildNonFragmentedH264Mp4 } from "./fixtures/nonFragmentedMp4.mjs";

const APP_URL = process.env.APP_URL || "http://localhost:5179/";
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "/home/jagan/.gemini/antigravity/brain/ad9d3237-c876-406b-93cc-c23ba46c4a51/screenshots";

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

// Minimal valid 2x2 PNG
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjDAGACfDAf4hW3L2AAAAAElFTkSuQmCC";

function createPngBuffer() {
  return Buffer.from(SAMPLE_PNG_BASE64, "base64");
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function checkNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth + 1;
  });
  assert(!overflow, `Horizontal overflow detected at ${label}`);
}

async function runBrowserSuite(browserType, browserName, captureScreenshots) {
  console.log(`\n=== Running Production UI E2E on ${browserName} ===`);
  const browser = await browserType.launch({ headless: true });
  const pageErrors = [];

  try {
    // Context 1: Host (Desktop 1440x900)
    const hostCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    // Context 2: Guest (Mobile 390x844)
    const guestCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });

    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

    host.on("pageerror", (e) => pageErrors.push(`[${browserName} host] ${e.message}`));
    guest.on("pageerror", (e) => pageErrors.push(`[${browserName} guest] ${e.message}`));

    // 1. Load Host Pairing Screen
    await host.goto(APP_URL, { waitUntil: "networkidle" });
    await host.waitForSelector('[data-testid="pairing-qr-image"]', { timeout: 15000 });
    await host.waitForFunction(() => {
      const text = document.querySelector('[data-testid="pairing-pin-display"]')?.textContent ?? "";
      return /^\d{4}$/.test(text.trim());
    });

    const initialPin = (
      await host.textContent('[data-testid="pairing-pin-display"]')
    ).trim();
    console.log(`[${browserName}] Host created room with PIN: ${initialPin}`);

    if (captureScreenshots) {
      await host.screenshot({
        path: path.join(SCREENSHOT_DIR, "01-desktop-pairing.png"),
      });
    }

    // Copy PIN & Regenerate PIN
    await host.click('[data-testid="btn-copy-pin"]');
    await host.click('[data-testid="btn-regenerate-pin"]');
    await host.waitForFunction(
      (oldPin) => {
        const text = document.querySelector('[data-testid="pairing-pin-display"]')?.textContent ?? "";
        return /^\d{4}$/.test(text.trim()) && text.trim() !== oldPin;
      },
      initialPin,
      { timeout: 10000 }
    );
    const activePin = (
      await host.textContent('[data-testid="pairing-pin-display"]')
    ).trim();
    console.log(`[${browserName}] Regenerated PIN: ${activePin}`);

    // 2. Guest loads Pairing Screen & tests invalid PIN error
    await guest.goto(APP_URL, { waitUntil: "networkidle" });
    await guest.waitForSelector('[data-testid="btn-open-join-pin"]', { timeout: 15000 });
    await guest.click('[data-testid="btn-open-join-pin"]');

    // Enter wrong PIN "0000" (or different from activePin)
    const wrongPin = activePin === "0000" ? "9999" : "0000";
    for (let i = 0; i < 4; i++) {
      await guest.fill(`[data-testid="join-pin-digit-${i}"]`, wrongPin[i]);
    }
    await guest.click('[data-testid="btn-submit-join-pin"]');
    await guest.waitForSelector('[role="alert"]', { timeout: 10000 });
    await guest.waitForSelector('[data-testid="btn-submit-join-pin"]:not([disabled])', {
      timeout: 10000,
    });

    // 3. Guest enters valid PIN -> Host approves
    for (let i = 0; i < 4; i++) {
      await guest.fill(`[data-testid="join-pin-digit-${i}"]`, activePin[i]);
    }
    await guest.click('[data-testid="btn-submit-join-pin"]');
    await guest.waitForSelector('[data-testid="btn-submit-join-pin"]', {
      state: "detached",
      timeout: 10000,
    });

    // Host sees approval dialog
    await host.waitForSelector('[data-testid="btn-approve-guest"]', { timeout: 15000 });
    if (captureScreenshots) {
      await host.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-desktop-host-approval.png"),
      });
    }
    await host.click('[data-testid="btn-approve-guest"]');

    // Wait for both to reach Connected ("Direct P2P") and show Library
    await host.waitForSelector('[data-testid="tab-local-desktop"]', { timeout: 20000 });
    await guest.waitForSelector('[data-testid="tab-remote-mobile"]', { timeout: 20000 });
    console.log(`[${browserName}] Both devices connected via Direct P2P!`);

    // 4. Host shares a PNG photo and an MP4 video via UI file input
    await host.click('[data-testid="tab-local-desktop"]');
    await host.waitForSelector('[data-testid="gallery-empty-state"]');

    const tmpDir = fs.mkdtempSync("/tmp/filestream-ui-e2e-");
    const pngPath = path.join(tmpDir, "studio-shot.png");
    fs.writeFileSync(pngPath, createPngBuffer());

    const mp4Path = path.join(tmpDir, "clip.mp4");
    const avcConfig = new Uint8Array([
      0x01, 0x42, 0xe0, 0x1e, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x42, 0xe0, 0x1e,
      0x01, 0x00, 0x04, 0x68, 0xce, 0x3c, 0x80,
    ]);
    const samples = Array.from({ length: 60 }, (_, idx) => ({
      data: new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x65, 0x88, 0x84, idx & 0xff]),
      isKey: idx % 30 === 0,
    }));
    const mp4Bytes = buildNonFragmentedH264Mp4({
      width: 640,
      height: 360,
      timescale: 30000,
      sampleDuration: 1000,
      avcConfigRecord: avcConfig,
      samples,
      moovAtEnd: false,
    });
    fs.writeFileSync(mp4Path, mp4Bytes);

    const filesToUpload = [pngPath, mp4Path];
    await host.setInputFiles('[data-testid="input-share-files"]', filesToUpload);
    await host.waitForSelector('[data-testid="media-grid"]', { timeout: 10000 });

    if (captureScreenshots) {
      await host.screenshot({
        path: path.join(SCREENSHOT_DIR, "03-desktop-library.png"),
      });
    }

    // Guest sees remote media appear in mobile gallery
    await guest.waitForSelector('[data-testid="media-grid"]', { timeout: 15000 });
    if (captureScreenshots) {
      await guest.screenshot({
        path: path.join(SCREENSHOT_DIR, "04-mobile-library.png"),
      });
    }

    // Test filters & search on Host
    await host.click('[data-testid="filter-image"]');
    await host.fill('[data-testid="input-search-media"]', "studio");
    const countText = await host.textContent('[data-testid="media-count"]');
    assert(countText?.includes("1"), `Expected 1 filtered item, got ${countText}`);
    await host.fill('[data-testid="input-search-media"]', "");
    await host.click('[data-testid="filter-all"]');

    // 5. Guest opens photo in Mobile Theater
    await guest.click('[data-testid="filter-image"]');
    await guest.click('[data-testid="media-grid"] article button');
    await guest.waitForSelector('[data-testid="theater-screen"]', { timeout: 10000 });
    await guest.waitForSelector('[data-testid="theater-image"]', { timeout: 15000 });
    if (captureScreenshots) {
      await guest.screenshot({
        path: path.join(SCREENSHOT_DIR, "05-mobile-theater.png"),
      });
    }
    await guest.click('[data-testid="btn-exit-theater"]');
    await guest.waitForSelector('[data-testid="theater-screen"]', {
      state: "detached",
      timeout: 5000,
    });
    await guest.click('[data-testid="filter-all"]');

    // 6. Host opens video in Desktop Theater, tests 3-layer timeline + keyboard shortcuts, & Casts to Guest
    await host.click('[data-testid="filter-video"]');
    await host.click('[data-testid="media-grid"] article button');
    await host.waitForSelector('[data-testid="theater-screen"]', { timeout: 10000 });
    await host.waitForSelector('[data-testid="theater-video"]', { timeout: 10000 });
    await host.waitForSelector('[data-testid="theater-timeline"]', { timeout: 10000 });
    await host.keyboard.press("m");
    await host.keyboard.press("ArrowRight");
    if (captureScreenshots) {
      await host.screenshot({
        path: path.join(SCREENSHOT_DIR, "06-desktop-theater.png"),
      });
    }

    await host.waitForFunction(() => {
      const v = document.querySelector('[data-testid="theater-video"]');
      return v && v.readyState >= 2 && !v.error;
    }, { timeout: 20000 });
    await host.click('[data-testid="btn-theater-cast"]');
    await guest.waitForSelector('[data-testid="incoming-cast-banner"]', {
      timeout: 10000,
    });
    await guest.click('[data-testid="btn-accept-cast"]');
    await host.waitForSelector('[data-testid="cast-controller-hud"]', {
      timeout: 15000,
    });
    await guest.waitForSelector('[data-testid="theater-video"]', { timeout: 15000 });
    await guest.waitForFunction(() => {
      const v = document.querySelector('[data-testid="theater-video"]');
      const cast = window.__FILESTREAM_ENGINE__?.casting.getSnapshot();
      return v && v.readyState >= 2 && !v.error &&
        cast?.role === "receiver" && ["active", "paused"].includes(cast.state);
    }, { timeout: 25000 });
    await guest.click('[data-testid="btn-theater-stop-cast"]');
    await guest.waitForSelector('[data-testid="theater-video"]', { state: "detached", timeout: 10000 });
    await host.click('[data-testid="btn-exit-theater"]');
    await host.click('[data-testid="filter-all"]');

    // 7. Settings & Diagnostics Drawer
    await host.click('[data-testid="btn-open-settings"]');
    await host.waitForSelector('[data-testid="settings-drawer"]', { timeout: 5000 });
    await host.click('[data-testid="btn-toggle-diagnostics"]');
    await host.waitForSelector('[data-testid="diagnostics-panel"]', { timeout: 5000 });
    await host.click('[data-testid="btn-close-settings"]');

    // 8. Responsive Viewport Sweep (no horizontal overflow)
    const viewports = [
      { width: 320, height: 568 },
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ];
    for (const vp of viewports) {
      await host.setViewportSize(vp);
      await checkNoHorizontalOverflow(host, `${browserName} ${vp.width}x${vp.height}`);
    }

    // 9. Disconnect
    await host.click('[data-testid="btn-disconnect"]');
    await host.waitForSelector('[data-testid="pairing-pin-display"]', {
      timeout: 10000,
    });

    // 10. QR URL consumption test (verify ?qr= is stripped from history)
    const qrTestPage = await hostCtx.newPage();
    await qrTestPage.goto(`${APP_URL}?qr=sample_qr_token_123`, {
      waitUntil: "domcontentloaded",
    });
    await qrTestPage.waitForFunction(() => !window.location.search.includes("qr="), null, {
      timeout: 5000,
    });
    await qrTestPage.close();

    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join("; ")}`);
    console.log(`[${browserName}] All Production UI E2E checks PASSED!`);
  } finally {
    await browser.close();
  }
}

async function main() {
  await runBrowserSuite(chromium, "Chromium", true);
  await runBrowserSuite(firefox, "Firefox", false);
  console.log("\nALL PRODUCTION UI E2E SUITES PASSED (Chromium & Firefox)!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
