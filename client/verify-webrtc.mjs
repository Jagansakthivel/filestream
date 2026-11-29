import { chromium } from "playwright";

const CLIENT_URL = "http://localhost:5179/harness.html";
const PAYLOADS = [
  { label: "16 KiB", value: "16384" },
  { label: "1 MiB", value: "1048576" },
  { label: "10 MiB", value: "10485760" },
  { label: "100 MiB", value: "104857600" },
];

async function waitForText(page, selector, expected, timeout = 15000) {
  await page.waitForFunction(
    ({ sel, exp }) => document.querySelector(sel)?.textContent?.trim() === exp,
    { sel: selector, exp: expected },
    { timeout }
  );
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const results = {
    qrPairing: null,
    pinPairing: null,
    transfers: [],
    cancellation: null,
    wsReconnect: null,
    signalingMediaLeakCheck: "PASS",
    consoleErrors: [],
  };

  try {
    // --- TEST A: QR Token Pairing in two independent BrowserContexts ---
    console.log("Running Test A: QR Token Pairing + WebRTC Establishment...");
    const hostCtxA = await browser.newContext();
    const guestCtxA = await browser.newContext();
    const hostPageA = await hostCtxA.newPage();
    const guestPageA = await guestCtxA.newPage();

    hostPageA.on("pageerror", (e) => results.consoleErrors.push(`hostA: ${e.message}`));
    guestPageA.on("pageerror", (e) => results.consoleErrors.push(`guestA: ${e.message}`));

    await hostPageA.goto(CLIENT_URL);
    await guestPageA.goto(CLIENT_URL);

    await hostPageA.click("#btnCreateRoom");
    await hostPageA.waitForFunction(
      () => document.querySelector("#hostInfo")?.textContent?.includes("QR:")
    );
    const qrToken = await hostPageA.$eval("#joinQrToken", (el) => el.value);
    await hostPageA.click("#btnHostConnect");

    await guestPageA.fill("#joinQrToken", qrToken);
    await guestPageA.click("#btnJoinQr");
    await guestPageA.waitForFunction(
      () => !document.querySelector("#btnGuestConnect").disabled
    );
    await guestPageA.click("#btnGuestConnect");

    await hostPageA.waitForFunction(
      () => !document.querySelector("#btnApproveGuest").disabled
    );
    await hostPageA.click("#btnApproveGuest");

    await waitForText(hostPageA, "#hostRtcState", "connected");
    await waitForText(guestPageA, "#guestRtcState", "connected");
    await waitForText(hostPageA, "#hostCtrlDcState", "open");
    await waitForText(guestPageA, "#guestCtrlDcState", "open");
    await waitForText(hostPageA, "#hostMediaDcState", "open");
    await waitForText(guestPageA, "#guestMediaDcState", "open");

    // Allow 1s stats poll
    await hostPageA.waitForTimeout(1200);
    results.qrPairing = {
      status: "PASS",
      hostIce: await hostPageA.textContent("#hostIceState"),
      guestIce: await guestPageA.textContent("#guestIceState"),
      hostCandidateType: await hostPageA.textContent("#hostCandidateType"),
      guestCandidateType: await guestPageA.textContent("#guestCandidateType"),
      hostRttMs: await hostPageA.textContent("#hostRtt"),
      guestRttMs: await guestPageA.textContent("#guestRtt"),
    };
    console.log("Test A PASS:", results.qrPairing);
    await hostCtxA.close();
    await guestCtxA.close();

    // --- TEST B: PIN Pairing + Deterministic Binary Transfers (16 KiB -> 100 MiB) ---
    console.log("Running Test B: PIN Pairing + Binary Transfers...");
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    hostPage.on("pageerror", (e) => results.consoleErrors.push(`hostB: ${e.message}`));
    guestPage.on("pageerror", (e) => results.consoleErrors.push(`guestB: ${e.message}`));

    // Monitor all WebSocket frames to verify zero media payloads hit Cloudflare signaling
    const checkWsFrame = (frame) => {
      const payload = String(frame.payload);
      if (payload.includes("FSM1") || payload.includes("media:range-response") || payload.length > 32768) {
        results.signalingMediaLeakCheck = `FAIL (frame len=${payload.length})`;
      }
    };
    hostPage.on("websocket", (ws) => {
      ws.on("framesent", checkWsFrame);
      ws.on("framereceived", checkWsFrame);
    });
    guestPage.on("websocket", (ws) => {
      ws.on("framesent", checkWsFrame);
      ws.on("framereceived", checkWsFrame);
    });

    await hostPage.goto(CLIENT_URL);
    await guestPage.goto(CLIENT_URL);

    await hostPage.click("#btnCreateRoom");
    await hostPage.waitForFunction(
      () => document.querySelector("#joinPin")?.value?.length === 4
    );
    const pin = await hostPage.$eval("#joinPin", (el) => el.value);
    await hostPage.click("#btnHostConnect");

    await guestPage.fill("#joinPin", pin);
    await guestPage.click("#btnJoinRoom");
    await guestPage.waitForFunction(
      () => !document.querySelector("#btnGuestConnect").disabled
    );
    await guestPage.click("#btnGuestConnect");

    await hostPage.waitForFunction(
      () => !document.querySelector("#btnApproveGuest").disabled
    );
    await hostPage.click("#btnApproveGuest");

    await waitForText(hostPage, "#hostRtcState", "connected");
    await waitForText(guestPage, "#guestRtcState", "connected");
    await waitForText(hostPage, "#hostMediaDcState", "open");
    await waitForText(guestPage, "#guestMediaDcState", "open");

    await hostPage.waitForTimeout(1200);
    results.pinPairing = {
      status: "PASS",
      hostIce: await hostPage.textContent("#hostIceState"),
      guestIce: await guestPage.textContent("#guestIceState"),
      hostCandidateType: await hostPage.textContent("#hostCandidateType"),
      hostRttMs: await hostPage.textContent("#hostRtt"),
    };
    console.log("PIN Pairing PASS:", results.pinPairing);

    for (const p of PAYLOADS) {
      console.log(`Transferring ${p.label} (${p.value} bytes)...`);
      await hostPage.selectOption("#payloadSizeSelect", p.value);
      await hostPage.click("#btnSendDeterministic");

      await guestPage.waitForFunction(
        () => {
          const v = document.querySelector("#guestIntegrity")?.textContent?.trim();
          return v === "MATCH" || v === "MISMATCH";
        },
        null,
        { timeout: 120000 }
      );

      const integrity = await guestPage.textContent("#guestIntegrity");
      const bytesRecv = await guestPage.textContent("#guestBytesRecv");
      const durationMs = await guestPage.textContent("#guestDuration");
      const throughput = await guestPage.textContent("#guestThroughput");
      const sha = await guestPage.textContent("#guestSha256");

      if (integrity !== "MATCH" || bytesRecv !== p.value) {
        throw new Error(`Transfer ${p.label} failed: integrity=${integrity} bytes=${bytesRecv}`);
      }

      const entry = {
        label: p.label,
        bytes: Number(p.value),
        durationMs: Number(durationMs),
        throughput,
        sha256Prefix: sha,
        integrity,
      };
      results.transfers.push(entry);
      console.log(`Transfer ${p.label} PASS:`, entry);
    }

    // --- TEST C: Cancellation & WebSocket Reconnect ---
    console.log("Running Test C: Transfer Cancellation & WS Reconnect...");
    await hostPage.selectOption("#payloadSizeSelect", "104857600");
    await hostPage.click("#btnSendDeterministic");
    await hostPage.waitForTimeout(200);
    await hostPage.click("#btnCancelTransfer");
    await waitForText(guestPage, "#guestIntegrity", "cancelled", 10000);
    results.cancellation = "PASS";

    await guestPage.click("#btnGuestReconnect");
    await waitForText(guestPage, "#guestWsState", "connected", 10000);
    results.wsReconnect = "PASS";

    await hostCtx.close();
    await guestCtx.close();

    console.log("ALL_BROWSER_TESTS_SUMMARY:", JSON.stringify(results, null, 2));
    if (results.consoleErrors.length > 0 || results.signalingMediaLeakCheck !== "PASS") {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("BROWSER_TEST_FAILED:", err);
  process.exit(1);
});
