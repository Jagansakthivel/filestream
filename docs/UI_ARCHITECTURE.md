# FileStream UI Architecture

## 1. Overview

The Phase 6 frontend wraps the framework-independent `FileStreamEngine` in thin React 19 adapters, preserving all signaling, WebRTC DataChannel transport, media indexing, thumbnail scheduling, progressive MP4 streaming, and cross-device casting logic inside `client/src/core/`.

---

## 2. Directory Structure

```text
client/src/
├── app/
│   ├── App.tsx                     # Root workspace router & lazy screen boundaries
│   └── providers/
│       └── EngineProvider.tsx      # StrictMode-safe singleton FileStreamEngine + ?qr= consumption
├── assets/
│   └── FileStreamMark.tsx          # Custom interlocking-frame SVG monogram
├── components/
│   ├── casting/CastOverlay.tsx     # Incoming cast prompt, autoplay gesture prompt, remote HUD
│   ├── gallery/
│   │   ├── MediaCard.tsx           # Lazy-thumbnail media card with badges & remove action
│   │   └── MediaGrid.tsx           # Responsive 2–5 col grid + @tanstack/react-virtual for >40 items
│   ├── layout/AppShell.tsx         # Minimal shell, live P2P status pill, settings/disconnect, footer
│   ├── pairing/PairingHub.tsx      # QR, 4×56px PIN keycaps, copy, countdown, regen, PIN join, approval
│   ├── settings/SettingsDrawer.tsx # Device name, connection info, shortcuts, motion, real diagnostics
│   └── ui/Primitives.tsx           # Button, Kbd, and accessible focus-trapped Dialog
├── hooks/
│   ├── useCasting.ts               # CastManager snapshot & control adapter
│   ├── useConnectionState.ts       # Real SessionManager state derivation & actionable error mapping
│   ├── useMediaLibrary.ts          # Local MediaRegistry + RemoteLibrary filter/search/sort adapter
│   ├── useMediaQuery.ts            # Responsive breakpoint hooks
│   ├── usePlayback.ts              # PlaybackEngine + HTMLMediaElement buffered/timeupdate adapter
│   ├── useReducedMotion.ts         # System + user reduced-motion preference sync
│   └── useThumbnail.ts             # IntersectionObserver + ThumbnailScheduler + cancellation on scroll/unmount
├── screens/
│   ├── PairingScreen.tsx           # Instant Pairing Hub container
│   ├── LibraryScreen.tsx           # Adaptive desktop/mobile media library + file/folder sharing
│   └── TheaterScreen.tsx           # Cinematic photo/video viewer + 3-layer timeline + shortcuts
├── stores/
│   └── useUIStore.ts               # Zustand store for UI-only state (tabs, filters, modals, device name)
└── styles/
    ├── tokens.css
    ├── typography.css
    └── global.css
```

---

## 3. State Ownership Rules

1. **Engine State Stays in Core:** Connection snapshots, room sessions, media manifests, thumbnail LRU cache, MSE playback state, and casting state live in `FileStreamEngine` and are observed via event subscriptions in hooks.
2. **UI-Only State in Zustand:** `useUIStore` stores active device tab (`local` / `remote`), search query, type filter, sort order, selected/theater media IDs, modal open flags, device name, and reduced-motion preference.
3. **StrictMode Safety:** `EngineProvider` instantiates `FileStreamEngine` via a module-scoped singleton factory and cleans up on `window` `beforeunload`, preventing React `StrictMode` double-mount from creating duplicate rooms or WebSockets.
4. **Bundle Splitting:** `LibraryScreen`, `TheaterScreen`, and `SettingsDrawer` are loaded via `React.lazy`, keeping the initial pairing bundle under 451 kB (147 kB gzip).
5. **Preserved Harnesses:** `harness.html` (Phase 1.1 binary harness) and `dev-harness.html` (Phase 2–5 engine harness) remain intact alongside `index.html`.
