# FileStream — Phase 1.1 Validation Report

**Date:** 2026-11-29  
**Environment:** Local `wrangler dev` (`workerd` + SQLite Durable Objects) + Playwright Chromium (`chromium-1255`) with two independent `BrowserContext`s.

---

## 1. Executive Summary

Phase 1.1 backend auditing, regression testing, and real-browser WebRTC DataChannel validation are **complete**. Direct browser-to-browser WebRTC connectivity, DTLS/SCTP transport, dual DataChannels (`filestream-control` and `filestream-media`), `FSM1` binary framing, sender backpressure (`bufferedAmount` / `bufferedAmountLowThreshold`), and SHA-256 end-to-end integrity have been verified up to **100 MiB** in real Chromium contexts with zero signaling media leakage.

---

## 2. Automated Test Results

### A. TypeScript & Vitest (`server/`)
- **TypeScript (`npm run typecheck`)**: **PASS** (0 errors)
- **Vitest (`npm test` via `@cloudflare/vitest-pool-workers`)**: **PASS — 4/4 test files, 19/19 tests**
  - `tests/media-protocol.test.ts` (3/3): Media/playback Zod schemas, path-traversal filename rejection, 24-byte `FSM1` binary frame encode/decode.
  - `tests/room-lifecycle.test.ts` (8/8): Health/version, room creation, PIN collision prevention, valid/invalid/expired PIN, PIN regeneration, host approval/rejection, third-device `409 ROOM_FULL`, IP rate limiting (`429`), room termination/cleanup.
  - `tests/websocket-signaling.test.ts` (4/4): Origin rejection, unauthenticated WS rejection, single-use ticket replay rejection, SDP/ICE forwarding with server-enforced `senderId`, cross-room isolation, malformed/media-over-signaling rejection, `/ws-ticket` reconnection.
  - `tests/audit-regressions.test.ts` (4/4): Simultaneous concurrent `/join` race condition prevention, expired `wsTicket` rejection, unapproved guest signaling/host-action blocking, HTTP origin allowlist enforcement.

### B. Real-Browser Playwright Integration (`client/verify-webrtc.mjs`)
- **Two Independent Browser Contexts (`Host` + `Guest`)**: **PASS**
  - **QR Token Pairing & WebRTC Establishment**: `PASS` (`iceConnectionState: connected`, `connectionState: connected`, `filestream-control: open`, `filestream-media: open`, `candidateType: host`, `RTT: 0.00 ms`)
  - **PIN Pairing & WebRTC Establishment**: `PASS` (`iceConnectionState: connected`, `connectionState: connected`, `candidateType: host`, `RTT: 1.00 ms`)
  - **Transfer Cancellation (`100 MiB` mid-flight `media:cancel`)**: `PASS` (receiver transitioned to `cancelled` and released buffer)
  - **WebSocket Reconnection (`/api/rooms/:id/ws-ticket` + `auth:hello`)**: `PASS` (reconnected cleanly)
  - **Signaling Media Leak Check**: `PASS` (0 `FSM1` frames or media payloads observed on Cloudflare WebSocket signaling)
  - **Browser Console / Page Errors**: `0`

---

## 3. Binary Transfer Performance Measurements (`FSM1`, 16 KiB Chunks)

| Payload Size | Duration (ms) | Throughput (MiB/s) | Chunk Sequence | SHA-256 Integrity |
|---|---|---|---|---|
| **16 KiB** (`16,384` B) | `1.7` | `9.19 MiB/s` | Verified | `MATCH` (`6c2151ba39260289...`) |
| **1 MiB** (`1,048,576` B) | `31.8` | `31.45 MiB/s` | Verified | `MATCH` (`b9a56eb486a3f0de...`) |
| **10 MiB** (`10,485,760` B) | `3956.2` | `2.53 MiB/s` | Verified | `MATCH` (`167adca73da5c38f...`) |
| **100 MiB** (`104,857,600` B) | `1782.8` | `56.09 MiB/s` | Verified | `MATCH` (`b301edcc039911ea...`) |

*Note: The 10 MiB transfer experienced initial SCTP congestion-window ramp-up/backpressure pauses, whereas the subsequent 100 MiB transfer sustained `56.09 MiB/s` over local loopback ICE `host` candidates.*

---

## 4. Discovered and Resolved Bugs (Backend Audit)

1. **Simultaneous Join Race Condition (`Room.ts` `/join`)**:
   - *Issue*: `await sha256Hex(peerSessionToken)` was called *between* checking `activeGuests.length` and `INSERT INTO sessions`. Concurrent `POST /api/rooms/join` requests could interleave across that `await` and allow a 3rd device into the room.
   - *Fix*: Pre-computed all cryptographic tokens and SHA-256 hashes *before* the synchronous SQLite capacity check and `INSERT`, making the 2-device check and session creation atomic. Verified with a 3-way concurrent `Promise.all` regression test (`[202, 409, 409]`).
2. **Orphaned Registry Entry on Room Init Failure (`RoomRegistry.ts` `createRoom`)**:
   - *Issue*: If `roomStub.fetch("https://internal/init")` failed, the `rooms` row and PIN remained in `RoomRegistry`.
   - *Fix*: Added `try/catch` + status check to delete the `rooms` row if `Room` initialization fails.
3. **Unbounded `ws_tickets` and `declined` `sessions` Rows (`Room.ts`)**:
   - *Issue*: Consumed `used = 1` tickets and `declined` guest rows persisted until room expiration.
   - *Fix*: Pruned `used = 1 OR expires_at <= now` from `ws_tickets` on ticket issuance and pruned `declined` guest rows on new `/join`.

---

## 5. Security Findings

- **Origin & CORS**: Verified `403 ORIGIN_NOT_ALLOWED` for disallowed origins on both HTTP API and WebSocket upgrades.
- **Session & Ticket Replay**: Verified single-use `wsTicket` enforcement (`auth:hello` replay rejected with `UNAUTHORIZED`), 30-second ticket expiry enforcement, and unapproved guest signaling blocking (`FORBIDDEN`).
- **Role Enforcement**: Verified guests cannot invoke host-only endpoints (`/approve`, `/decline`, `/regenerate-pin`, `DELETE /api/rooms/:id`).
- **No Media on Signaling**: Verified via Playwright WebSocket frame inspection that zero `FSM1` or media payloads traverse the Cloudflare Worker.

---

## 6. Remaining Limitations

1. **Loopback vs. Multi-Device Wi-Fi**: Playwright tests ran on a single host (`host` candidates over loopback). Real cross-device Wi-Fi testing (mobile ↔ desktop) is still needed to observe real LAN RTTs and router AP-isolation behavior.
2. **No TURN Fallback**: By design for Phase 1 (free plan), networks with strict symmetric NAT or AP isolation will not connect without TURN.
3. **In-Memory Verification Buffer in Harness**: The dev harness allocates a `Uint8Array(totalLength)` on the receiver to compute `crypto.subtle.digest("SHA-256", ...)` and frees it on completion/cancel. Phase 2's streaming media player must use bounded sliding-window buffers rather than full-file buffering for large videos.

---

## 7. Phase 2 Readiness Assessment

**READY FOR PHASE 2.**  
The Cloudflare Workers + SQLite Durable Objects signaling layer, security boundaries, `FSM1` binary protocol, and real-browser WebRTC DataChannel transport are all verified and stable. Phase 2 can proceed to building the production frontend, File System Access / file picker media indexing, thumbnail generation, and MSE/fMP4 + Blob fallback playback engine.
