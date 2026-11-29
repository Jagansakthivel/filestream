# FileStream Phase 4.1 — Random-Access Seeking Optimization & Root-Cause Audit

## 1. Executive Summary

Phase 4.1 audited why Phase 4 unbuffered seek benchmarks transferred bytes proportional to the target timestamp (`60s -> 23.6 MB`, `108s -> 41.9 MB`, `12s -> 5.2 MB`), fixed real `mp4box@2.6.0` worker bugs uncovered on non-fragmented MP4s, separated per-seek vs. cumulative diagnostics, and proved **`O(1)` random-access seeking (`512 KiB` per unbuffered seek)** on a **112,528,260-byte (107.3 MiB), 300-second** H.264 MP4 over live WebRTC DataChannels.

---

## 2. Root-Cause Audit of Phase 4 Proportional Transfers

1. **Primary Root Cause — Fragmented MP4 Test Fixture (`isFragmented: true`)**:
   - Phase 4's `tests/e2e-seeking.mjs` generated `seek-large.mp4` using `mp4box@2.6.0` `iso.addTrack()` + `iso.addSample()` + `iso.getBuffer()`.
   - In `mp4box@2.6.0`, `addSample()` builds a **fragmented** ISO BMFF file (`moov` with `mvex` and `stsz.sample_count = 0`, followed by incremental `moof + mdat` movie fragments).
   - Because `moov` contains zero sample offsets (`stco`/`stsz` empty), `trak.samples` only populates incrementally as `moof` fragments are downloaded. At first playback (`~7.6 MiB`), only `19s` of `moof`s had been parsed, so `seek(60)` snapped to `19s` and sequentially downloaded `19s..60s` (`~16.8–23.6 MB`), and `seek(108)` snapped to `62s` and sequentially downloaded `62s..108s` (`~18.4–41.9 MB`).
2. **Real `mp4box@2.6.0` Bug on Non-Fragmented MP4s (`stss` + `getInfo()`/`getBox()`)**:
   - Testing against a spec-compliant **non-fragmented** MP4 (`ftyp + moov(stbl: stsd, stts, stss, stsc, stsz, stco) + mdat`) uncovered a crash in `mp4box@2.6.0`:
     - `initializeSegmentation("per-track")` calls `resetTables()`, which replaces `stbl.boxes[k]` for `stss` with `undefined` (`trak.mdia.minf.stbl.boxes[k] = void 0`).
     - Any subsequent `isoFile.getInfo()` or `isoFile.getBox("moov")` triggers `sweep()`, which throws `TypeError: Cannot read properties of undefined (reading 'boxes')`.
   - **Fix in `client/src/core/playback/workers/mp4.worker.ts`**:
     - Call `isoFile.getInfo()` **before** `initializeSegmentation("per-track")` in `configure-tracks`.
     - Cache `cachedVideoTrackId` and `cachedVideoTimescale` during `onReady`, and read `isoFile.moov` directly in `case "seek"` instead of `getInfo()` / `getBox("moov")`.
3. **Fragmented vs. Non-Fragmented Worker Seek Handling**:
   - Re-creating `ISOFile` from `cachedMetadataChunks` preserves all `stbl` sample tables for non-fragmented MP4s (`!moov?.mvex`) even after `releaseUsedSamples()`, while keeping the live `ISOFile` when `moov?.mvex` is present so parsed `moof` indexes are not wiped.
   - `cachedMetadataChunks[0]` is trimmed to `mdatBox.start + mdatBox.hdr_size` for both `moov`-at-start (`cachedMetadataChunks.length === 1`) and `moov`-at-end (`cachedMetadataChunks.length >= 1`) files.
4. **Per-Seek Diagnostics Separation**:
   - `SeekDiagnostics.ts` and `SeekRangePlanner.ts` now distinguish:
     - `firstRequestedOffset`: exact first byte offset requested for the seek
     - `bytesTransferredBeforeSeek`: cumulative transport bytes before the seek began
     - `bytesTransferredForSeek`: bytes received specifically to satisfy the seek until resumption
     - `totalTransportBytes`, `uniqueSourceBytes`, `reseekBytes` (intentional re-fetch of already-downloaded ranges), `duplicateSourceBytes` (unplanned overlap), `cancelledBytes`, and `protocolOverheadBytes` (`totalChunks * 24` bytes for `FSM1` headers).

---

## 3. Files Modified / Added in Phase 4.1

- `client/src/core/playback/workers/mp4.worker.ts` — Fixed `mp4box@2.6.0` `stbl.boxes` `undefined` crash, `moov`-at-end `cachedMetadataChunks[0]` trimming, and fragmented vs. non-fragmented seek handling.
- `client/src/core/playback/progressive/SeekRangePlanner.ts` — Added `reseekBytes`, `protocolOverheadBytes`, and `allowRefetch` accounting.
- `client/src/core/playback/progressive/SeekDiagnostics.ts` — Added `firstRequestedOffset`, `bytesTransferredBeforeSeek`, `bytesTransferredForSeek`, `reseekBytes`, and `protocolOverheadBytes`.
- `client/src/core/playback/progressive/ProgressivePlayback.ts` — Wired `totalTransportBytes` and `updateRapAndOffset()` into `SeekDiagnosticsTracker`.
- `client/tests/fixtures/nonFragmentedMp4.mjs` — Spec-compliant non-fragmented H.264 ISO BMFF muxer (`moov`-at-start and `moov`-at-end).
- `client/tests/seeking.test.ts` — Added unit regression tests for `SeekRangePlanner` and `SeekDiagnosticsTracker`.
- `client/tests/e2e-seek-benchmarks.mjs` — Real-browser WebRTC seek benchmark harness (107.3 MiB `moov`-at-start, 42.9 MiB `moov`-at-end, 3x repetitions, Chromium + Firefox).
- `client/tests/e2e-seeking.mjs` — Updated `seek-large.mp4` fixture to non-fragmented MP4 and fixed host/guest disconnect race.

---

## 4. Verification Summary

- **Server (`server/`)**: `npm run typecheck` (0 errors), `npm test` (**19/19** passed).
- **Client (`client/`)**: `npm run typecheck` (0 errors), `npm test` (**17/17** passed), `npm run build` (succeeded).
- **E2E (`client/tests/e2e-seeking.mjs`)**: Passed in Chromium (`forward_50pct`, `forward_90pct`, `backward_10pct`, `buffered_local`, `rapidSeeks`, `pausedSeekAndResume`, `unshareDuringSeek`, `disconnectDuringSeek`; `avSyncSeek` skipped due to headless Chromium lacking AAC `AudioEncoder`).
- **E2E Benchmarks (`client/tests/e2e-seek-benchmarks.mjs`)**: Passed in Chromium and Firefox with `524,288` bytes (`512 KiB`) transferred per unbuffered seek and `0` duplicate bytes.

---

## 5. Cross-Device Playback Casting Readiness Assessment

FileStream's control protocol (`@filestream/protocol`) and `PlaybackEngine` are ready to support Phase 5 cross-device playback casting ("Push to other device"):

- **Ready**:
  - `SeekController` + `SeekDiagnosticsTracker` cleanly expose `currentTimeSec`, `chosenRapTimeSec`, and generation-scoped seek execution.
  - `PlaybackGeneration` prevents stale in-flight byte ranges from corrupting playback state when a remote cast command changes `mediaId` or target position.
  - `ControlChannel` already provides a dedicated low-latency DataChannel separate from `media` bulk transfers.
- **Required for Phase 5**:
  - Add typed Zod control messages (`cast.load`, `cast.play`, `cast.pause`, `cast.seek`, `cast.state`) in `shared/protocol`.
  - Decide master-clock ownership (receiver authoritative vs. controller optimistic UI with periodic state sync) and surface remote playback state in the Warm Studio V4 UI.
