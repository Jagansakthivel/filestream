# FileStream Phase 5 — Cross-Device Casting & Handoff Implementation

## 1. Architecture Summary

Phase 5 extends the framework-independent `FileStreamEngine` with `CastManager` (`client/src/core/casting/`) to support reliable laptop-to-phone and phone-to-laptop playback handoff, ownership-aware media routing, photo casting, video casting, and remote playback controls over WebRTC DataChannels.

### Modules Created (`client/src/core/casting/`)
- `CastState.ts` — Observable cast state machine (`idle`, `requesting`, `awaiting-approval`, `preparing`, `buffering`, `ready`, `committing`, `active`, `paused`, `recovering`, `ending`, `ended`, `declined`, `error`), `CastSessionSnapshot`, `IncomingCastRequest`, and `RemotePlaybackSnapshot`.
- `CastProtocol.ts` — `CommandOrderingGuard` (monotonic `seq` enforcement, idempotent duplicates, stale rejection) and `generateCastSessionId()`.
- `CastDiagnostics.ts` — `CastDiagnosticsTracker` measuring cast request latency, destination preparation time, time to first decoded frame, handoff completion latency, requested vs. actual position difference, preparation bytes, failed commands, cancelled sessions, reconnections, and acks.
- `CastSession.ts` — Encapsulates per-session metadata, generation, ownership route, and sequencing.
- `PlaybackHandoff.ts` — Two-phase handoff transaction coordinator with approval (`30s`) and preparation (`25s`) timeouts and rollback preserving source playback.
- `RemotePlaybackController.ts` — Controller command dispatch with ack tracking and receiver-side throttled (`250ms`) authoritative state broadcaster with command-loop prevention.
- `CastManager.ts` — Orchestrates security/consent, simultaneous cast tie-breaking, Case A/B ownership routing, photo/video preparation, autoplay restriction handling (`autoplayBlocked`), unshare/disconnect cleanup, and signaling reconnection recovery.

### Existing Modules Extended
- `packages/protocol/media.ts` — Added `playback:cast-ready`, `playback:cast-commit`, `playback:cast-failed`, `playback:cast-cancel`, `playback:cast-ended`, `playback:volume`, `playback:ack`, and session/sequence/generation fields.
- `client/src/core/transport/RangeRequestManager.ts` — Added local-owner Blob/File slicing in `requestRange()` so Case A (casting back to the media owner) reads locally with zero WebRTC byte transfers.
- `client/src/core/playback/PlaybackEngine.ts` — Added unified playback control methods (`playActive`, `pauseActive`, `seekActive`, `setPlaybackRate`, `setVolume`, `setMuted`, `stopActive`, `getStateSnapshot`).
- `client/src/core/playback/progressive/ProgressivePlayback.ts` — Fixed an `awaitingSeekReady` race in `handleSegment` where an in-flight pre-seek segment could prematurely clear `seeking` state before `onSeekReady` ran.
- `client/src/core/playback/workers/mp4.worker.ts` — Added `sidx` subsegment index lookup for fragmented MP4s seeking past parsed `moof` samples (when `sidx` is present).
- `client/src/core/FileStreamEngine.ts`, `client/index.html`, `client/src/main.ts` — Wired `engine.casting` and extended the development test harness with Cast, Accept/Decline, Auto-Accept, Remote Controls, and Cast Diagnostics.

---

## 2. Media Ownership Routing
- **Case A (`local-owner`)**: When a guest casts remote playback back to the host that owns the file, `CastManager` resolves `mediaId` in `localRegistry` and `RangeRequestManager` slices the local `File`/`Blob` directly (`0` bytes transferred over WebRTC).
- **Case B (`remote-fetch`)**: When the owner casts to a peer, the peer resolves `mediaId` in `remoteLibrary` and streams via `ProgressivePlayback` (MSE byte-range requests) or bounded Blob fallback, fetching only required ranges.

---

## 3. Security & Consent Findings
- Cast commands are ignored unless `SessionManager` reports `pairingStatus === "approved"` and an active peer connection.
- Incoming `playback:cast-request` messages require explicit destination user acceptance (`Accept` / `Decline`) unless `autoAcceptEnabled` is explicitly enabled for the current session.
- `mediaId` is strictly checked against `localRegistry` / `remoteLibrary` (no arbitrary filesystem paths or unshared media access).
- Simultaneous cast requests resolve deterministically via lexicographical device ID tie-breaking without deadlock.

---

## 4. Production UI Readiness
The framework-independent `FileStreamEngine` (`session`, `localRegistry`, `remoteLibrary`, `thumbnailScheduler`, `playback`, `casting`, and `getDiagnostics()`) now covers all Phase 1–5 engine requirements. The Warm Studio V4 React/UI layer can bind directly to `engine.casting.on("stateChange" | "incomingRequest" | "photoLoaded" | "remoteState")` without modifying core transport or media logic.
