# FileStream — Phase 2 Implementation Guide

**Objective:** Framework-independent TypeScript browser media engine built on top of the verified Phase 1/1.1 Cloudflare Workers + SQLite Durable Objects signaling backend and `@filestream/protocol`.

---

## 1. Architecture & Module Map

```
client/src/core/
├── FileStreamEngine.ts          # Unified framework-independent facade
├── connection/
│   ├── ConnectionState.ts       # Signaling/pairing/RTC state types
│   ├── SignalingClient.ts       # WebSocket + auth:hello + Zod validation
│   ├── PeerConnection.ts        # Deterministic offer/answer, ICE queue, restart, dual DCs
│   └── SessionManager.ts        # Room HTTP lifecycle, ticket refresh, WS reconnect
├── media/
│   ├── MediaMetadata.ts         # Safe MIME resolution (raster images + video)
│   ├── MediaIndexer.ts          # Async, cancellable indexer (files, folders, drag-drop)
│   ├── MediaRegistry.ts         # Local shared media store + paginated manifest server
│   └── RemoteLibrary.ts         # Remote manifest browsing, search, filter, sort
├── thumbnails/
│   ├── ThumbnailGenerator.ts    # OffscreenCanvas/Canvas WebP+JPEG generator (<=320px)
│   ├── ThumbnailCache.ts        # Bounded LRU cache (entries + bytes + ObjectUrlRegistry)
│   └── ThumbnailScheduler.ts    # Priority queue (max 2 concurrent) + deduplication
├── transport/
│   ├── ControlChannel.ts        # Reliable ordered JSON channel (Zod-validated)
│   ├── MediaChannel.ts          # Reliable ordered binary FSM1 channel
│   ├── FlowController.ts        # bufferedAmount / bufferedAmountLowThreshold backpressure
│   ├── ChunkScheduler.ts        # Fair priority chunk scheduler using File.slice()
│   └── RangeRequestManager.ts   # Byte-range requests, sequencing, timeouts, bounds
├── playback/
│   ├── MediaCapabilities.ts     # Feature detection (canPlayType, MSE, FSA, Bitmap)
│   ├── ImageViewer.ts           # Bounded image fetch + Blob URL lifecycle
│   ├── BlobPlayback.ts          # Bounded (64 MiB default) full-file video fallback
│   └── PlaybackEngine.ts        # Unified image/video & playback:* control handler
└── diagnostics/
    ├── NetworkStats.ts          # RTCPeerConnection.getStats() reader (no fabrication)
    └── PerformanceMonitor.ts    # Measured throughput & engine telemetry
```

---

## 2. Key Design Guarantees

1. **Deterministic WebRTC Negotiation:** `host` acts as the impolite offerer and `guest` as the polite answerer. ICE candidates arriving before `remoteDescription` are queued and flushed immediately once SDP is applied. Reconnecting the signaling WebSocket (`reconnectSignaling()`) refreshes the single-use `wsTicket` without tearing down a healthy `RTCPeerConnection`.
2. **Bounded Memory & `File.slice()`:** Outbound transfers read 16 KiB chunks lazily via `Blob.slice()`, respecting `sctp.maxMessageSize - 24` and pausing when `bufferedAmount > 1 MiB` until `bufferedamountlow` (`256 KiB` threshold).
3. **Explicit Consent & Immediate Revocation:** Only user-selected files/folders are indexed. `MediaRegistry.remove()` immediately revokes blob access and pushes `media:manifest-update` to the peer.
4. **Deterministic Cleanup:** `ObjectUrlRegistry`, `RangeRequestManager.cancelAll()`, `ThumbnailScheduler.cancelAll()`, and `PeerConnectionManager.destroy()` clean up timers, listeners, Object URLs, DataChannels, and PeerConnections.
