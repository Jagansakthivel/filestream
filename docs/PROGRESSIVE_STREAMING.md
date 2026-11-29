# FileStream — Progressive Streaming Architecture

---

## 1. End-to-End Progressive Data Flow

```
Host File.slice() ──(FSM1 16 KiB)──> Guest RangeRequestManager
                                              │
                                    (Transferable ArrayBuffer)
                                              ▼
                                     mp4.worker.ts (MP4Box 2.6.0)
                                      ├── onReady -> tracks & codecs
                                      ├── initSegments -> ftyp + moov(mvex)
                                      └── onSegment -> moof + mdat (30 samples)
                                              │
                                    (Transferable ArrayBuffer)
                                              ▼
                                     MSEController -> SourceBufferQueue
                                              │
                                              ▼
                                     <video> HTMLMediaElement.buffered
                                              │
                                              ▼
                                     BufferManager (3s / 20s / 30s / 10s evict)
```

---

## 2. Adaptive Buffer Targets (Configurable)

| Parameter | Default | Purpose |
|---|---|---|
| `startupBufferSec` | `3 s` | Minimum buffer before `buffering` -> `ready` |
| `forwardTargetSec` | `20 s` | Resume fetching when `bufferAhead < 20s` |
| `forwardMaxSec` | `30 s` | Pause worker & range fetching when `bufferAhead >= 30s` |
| `backwardRetainSec` | `10 s` | Evict `SourceBuffer` ranges older than `currentTime - 10s` |
| `maxPendingSegmentBytes` | `16 MiB` | Application-owned pending MSE append queue ceiling |

---

## 3. Playback State Machine

`idle` -> `loading-metadata` -> `checking-codecs` -> `initializing` -> `buffering` -> `ready` -> `playing` / `paused` / `seeking` / `stalled` -> `ended` (or `unsupported` / `error`).

- **Autoplay Restrictions:** If `video.play()` rejects with `NotAllowedError`, `autoplayBlocked` is set to `true` on `PlaybackSessionSnapshot` without entering `error`, allowing a user gesture to start playback.
- **Seeking:** Seeking within `HTMLMediaElement.buffered` is handled natively. Unbuffered random-access seeking emits `demuxer.seek(time, true)` (`seek-ready`) and is deferred for full multi-range flush/reset validation in Phase 4.
