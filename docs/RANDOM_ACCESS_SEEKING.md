# FileStream — Random-Access Seeking Architecture

---

## 1. Phase 3 `moov`-at-End Regression Audit

In Phase 3, `moov-at-end` (`15,333,357` B) reported `16,261,092` B received (`+927,735` B).  
**Root Cause:** `RangePlanner` did not track already-downloaded byte intervals, so sequential `mdat` reads at the end of the file re-downloaded `[15,325,297 .. 15,333,357)` (`moov`) plus overlapping prefetch ranges.  
**Fix:** `SeekRangePlanner` uses `IntervalSet.subtractFrom()` on sequential and metadata-jump reads, reducing duplicate sequential metadata/mdat bytes to **`0`** (verified in `tests/seeking.test.ts`).

---

## 2. Generation-Based Unbuffered Seek Pipeline

1. **Buffered Check:** If `targetTimeSec` lies within `HTMLMediaElement.buffered`, `videoEl.currentTime` updates immediately (`0` network bytes, `~0.1–0.2 ms`).
2. **Unbuffered Seek:**
   1. Advance `PlaybackGeneration` (`seekGen.advance()`).
   2. Cancel obsolete `RangeRequestManager` transfers and clear pending `SourceBufferQueue` operations.
   3. Post `seek` (`seekGeneration`) to `mp4.worker.ts`.
   4. Worker resolves the video RAP timestamp `alignedTimeSec` (using `videoTrak.mdia.mdhd.timescale`), re-instantiates `ISOFile` from `cachedMetadataChunks` (`ftyp + moov + mdatHdr`), calls `isoFile.seekTrack(alignedTimeSec, true, trak)` across all tracks, and posts `seek-ready`.
   5. `MSEController.removeAllRanges()` clears obsolete `SourceBuffer`s, `SeekRangePlanner.planSeekAt(offset, undefined, true)` fetches from `offset` (clearing `[offset, end)` in `IntervalSet` for backward re-fetches), and `videoEl.currentTime` is applied once the first seek segment is appended.
   6. Play/pause intent (`!videoEl.paused`) is restored once `ahead >= 0.5 s`.
