# FileStream Casting & Remote Playback Protocol (`v: 1`)

All casting and remote playback control messages travel exclusively over the WebRTC `filestream-control` DataChannel as Zod-validated JSON envelopes (`packages/protocol/media.ts`). No media bytes or playback commands pass through Cloudflare signaling.

---

## 1. Common Envelope & Validation

Every cast session message includes:
- `v`: literal `1`
- `castSessionId`: opaque ID (`^[A-Za-z0-9_-]{8,64}$`)
- `mediaId`: opaque media ID (`^[A-Za-z0-9_-]{1,128}$`)
- `seq`: non-negative integer command sequence number (strictly monotonic per session)
- `generation`: non-negative integer session generation ID

`CommandOrderingGuard` enforces:
- `seq > lastSeen`: **accept**
- `seq === lastSeen`: **duplicate** (idempotent re-ack for commands, no re-execution)
- `seq < lastSeen`: **stale** (rejected, increments `failedCommands`)

---

## 2. Two-Phase Handoff Messages

1. **`playback:cast-request`** (`controller -> receiver`)
   - Fields: `ownerDeviceId`, `mediaKind` (`"image" | "video"`), `startPositionSec` (`0..2592000`), `playbackRate` (`0.25..4`), `intent` (`"play" | "pause" | "view"`).
   - Receiver validates `isPeerApproved()`, verifies `mediaId` is shared in either `localRegistry` (Case A) or `remoteLibrary` (Case B), and prompts user unless `autoAcceptEnabled === true`.
2. **`playback:cast-accepted`** (`receiver -> controller`)
   - Confirms destination acceptance; source transitions to `preparing` and starts preparation timeout (`25s`).
3. **`playback:cast-declined`** (`receiver -> controller`)
   - Optional `reason`; controller transitions to `declined` and **preserves source playback**.
4. **`playback:cast-ready`** (`receiver -> controller`)
   - Sent only after destination has loaded the image (`ImageViewer`) or prepared video playback, sought to `startPositionSec`, and verified readiness.
   - Fields: `actualPositionSec`, `durationSec`, `playbackRate`, `state` (`"playing" | "paused" | "ready" | "buffering"`), `autoplayBlocked`, `bytesTransferred`.
5. **`playback:cast-commit`** (`controller -> receiver`)
   - Phase 2 commit. Controller pauses local source playback **only after** sending `cast-commit`. Receiver enters `active` (or `paused` if `autoplayBlocked` / `intent === "pause"`) and begins throttled `playback:state` broadcasts.
6. **`playback:cast-failed`** (`receiver -> controller`)
   - Codes: `UNAUTHORIZED | NOT_FOUND | DECLINED | TIMEOUT | DECODE_ERROR | UNSUPPORTED | CANCELLED | STALE_SESSION | INTERNAL_ERROR`.
7. **`playback:cast-cancel`** (bidirectional)
   - Aborts an in-flight handoff before commit; rolls back without interrupting source playback.
8. **`playback:cast-ended`** (bidirectional)
   - Terminates an active cast session and cleans up destination viewer/player resources.

---

## 3. Remote Playback Control & State Sync

- **`playback:play`**, **`playback:pause`**, **`playback:seek`**, **`playback:volume`** (`controller -> receiver`):
  - Carry `castSessionId`, `mediaId`, `seq`, `generation`, plus `positionSec`, `playbackRate`, `volume` (`0..1`), or `muted`.
  - Receiver applies command under an `applyingRemoteCommand` guard (preventing feedback loops) and replies with **`playback:ack`** (`ackedSeq`, `ackedType`, `ok`, `message`).
- **`playback:state`** (`receiver -> controller`):
  - Destination is authoritative. Updates are throttled to `>= 250ms` during `timeupdate` (no `requestAnimationFrame` spam) and sent immediately on discrete transitions (`play`, `playing`, `pause`, `seeked`, `ended`).
