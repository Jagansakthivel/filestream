# FileStream — Phase 3 Implementation Guide

**Objective:** Genuine, bounded-memory, progressive MP4 video playback over WebRTC Data Channels using `mp4box@2.6.0` (BSD-3-Clause) inside a dedicated Web Worker and Media Source Extensions (MSE).

---

## 1. Module Architecture

```
client/src/core/playback/
├── PlaybackEngine.ts                 # Strategy selector: Progressive MSE -> Blob fallback -> Unsupported
├── BlobPlayback.ts                   # <= 64 MiB compatibility fallback (WebM / non-MSE)
├── ImageViewer.ts                    # Bounded image viewer
├── MediaCapabilities.ts              # Runtime feature & MSE codec detection
├── progressive/
│   ├── ProgressivePlayback.ts        # State machine & demand-driven streaming coordinator
│   ├── PlaybackSession.ts            # Observable state types (13 states)
│   ├── MP4Demuxer.ts                 # Main-thread bridge to Web Worker (transferable buffers)
│   ├── RangePlanner.ts               # Sequential + metadata-jump range planning
│   ├── MSEController.ts              # MediaSource lifecycle & per-track SourceBuffers
│   ├── SourceBufferQueue.ts          # updateend-sequenced append/remove + QuotaExceededError
│   ├── BufferManager.ts              # Startup (3s), forward (20s/30s), backward eviction (10s)
│   └── StreamingDiagnostics.ts       # Measured latency, buffer ranges, rebuffers, dropped frames
└── workers/
    ├── mp4.worker.ts                 # Dedicated MP4Box.js demuxing & fMP4 segmentation worker
    └── workerProtocol.ts             # Typed worker message contract
```

---

## 2. Key Engineering Mechanisms

1. **Worker Offloading & Transferables:** All ISO BMFF box parsing and `moof`/`mdat` fragment generation run in `mp4.worker.ts` using `ArrayBuffer` transfers. `isoFile.releaseUsedSamples()` is called after each emitted segment to bound worker memory.
2. **Metadata Jump (`moov` at EOF):** When `MP4Box.appendBuffer()` returns a `nextOffset` past `mdat` (because `moov` is at the end of the file), `RangePlanner.planMetadataJump()` fetches `moov` without advancing the sequential `mdat` cursor, allowing `mdat` streaming to resume cleanly from byte `262,144` once `onReady` fires.
3. **Strict `updateend` Sequencing:** `SourceBufferQueue` never calls `appendBuffer()` while `updating === true`. On `QuotaExceededError`, `MSEController.evictBefore()` prioritizes a `remove()` operation at the front of the queue before retrying.
4. **Immediate Revocation:** `MediaRegistry.remove()` pushes `media:manifest-update`, triggering `PlaybackEngine.handleMediaUnshared()`, which immediately cancels active `RangeRequestManager` transfers, resets the worker, and revokes the `MediaSource` Object URL.
