# FileStream

**Local media. Direct connection.**

[Open FileStream](https://filestream-app.vercel.app/) · [Portfolio](https://jagansakthivel.github.io/#work)

FileStream is a private, zero-cloud browser-to-browser media streaming and cross-device casting system. It streams full-fidelity local video and photos directly between devices over WebRTC DataChannels with progressive keyframe-aligned seeking, remote playback controls, and adaptive chunk buffering — featuring a responsive studio interface with light and dark themes.

---

## Interface

| Pairing | Media library |
| --- | --- |
| ![Pairing screen](docs/screenshots/filestream-pairing-demo.webp) | ![Media library](docs/screenshots/filestream-library.webp) |

Playback and connectivity are under active development and may vary by browser and network.

## Highlights

- **Direct P2P Streaming**: Video and image assets are streamed directly from device storage to peer displays without cloud media relays or storage.
- **Studio Interface**: Responsive pairing, media library and cinema-focused player with light and dark themes.
- **Progressive MP4 & Seeking**: Keyframe-aligned remote seeking, dynamic chunk buffering, and cancellation tokens help manage network stalls.
- **Cross-Device Casting**: Cast playback to remote connected displays with bidirectional ownership routing and playback state sync.
- **Zero-Cloud Signaling**: Ultra-lightweight Cloudflare Workers + Durable Objects with WebSocket Hibernation for pairing and WebRTC negotiation.
- **High-Security Pairing**: 4-digit PINs and secure QR invitation codes with mandatory host approval dialogs.

---

## Live Deployment & Dedicated Ports

- **Production app**: https://filestream-app.vercel.app/
- **Signaling Worker**: `https://filestream-signaling.jagansakthi979.workers.dev`
- **Client Dev Server**: `http://localhost:5182` (dedicated port, `strictPort: true`)
- **Local Signaling Dev**: `http://localhost:8787`

---

## Architecture Overview

```
filestream/
├── client/                     # React + Vite + Tailwind + Motion frontend
│   ├── src/
│   │   ├── app/                # App container & EngineProvider adapter
│   │   ├── components/         # UI tokens, PairingHub, MediaGrid, Theater, Casting, Settings
│   │   ├── hooks/              # Custom engine hooks (playback, casting, thumbnails, etc.)
│   │   ├── stores/             # Zustand UI state store
│   │   ├── core/               # Framework-independent FileStreamEngine & managers
│   │   └── styles/             # Tokens, typography & global CSS
├── docs/                       # Architecture, protocol, security, and design specs
│   ├── ARCHITECTURE.md
│   ├── DESIGN_SYSTEM.md
│   ├── PROTOCOL.md
│   ├── SECURITY.md
│   ├── UI_ARCHITECTURE.md
│   └── PHASE_6_IMPLEMENTATION.md
├── packages/
│   └── protocol/               # Shared TypeScript + Zod schemas & binary framing
└── server/                     # Cloudflare Workers + Durable Objects with WebSocket Hibernation
    ├── src/
    └── tests/
```

---

## Getting Started

### 1. Install Dependencies
```bash
# Install server dependencies
cd server && npm install

# Install client dependencies
cd ../client && npm install
```

### 2. Run Tests & Validation
```bash
# Server tests
cd server && npm test

# Client tests
cd ../client && npm test
```

### 3. Start Local Servers
```bash
# Start signaling server
cd server
npx wrangler dev --port 8787 --local

# Start client server on dedicated port 5182
cd ../client
npm run dev
```

Open `http://localhost:5182` in your browser.

---

## Cloudflare Worker Deployment

To deploy the signaling worker to Cloudflare Workers (Free Plan):

```bash
cd server
npx wrangler deploy
```

---

## Known limitations

- Pairing and peer connectivity can vary with browser, firewall and network configuration.
- Progressive video playback, buffering and remote seeking are still being refined; compatibility depends on the media container and codecs supported by the receiving browser.
- Cross-device casting should be validated on the intended physical devices before relying on it.

See [architecture](docs/ARCHITECTURE.md) and [protocol](docs/PROTOCOL.md) for implementation details.

## Author

Built by **Jagan Sakthivel** ([@Jagansakthivel](https://github.com/Jagansakthivel))
