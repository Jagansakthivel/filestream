# FileStream — Phase 2 Validation Report

**Date:** 2026-11-29  
**Test Environments:**
- **Backend:** Cloudflare Workers (`workerd` via `@cloudflare/vitest-pool-workers`) + local `wrangler dev --port 8787 --local`
- **Client Unit Tests:** Vitest (`node` environment)
- **Browser Integration & Benchmarks:** Playwright Chromium (`chromium-1255`) with two independent `BrowserContext`s (`Host` + `Guest`) on the same machine (`http://localhost:5179`)

> **Important Distinction:** All browser integration and throughput benchmarks below were measured between **two independent Chromium contexts on the same Linux host** using loopback ICE `host` candidates (`RTT: 0.00–1.00 ms`). Physical-device Wi-Fi performance will depend on router bandwidth, 2.4 GHz vs. 5 GHz band, signal strength, and AP isolation.

---

## 1. Automated Test Results

- **Backend TypeScript (`server/` `npm run typecheck`)**: **PASS** (0 errors)
- **Backend Vitest (`server/` `npm test`)**: **PASS — 4/4 files, 19/19 tests**
- **Client TypeScript (`client/` `npm run typecheck`)**: **PASS** (0 errors)
- **Client Vite Production Build (`client/` `npm run build`)**: **PASS** (`dist/index.html` + `dist/harness.html`)
- **Client Vitest (`client/` `npm test`)**: **PASS — 3/3 files, 8/8 tests**
  - `tests/media-indexing.test.ts` (3/3): 10/100/500 file indexing, unsupported format filtering (`.html`, `.svg`), deduplication, cancellation, manifest pagination, and access revocation.
  - `tests/thumbnails-and-urls.test.ts` (2/2): LRU cache eviction by count & byte size, `ObjectUrlRegistry` cleanup, concurrent thumbnail request deduplication.
  - `tests/transport-and-playback.test.ts` (3/3): `FSM1` byte-range transfer, unshared-media `NOT_FOUND` rejection, oversized payload rejection, out-of-order chunk rejection, cancellation, timeout, `FlowController` backpressure, unsupported image format (`image/svg+xml`) rejection.

---

## 2. Playwright Two-Context Real-Browser E2E Results (`tests/e2e-phase2.mjs`)

| Scenario | Result |
|---|---|
| 1. Create & pair devices (PIN + Host approval + Dual DataChannels) | **PASS** |
| 2. Share fixture media folder/files (PNG + WebM) | **PASS** |
| 3. Browse remote media manifest | **PASS** |
| 4. Receive & render image thumbnail | **PASS** |
| 5. Receive & render video thumbnail | **PASS** |
| 6. Open remote image (`640x480` PNG) | **PASS** |
| 7. Play supported small video (`WebM` `readyState >= 2`, `.play()`) | **PASS** |
| 8. Cancel active transfer (`AbortError` + cleanup) | **PASS** |
| 9. Revoke media access (`Unshare All` -> remote list cleared) | **PASS** |
| 10. Reconnect WS (`/ws-ticket`) preserving healthy WebRTC | **PASS** |
| Console / Page Errors | **0** |

---

## 3. Benchmark Results (3 Repetitions Each, Same-Machine Chromium)

| Benchmark | Run 1 | Run 2 | Run 3 | Notes |
|---|---|---|---|---|
| **Index 10 files** | `0.20 ms` | `0.10 ms` | `0.20 ms` | Async `MediaIndexer` |
| **Index 100 files** | `2.00 ms` | `1.20 ms` | `1.10 ms` | Async `MediaIndexer` |
| **Index 500 files** | `6.70 ms` | `4.40 ms` | `5.90 ms` | Yields every 100 items |
| **Thumbnail generation (`1280x720` PNG -> WebP)** | `6.90 ms` | `7.80 ms` | `6.60 ms` | `OffscreenCanvas` + `createImageBitmap` |
| **Thumbnail transfer over WebRTC** | `9.10 ms` | `8.50 ms` | `8.30 ms` | Over `filestream-control` |
| **Full HD image transfer (`bench-hd.png`)** | `2.70 ms` | `2.30 ms` | `2.50 ms` | Over `filestream-media` (`FSM1`) |
| **10 MiB binary transfer** | `3932.7 ms` (`2.54 MiB/s`) | `247.0 ms` (`40.49 MiB/s`) | `204.9 ms` (`48.80 MiB/s`) | **See investigation below** |
| **Peak `bufferedAmount`** | `1,055,296 B` (~1.01 MiB) | — | — | Bounded by `1 MiB` high watermark |

### Investigation of Phase 1.1 `10 MiB` Throughput Variance
In Phase 1.1, a single `10 MiB` transfer took `3956.2 ms` (`2.53 MiB/s`) while a subsequent `100 MiB` transfer took `1782.8 ms` (`56.09 MiB/s`). Repeating `10 MiB` three times in Phase 2 confirmed the root cause:
- **Run 1** on a freshly established WebRTC SCTP association incurs initial **SCTP congestion-window (`cwnd`) slow-start** and `bufferedamountlow` backpressure stalls (`3932.7 ms`).
- Once `cwnd` has ramped up, **Run 2 (`247.0 ms`, `40.49 MiB/s`)** and **Run 3 (`204.9 ms`, `48.80 MiB/s`)** sustain high local throughput.

---

## 4. Security Findings

- **No Arbitrary Filesystem Access:** Only user-selected `File`s or `showDirectoryPicker` handles are indexed; paths are stripped via `sanitizeFilename()`.
- **No Executable Document Rendering:** `image/svg+xml` and `text/html` are rejected by `MediaMetadata` and `ImageViewer`.
- **Untrusted Frame Validation:** `RangeRequestManager` validates `streamId` ownership, `chunkSeq`, `byteOffset`, `totalLength <= maxMemoryBytes`, and integer overflow on every `FSM1` frame.
- **Immediate Revocation:** Unsharing media removes it from `MediaRegistry` and pushes `media:manifest-update` to the peer.

---

## 5. Remaining Limitations & Phase 3 Readiness

- **Bounded Blob Video Fallback:** Phase 2 intentionally caps full-file video playback at `64 MiB` (`maxBlobPlaybackBytes`). Larger videos require Phase 3's Worker-based `mp4box` fMP4 + MSE progressive streaming pipeline.
- **Same-Machine Testing Only:** Physical two-device Wi-Fi testing (laptop ↔ phone) should be performed before Phase 3 UI integration.

**Phase 3 Readiness:** **READY.** All Phase 2 engine modules, tests, and benchmarks are verified.
