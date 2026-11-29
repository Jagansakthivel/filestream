# FileStream — Architecture (Phase 1)

**Tagline:** Local media. Direct connection.

FileStream is a private, browser-based peer-to-peer media browsing and streaming application. Phase 1 implements the signaling backend, room management, security controls, and the versioned peer-to-peer media protocol.

---

## 1. High-Level Topology

```
+------------------+          HTTPS / WSS           +-----------------------------+
|   Host Browser   | <----------------------------> |   Cloudflare Worker Edge    |
|  (Media Owner)   |                                |  (Origin, CORS, Routing)    |
+------------------+                                +--------------+--------------+
        ^                                                          |
        |                                            +-------------+-------------+
        |  WebRTC Peer-to-Peer                       |                           |
        |  (ICE + DTLS + SCTP DataChannels)          v                           v
        |  - filestream-control (JSON)      +----------------+          +----------------+
        |  - filestream-media (Binary)      |  RoomRegistry  |          |   Room (DO)    |
        v                                   |  (SQLite DO)   |          |  (SQLite DO +  |
+------------------+   HTTPS / WSS          +----------------+          | WS Hibernation)|
|  Guest Browser   | <------------------------------------------------> +----------------+
| (Media Consumer) |
+------------------+
```

**Strict Data Separation:**
- **Cloudflare Workers & Durable Objects** handle only room discovery, pairing approval, and lightweight WebRTC signaling (`offer`, `answer`, `ice-candidate`, `restart`).
- **Media bytes, filenames, manifests, thumbnails, and playback state** travel exclusively peer-to-peer over WebRTC Data Channels and never touch Cloudflare infrastructure.

---

## 2. Durable Objects & Hibernation

### `RoomRegistry` (Global Singleton SQLite Durable Object)
- Manages atomic, collision-safe 4-digit pairing PIN allocation (0000–9999 via CSPRNG rejection sampling).
- Stores SHA-256 hashes of high-entropy QR invitation tokens.
- Enforces IP-based rate limiting for room creation and PIN join attempts (with lockout on abuse).
- Caps total active rooms (`MAX_ACTIVE_ROOMS = 5000`) to prevent unbounded resource consumption.
- Uses Durable Object `alarm()` to prune expired rooms and stale rate-limit windows.

### `Room` (Per-Room SQLite Durable Object)
- Identified by a cryptographically random 128-bit `roomId`.
- Uses the **WebSocket Hibernation API** (`ctx.acceptWebSocket()`, `serializeAttachment()`, `deserializeAttachment()`, `webSocketMessage()`, `webSocketClose()`, `webSocketError()`).
- Hibernation allows Cloudflare to evict idle `Room` instances from memory without dropping WebSocket connections, keeping CPU/duration usage minimal on the Workers Free plan.
- Enforces a strict maximum of **2 active devices** (`host` + 1 `guest`).
- Requires explicit **host approval** before a guest can exchange WebRTC signaling messages.
- Uses `alarm()` to enforce room expiration (2 hours) and unauthenticated WebSocket handshake timeouts (5 seconds).

---

## 3. Connection Strategy (Local Wi-Fi First)

- FileStream is initially optimized for two devices on the same local Wi-Fi network.
- **ICE Configuration:** Uses host candidates and optional public STUN (`stun:stun.l.google.com:19302` in the dev harness). **TURN is disabled by default** (and no paid TURN services are used).
- **Network Reality:** Sharing a Wi-Fi network does not guarantee direct peer connectivity. Client implementations must handle:
  - Router AP / client isolation
  - Corporate or mobile VPNs
  - Browser mDNS host candidate obfuscation
  - Wi-Fi band switches or IP changes (via `webrtc:restart` ICE restart signaling)
- **Truthful Status:** Connection status must be derived directly from `RTCPeerConnection.connectionState` and `iceConnectionState`. Never display fabricated latency, Wi-Fi frequency, or network statistics.

---

## 4. Streaming & Future Browser Playback Design

### Dual DataChannel Architecture
1. **`filestream-control`** (ordered, reliable JSON): Carries manifest requests/responses, thumbnail metadata, range requests/responses, cancellation, completion, errors, and playback/cast commands.
2. **`filestream-media`** (ordered, reliable binary): Carries 24-byte `FSM1`-framed binary chunks (`streamId`, `chunkSeq`, `byteOffset`, `payloadLength`, `flags`).

### Flow Control & Bounded Memory
- **Chunk Size:** Starts conservatively at **16 KiB** (`16,384` bytes), always respecting `Math.min(preferredChunkSize, peerConnection.sctp.maxMessageSize - 24)`.
- **Sender Backpressure:** Senders must configure `mediaDc.bufferedAmountLowThreshold` (e.g., 64 KiB) and pause sending when `mediaDc.bufferedAmount` exceeds a high-water mark (e.g., 256 KiB), resuming on the `bufferedamountlow` event.
- **Cancellation & Seeking:** Random-access seeking issues a `media:cancel` for the obsolete `streamId` followed by a new `media:range-request` at the target byte offset.
- **Thumbnail Prioritization:** Thumbnail requests carry a `priority` field (`high` | `normal` | `low`) so visible viewport thumbnails are served ahead of background transfers.

### Phase 3 Progressive MP4 Playback (Implemented)
- **Dedicated Web Worker (`mp4.worker.ts`):** Runs `mp4box@2.6.0` (BSD-3-Clause) off the main thread using transferable `ArrayBuffer`s and `releaseUsedSamples()` to bound worker memory.
- **MSE & Adaptive Buffering (`MSEController.ts`, `BufferManager.ts`, `SourceBufferQueue.ts`):** Uses per-track `SourceBufferQueue`s sequenced via `updateend`, targets `3s` startup / `20s` forward / `30s` max pause / `10s` backward eviction, and recovers from `QuotaExceededError`.
- **Compatibility Fallback (`BlobPlayback.ts`):** Preserved for small supported videos (`<= 64 MiB`, e.g., WebM).
