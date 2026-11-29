# FileStream Phase 4.1 — Random-Access Seek Benchmarks

All post-optimization measurements were captured on **2026-11-29** using `client/tests/e2e-seek-benchmarks.mjs` over live local WebRTC DataChannels (`wrangler dev --port 8787 --local` + `vite --port 5179`).

---

## 1. Before vs. After Summary

| Metric | Phase 4 Baseline (Fragmented Fixture, 46.0 MB / 120s) | Phase 4.1 Optimized (Non-Fragmented, 112.5 MB / 300s) |
| --- | --- | --- |
| Unbuffered Seek to 50% | `23,592,960` bytes (`60s`) | **`524,288` bytes (512 KiB)** (`150s`, **45.0x reduction**) |
| Unbuffered Seek to 90% | `41,943,040` bytes (`108s`) | **`524,288` bytes (512 KiB)** (`270s`, **80.0x reduction**) |
| Unbuffered Seek to 10% | `5,242,880` bytes (`12s`) | **`524,288` bytes (512 KiB)** (`30s`, **10.0x reduction**) |
| Scaling Behavior | `O(target_position)` sequential `moof` catch-up | **`O(1)` constant** direct keyframe byte-range jump |
| Duplicate Source Bytes | `0` | **`0`** |

---

## 2. Chromium — 107.3 MiB (`112,528,260` bytes) Non-Fragmented H.264 MP4 (`moov`-at-start, 300s)

| Repetition / Seek | Target (s) | Chosen RAP (s) | Resumed (s) | First Requested Offset | Offset % of File | Seek Latency (ms) | Bytes for Seek | Reseek Bytes | Duplicate Bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `rep1_50pct` | 150 | 150 | 150 | `56,301,660` | 50.03% | 29.9 | `524,288` | 0 | 0 |
| `rep1_90pct` | 270 | 270 | 270 | `101,282,940` | 90.01% | 24.7 | `524,288` | 0 | 0 |
| `rep1_10pct` | 30 | 30 | 30 | `11,320,380` | 10.06% | 23.5 | `524,288` | 0 | 0 |
| `rep1_near_end` | 296 | 296 | 296 | `111,028,884` | 98.67% | 24.4 | `524,288` | 0 | 0 |
| `rep2_52pct` | 156 | 156 | 156 | `58,550,724` | 52.03% | 23.5 | `524,288` | 0 | 0 |
| `rep2_92pct` | 276 | 276 | 276 | `103,532,004` | 92.01% | 21.0 | `524,288` | 0 | 0 |
| `rep2_12pct` | 36 | 36 | 36 | `13,569,444` | 12.06% | 24.9 | `524,288` | 0 | 0 |
| `rep3_54pct` | 162 | 162 | 162 | `60,799,788` | 54.03% | 27.6 | `524,288` | 0 | 0 |
| `rep3_94pct` | 282 | 282 | 282 | `105,781,068` | 94.00% | 30.1 | `524,288` | 0 | 0 |
| `rep3_14pct` | 42 | 42 | 42 | `15,818,508` | 14.06% | 23.3 | `524,288` | 0 | 0 |
| `backward_0s` (re-fetch) | 0 | 0 | 0 | `75,060` | 0.07% | 26.4 | `524,288` | `524,288` | 0 |

- Total unique bytes transferred across all 11 seeks + initial playback: **`14,417,920` bytes** (`12.81%` of the `112,528,260`-byte file).
- Console / page errors: `0`.

---

## 3. Chromium — 42.9 MiB (`45,011,700` bytes) Non-Fragmented H.264 MP4 (`moov`-at-end, 120s)

| Seek | Target (s) | Chosen RAP (s) | Resumed (s) | First Requested Offset | Offset % of File | Seek Latency (ms) | Bytes for Seek | Reseek Bytes | Duplicate Bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `moov_end_50pct` | 60 | 60 | 60 | `22,490,680` | 49.97% | 28.4 | `524,288` | 0 | 0 |
| `moov_end_90pct` | 108 | 108 | 108 | `40,483,192` | 89.94% | 33.9 | `524,288` | 0 | 0 |
| `moov_end_10pct` | 12 | 12 | 12 | `4,498,168` | 9.99% | 25.1 | `524,288` | `524,288` | 0 |

---

## 4. Firefox — 42.9 MiB (`45,011,700` bytes) Non-Fragmented H.264 MP4 (`moov`-at-start, 120s)

| Seek | Target (s) | Chosen RAP (s) | Resumed (s) | First Requested Offset | Offset % of File | Seek Latency (ms) | Bytes for Seek | Reseek Bytes | Duplicate Bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ff_50pct` | 60 | 60 | 60 | `22,521,060` | 50.03% | 28.0 | `524,288` | 0 | 0 |
| `ff_90pct` | 108 | 108 | 108 | `40,513,572` | 90.01% | 33.0 | `524,288` | 0 | 0 |

- Console / page errors: `0`.

---

## 5. Environment Scope & Unverified Matrix

- **AAC Audio (`mp4a.40.2`)**: Headless Chromium's `AudioEncoder.isConfigSupported({ codec: "mp4a.40.2" })` returned `supported: false` (while `opus` returned `supported: true`), and `ffmpeg` is not installed on the test host. Multi-track A/V muxed seeking (`seek-av.mp4`) was therefore skipped in `e2e-seeking.mjs` and remains unverified against real AAC+H.264 media on this machine.
- **Safari / iOS WebKit & Physical Multi-Device Wi-Fi**: Not tested in this Linux headless Playwright environment.
