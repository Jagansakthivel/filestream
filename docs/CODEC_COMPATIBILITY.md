# FileStream — Codec & Browser Compatibility (Phase 3)

---

## 1. Playback Strategy Selection

1. **Progressive MP4 (`ProgressivePlayback` via MSE):** Selected for `video/mp4` when `window.MediaSource` is present and runtime `MediaSource.isTypeSupported(track.mimeType)` returns `true` for the demuxed tracks.
2. **Bounded Blob Fallback (`BlobPlayback` <= 64 MiB):** Selected for supported small videos (e.g., small WebM clips) when progressive MSE is not used.
3. **Unsupported / Oversized (`unsupported` / error):** Non-MSE oversized files or unsupported codecs fail gracefully with a clear state.

---

## 2. Verified & Deferred Codecs

| Format / Codec | Status | Notes |
|---|---|---|
| **H.264/AVC (`avc1.*`) MP4** | **Verified (Chromium)** | Streamed progressively via `mp4box@2.6.0` + MSE |
| **AAC (`mp4a.40.2`) MP4** | Supported where `MediaSource.isTypeSupported` is true | Independent audio `SourceBufferQueue` |
| **Small WebM (VP8/VP9)** | **Verified (Chromium)** | Handled by bounded `BlobPlayback` (<= 64 MiB) |
| **HEVC/H.265, AV1, MKV, AVI, MOV, Large WebM, DRM** | **Not claimed / Deferred** | Hardware/browser-dependent or requires Phase 4+ |

---

## 3. Browser Test Matrix

| Browser | WebRTC DataChannels | `MediaSource` H.264 | Progressive MP4 E2E |
|---|---|---|---|
| **Chromium (`chromium-1255`)** | **Verified (PASS)** | **Verified (PASS)** | **Verified (PASS)** |
| **Firefox (`firefox-1572`)** | **Verified (PASS)** | **Verified (`isTypeSupported === true`)** | Worker + MSE runtime verified via capability check; full H.264 encode fixture used Chromium `VideoEncoder` |
| **Safari / iOS** | **Unverified** | `ManagedMediaSource` (iOS 17.1+) | Requires physical device testing |
