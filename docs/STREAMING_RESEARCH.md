# FileStream — Progressive Streaming Research (Phase 3 Preparation)

This document evaluates progressive video streaming over WebRTC Data Channels for Phase 3, contrasting it with Phase 2's bounded 64 MiB Blob playback compatibility fallback.

---

## 1. Why Arbitrary MP4 Chunks Cannot Be Appended to `MediaSource`

A standard MP4 file (`moov` + `mdat`) is **not** directly streamable via `MediaSource.addSourceBuffer()` + `SourceBuffer.appendBuffer()`:
- Many MP4 files place the `moov` (movie metadata/sample table) atom at the **end** of the file after `mdat`.
- Even with `faststart` (`moov` at the front), MSE `SourceBuffer` requires **ISO BMFF Byte Stream Format** (fragmented MP4: an initialization segment `ftyp` + `moov` with `mvex`, followed by self-contained media fragments `moof` + `mdat`).

---

## 2. Media Source Extensions (MSE) Lifecycle

1. **Capability Check:** Verify `window.MediaSource` and `MediaSource.isTypeSupported(codecMime)` (e.g. `'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'` or `'video/webm; codecs="vp9, opus"'`).
2. **Initialization Segment:** Create `MediaSource`, attach via `URL.createObjectURL(mediaSource)`, wait for `sourceopen`, create `SourceBuffer`, and append the initialization segment (`ftyp` + `moov`).
3. **Media Segments (`moof` + `mdat`):** Append fragments sequentially only when `!sourceBuffer.updating`.
4. **Eviction & Memory Bounds:** Before appending ahead of `video.currentTime`, call `sourceBuffer.remove(0, Math.max(0, video.currentTime - 30))` to keep buffered media within browser quota (~100–150 MiB on mobile).
5. **Keyframe-Aligned Seeking:** On `seeking`, abort pending `SourceBuffer` operations (`sourceBuffer.abort()`), cancel the active `FSM1` stream (`media:cancel`), look up the keyframe/fragment byte offset from the container index, and issue a new `media:range-request`.

---

## 3. MP4Box.js Evaluation (`mp4box` on npm)

- **Repository & Package:** `gpac/mp4box.js` (`mp4box` on npm), **BSD-3-Clause** license, includes TypeScript definitions.
- **Capabilities:**
  - Incremental `ArrayBuffer` ingestion (`appendBuffer(buf)` with `fileStart` offset).
  - `onReady(info)` extracts exact MSE codec strings (`track.codec`), timescales, and track IDs.
  - Built-in **on-the-fly fragmentation** (`setSegmentOptions` + `initializeSegmentation` + `onSegment`) that converts standard non-fragmented MP4s into MSE-compatible `init` + `moof`/`mdat` segments in the browser without server-side transcoding.
  - Supports seeking (`seek(time, useRap)`) to map target timestamps to byte offsets for `media:range-request`.
- **Recommendation for Phase 3:**
  - Adopt `mp4box` (BSD-3-Clause) inside a **Web Worker** (`client/src/workers/`) to keep MP4 parsing/fragmentation off the main UI thread.
  - For **WebM** (`vp8`/`vp9`/`opus`), detect native WebM cluster boundaries or pass WebM clusters directly to `SourceBuffer` when supported.
  - Keep Phase 2's bounded `BlobPlayback` as the fallback for small files (< 64 MiB) or browsers without MSE support (e.g., iOS Safari non-ManagedMediaSource contexts).
