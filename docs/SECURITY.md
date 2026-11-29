# FileStream — Security Architecture (Phase 1)

---

## 1. Threat Model & Mitigations

| Threat | Mitigation |
|---|---|
| **PIN Enumeration / Brute Force** | 4-digit PINs are generated with CSPRNG rejection sampling (no modulo bias), expire after 5 minutes, and are protected by per-IP SQLite rate limiting (`10` attempts / 5 min, `15`-minute lockout). |
| **PIN Used as Long-Term Auth** | PINs are strictly discovery credentials. Joining exchanges a valid PIN/QR token for a high-entropy 256-bit `peerSessionToken` and a single-use `wsTicket`, and still requires explicit host approval. |
| **Token Leakage at Rest** | `qrToken`, `hostSessionToken`, `peerSessionToken`, and `wsTicket` are hashed with SHA-256 before storage in SQLite. Raw secrets are never persisted. |
| **Timing Attacks** | Token and QR hash comparisons use `constantTimeEqual()` over UTF-8 byte arrays. |
| **Credential Leakage in URLs / Logs** | WebSocket authentication uses a first-message `auth:hello` handshake with a single-use `wsTicket`—never query-string tokens. The structured logger (`logger.ts`) redacts sensitive keys and never logs SDP bodies, ICE candidates, tokens, PINs, or media metadata. |
| **Session Replay** | `wsTicket` values are single-use (`used = 1` updated atomically on `auth:hello`) and expire in 30 seconds. |
| **Cross-Room Injection & Role Spoofing** | Each room is an isolated `Room` Durable Object. WebRTC signaling is only forwarded to approved peers inside the same DO, and `senderId` is always overwritten with the authenticated `peerId`. |
| **CSRF / Cross-Origin Abuse** | `origin.ts` enforces a strict `ALLOWED_ORIGINS` allowlist on both HTTP CORS requests and WebSocket `Upgrade` requests. |
| **WebSocket Flooding & Oversized Payloads** | `Room` enforces a `32 KiB` max signaling message size, rejects binary frames on signaling sockets, and rate-limits sockets at `60` messages/second. |
| **Path Traversal / Filesystem Exposure** | `SafeFilenameSchema` restricts filenames to basenames without `/`, `\`, `..`, or null bytes. Media items use opaque IDs. |

---

## 2. Deployment Security Checklist

1. Set `ENVIRONMENT = "production"` in production Wrangler config/vars.
2. Set `ALLOWED_ORIGINS` to your exact HTTPS frontend origin(s) (e.g. `https://filestream.example.com`). In production, requests missing an `Origin` header or using an unlisted origin are rejected with `403 ORIGIN_NOT_ALLOWED`.
3. Never enable `TURN` credentials on the signaling server unless explicitly required and scoped.
