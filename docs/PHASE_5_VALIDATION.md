# FileStream Phase 5 — Validation & Test Report

**Validation Date**: 2026-11-29  
**Environment**: Linux headless Playwright (Chromium & Firefox) on same machine (`localhost:8787` Wrangler local DO + `localhost:5179` Vite dev server). Same-machine localhost testing does not substitute for physical multi-device Wi-Fi/NAT testing.

---

## 1. Automated Unit Tests & Builds

| Check | Command | Result |
| --- | --- | --- |
| Server Typecheck | `cd server && npm run typecheck` | **0 errors** |
| Server Unit Tests | `cd server && npm test` | **19 / 19 passed** (4 files) |
| Client Typecheck | `cd client && npm run typecheck` | **0 errors** |
| Client Unit Tests | `cd client && npm test` | **24 / 24 passed** (6 files, including 7 new tests in `tests/casting.test.ts`) |
| Client Production Build | `cd client && npm run build` | **Succeeded** (`vite build`) |

---

## 2. Real-Browser Integration Results (`client/tests/e2e-casting.mjs`)

### Chromium (Two Independent Contexts)

| # | Scenario | Status | Measured Details |
| --- | --- | --- | --- |
| 1 | Share photo & cast to peer | **PASS** | `blob:` image rendered in `#imageViewer`, clean stop |
| 2 & 4 | Share video & cast at requested timestamp (`20.0s`) | **PASS** | Requested `20s`, actual `20.02s` (delta `0.02s`), prep `82.2 ms`, handoff `139.8 ms`, prep bytes `1,261,568 B` |
| 3 | Cast remote playback back to owner (Case A) | **PASS** | `ownershipRoute: "local-owner"`, **`0` WebRTC bytes transferred** to owner |
| 5 | Remote pause & resume | **PASS** | Destination `<video>` paused and resumed via controller |
| 6 | Remote seek to unbuffered timestamp (`45.0s`) | **PASS** | Destination sought to `45s`, authoritative `remotePlayback.positionSec` updated |
| 7 & 12 | Decline incoming cast & preserve source playback | **PASS** | Controller reached `declined`, source `<video>` remained playing uninterrupted |
| 8 | Cancel active handoff | **PASS** | Cancelled during `awaiting-approval`, destination banner cleared |
| 9 | Disconnect during preparation | **PASS** | Deterministic cleanup to `ended`/`error` |
| 10 | Unshare media during casting | **PASS** | Active cast ended cleanly on guest |
| 11 | Recover from signaling reconnection | **PASS** | `signalingState` returned to `connected`, cast recovered to `active` |
| — | Console / Page Errors | **PASS** | `0` errors |

### Firefox (Two Independent Contexts)
- **Video Cast (`ff-cast.mp4` at `10s`)**: **PASS** (`0` console/page errors).

---

## 3. Phase 4 / 4.1 Regression Suites

- **`client/tests/e2e-seeking.mjs`**: **PASS** (`forward_50pct`: `524,288 B` / `28.2 ms`, `forward_90pct`: `524,288 B` / `29.9 ms`, `backward_10pct`: `524,288 B` / `17.7 ms`, `buffered_local`: `0 B` / `0.1 ms`, `rapidSeeks`: `PASS`, `pausedSeekAndResume`: `PASS`, `unshareDuringSeek`: `PASS`, `disconnectDuringSeek`: `PASS`, `0` console errors). `avSyncSeek` skipped (see Section 4).

---

## 4. Phase 4.1 Remaining Validation & Honest Limitations

1. **Fragmented MP4 Unparsed Seeking**:
   - `mp4.worker.ts` now inspects `isoFile.sidx` when seeking past parsed `moof` samples on fragmented MP4s (`moov?.mvex`), jumping directly to the indexed subsegment offset when a `sidx` box is present.
   - For **unindexed fragmented MP4s** (no `sidx`), `O(1)` random access into unparsed regions is not possible without a fragment index; FileStream falls back to the furthest parsed `moof` / sequential catch-up and does not claim `O(1)` random access for unindexed fragmented files.
2. **H.264 + AAC Muxed Testing Blocker**:
   - `ffmpeg` is not installed on the test host, and headless Chromium's `AudioEncoder.isConfigSupported({ codec: "mp4a.40.2" })` returns `supported: false`. Real AAC+H.264 A/V muxed seeking and casting remain untested on this machine.
3. **Untested Environments**:
   - Safari / iOS WebKit, physical multi-device Wi-Fi/NAT traversal, and mobile browser volume restrictions (where iOS Safari ignores programmatic `video.volume` changes) were not tested here.
