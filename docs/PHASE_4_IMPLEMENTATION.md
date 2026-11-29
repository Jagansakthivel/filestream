# FileStream — Phase 4 Implementation Guide

**Objective:** Reliable, bounded-memory, keyframe-aligned random-access seeking for remote MP4 videos over WebRTC Data Channels, plus Phase 3 `moov`-at-end duplicate-fetch audit.

---

## 1. New & Extended Modules (`client/src/core/playback/progressive/`)

- **`PlaybackGeneration.ts`**: Monotonic generation counter (`advance()`, `isCurrent(gen)`) providing latest-request-wins cancellation across range requests, worker messages, and MSE appends.
- **`KeyframeIndex.ts`**: Binary-searchable Random Access Point (`is_sync`) index supporting B-frame CTS reordering and multi-track A/V alignment across differing track timescales (`90000` vs `48000`).
- **`SeekRangePlanner.ts`**: Replaces `RangePlanner` with a bounded-memory `IntervalSet` tracking merged `[start, end)` intervals of downloaded source bytes without retaining payload bytes. Separates `totalTransportBytes`, `uniqueSourceBytes`, `duplicateSourceBytes`, and `cancelledBytes`.
- **`SeekController.ts`**: Framework-independent scrubbing API (`beginScrubbing`, `updateScrubPosition`, `commitScrubPosition`, `cancelScrubbing`) with `150 ms` debouncing and play/pause intent preservation.
- **`SeekDiagnostics.ts`**: Tracks `requestedSeekTimeSec`, `chosenRapTimeSec`, `actualResumedTimeSec`, `seekLatencyMs`, `timeToFirstFrameAfterSeekMs`, `bytesTransferredForSeek`, `cancelledRequests`, and `staleResponsesDiscarded`.
- **`mp4.worker.ts`**: Caches trimmed `ftyp + moov + mdatHeader` bytes (`cachedMetadataChunks`) on `onReady` so backward/repeated seeks can re-instantiate a clean `ISOFile(true)` without re-fetching `moov` over WebRTC and without stale `MultiBufferStream` or `releaseUsedSamples()` state.
