# FileStream — Physical-Device Wi-Fi Testing Guide

> **Status:** Pending physical two-device execution. All automated and E2E tests in Phases 1–4 ran on same-machine loopback.

---

## 1. Prerequisites (Trusted HTTPS + WSS)
- Mobile browsers require a **secure context (HTTPS)** for `showDirectoryPicker` and full WebRTC permissions on non-localhost origins.
- Never use `localhost` or `127.0.0.1` URLs on the remote Android phone.
- Configure `ALLOWED_ORIGINS` in `server/wrangler.jsonc` with your exact HTTPS frontend origin.

---

## 2. Test Scenarios & Metrics to Capture

1. **Laptop Host ↔ Android Phone Viewer** (and reverse: **Android Phone Host ↔ Laptop Viewer**):
   - Pair via QR token and 4-digit PIN; verify host approval prompt.
   - Record **pairing latency**, **selected ICE candidate type** (`host` vs `srflx`), and **RTCPeerConnection establishment time**.
2. **Thumbnails & Progressive MP4 Playback**:
   - Measure thumbnail transfer latency and `timeToFirstPlaybackMs` on a `> 64 MiB` H.264/AAC MP4 over 5 GHz Wi-Fi.
   - Perform forward (`50%`, `90%`) and backward (`10%`) seeks; record `seekLatencyMs`, `bytesTransferredForSeek`, `rebufferCount`, and actual A/V sync.
