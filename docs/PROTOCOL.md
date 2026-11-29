# FileStream — Protocol Specification (Phase 1)

Protocol Version: `1.0.0` | Media Protocol Version: `1`

---

## 1. HTTP API

All JSON responses follow a consistent envelope:
- Success: `{ "ok": true, ... }`
- Error: `{ "ok": false, "error": { "code": "<ERROR_CODE>", "message": "<human-readable>" } }`

### `GET /health`
Returns server health status (`200 OK`).

### `GET /api/version`
Returns service name, build version, and `protocolVersion` (`200 OK`).

### `POST /api/rooms`
Creates a new room in `RoomRegistry` and initializes its `Room` Durable Object.
- **Response (`201 Created`):**
  ```json
  {
    "ok": true,
    "roomId": "...",
    "pin": "4821",
    "pinExpiresAt": 1795926980986,
    "qrToken": "...",
    "roomExpiresAt": 1795933880986,
    "hostPeerId": "p_...",
    "hostSessionToken": "...",
    "wsTicket": "..."
  }
  ```

### `POST /api/rooms/join`
Joins a room using either `{ "pin": "4821" }` or `{ "qrToken": "..." }` (with optional `roomId`).
- **Response (`202 Accepted`):**
  ```json
  {
    "ok": true,
    "roomId": "...",
    "peerId": "p_...",
    "status": "pending",
    "peerSessionToken": "...",
    "wsTicket": "..."
  }
  ```
- **Errors:** `404 INVALID_PIN`, `410 PIN_EXPIRED`, `401 INVALID_QR_TOKEN`, `409 ROOM_FULL`, `429 RATE_LIMITED`.

### `POST /api/rooms/:id/approve`
Requires `Authorization: Bearer <hostSessionToken>` and body `{ "peerId": "p_..." }`.
- Grants peer access (`200 OK`), emits `room:approved` to guest and `peer:connected` to both peers.

### `POST /api/rooms/:id/decline`
Requires `Authorization: Bearer <hostSessionToken>` and body `{ "peerId": "p_..." }`.
- Denies peer access (`200 OK`), emits `room:declined`, and closes guest WebSocket (`4003`).

### `POST /api/rooms/:id/regenerate-pin`
Requires `Authorization: Bearer <hostSessionToken>`.
- Atomically allocates a new collision-safe 4-digit PIN with a fresh 5-minute TTL (`200 OK`).

### `POST /api/rooms/:id/ws-ticket`
Requires `Authorization: Bearer <sessionToken>` (host or approved/pending guest).
- Issues a fresh, single-use, 30-second `wsTicket` for authenticated WebSocket reconnection (`200 OK`).

### `DELETE /api/rooms/:id`
Requires `Authorization: Bearer <hostSessionToken>`.
- Terminates the room (`200 OK`), notifies connected peers (`room:expired`), closes sockets (`4004`), and removes the room from `RoomRegistry`.

---

## 2. WebSocket Signaling (`GET /ws?roomId=<id>`)

### Authentication Handshake
1. Client opens WebSocket to `GET /ws?roomId=<id>` (no tokens or PINs in the URL).
2. Server accepts socket via `ctx.acceptWebSocket(server)` and sets a **5-second** auth deadline.
3. Client's first message **must** be:
   ```json
   { "type": "auth:hello", "ticket": "<single-use-wsTicket>" }
   ```
4. Server validates the SHA-256 hash of `ticket`, marks it `used = 1` atomically, attaches `{ peerId, role, authenticated: true }` via `serializeAttachment()`, and responds with `room:joined`.

### Signaling Messages
- **Lifecycle:** `room:joined`, `room:approved`, `room:declined`, `room:expired`, `peer:connected`, `peer:disconnected`, `peer:reconnecting`
- **WebRTC (forwarded only between approved peers in the same room):** `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, `webrtc:restart`
- **Keepalive & Errors:** `connection:ping`, `connection:pong`, `error`

Server always overwrites `senderId` with the authenticated `peerId` from the socket attachment.

---

## 3. Peer-to-Peer Media Protocol (WebRTC Data Channels Only)

Defined in `packages/protocol/media.ts` (`v: 1`).

### Control Channel (`filestream-control`)
- **Browsing:** `media:manifest-request`, `media:manifest-response`, `media:manifest-update`, `media:thumbnail-request`, `media:thumbnail-response`
- **Streaming:** `media:open`, `media:range-request`, `media:range-response`, `media:cancel`, `media:complete`, `media:error`
- **Playback / Cast:** `playback:cast-request`, `playback:cast-accepted`, `playback:cast-declined`, `playback:play`, `playback:pause`, `playback:seek`, `playback:state`

### Binary Channel (`filestream-media`)
Each binary message carries a **24-byte big-endian header** followed by the raw payload:

| Offset | Size | Type | Field |
|---|---|---|---|
| 0 | 4 | `uint32` | Magic `0x46534D31` (`"FSM1"`) |
| 4 | 4 | `uint32` | `streamId` |
| 8 | 4 | `uint32` | `chunkSeq` |
| 12 | 8 | `uint64` | `byteOffset` |
| 20 | 2 | `uint16` | `payloadLength` |
| 22 | 1 | `uint8` | `flags` (`bit 0` = `isLastChunk`) |
| 23 | 1 | `uint8` | `reserved` (`0`) |
| 24 | `N` | `bytes` | Chunk payload |
