# FileStream Design System — Warm Studio V4

**Tagline:** Local media. Direct connection.  
**Design Direction:** Matte industrial surfaces, restrained typography, physical control ergonomics, media-first presentation, minimal decoration, purposeful motion.

---

## 1. Design Source & Limitation Note

- Figma reference URL: `https://www.figma.com/design/HxH2l8K78GUDEkTzSjA2sD?node-id=3-12`
- **Access Limitation:** Direct Figma MCP/API access was unavailable in this environment, so implementation followed the exact Warm Studio V4 token, typography, layout, and interaction specifications.

---

## 2. Color Tokens (`client/src/styles/tokens.css`)

| Token | Hex / Value | Usage |
| :--- | :--- | :--- |
| `--fs-bg` | `#0E0E0E` | Primary matte charcoal application canvas |
| `--fs-panel` | `#171717` | Pairing card, header pills, drawers, media card frames |
| `--fs-elevated` | `#242424` | Active switcher tabs, secondary buttons, elevated controls |
| `--fs-border` | `#262626` | Hairline structural borders |
| `--fs-border-elevated` | `#363636` | Interactive control borders |
| `--fs-text-primary` | `#EDEDED` | Primary readable text and icons |
| `--fs-text-muted` | `#888888` | Secondary labels, metadata, timestamps |
| `--fs-accent` | `#FF5A1F` | Safety Orange — primary actions & active playback progress only |
| `--fs-connected` | `#22C55E` | Actual DataChannel-ready P2P connection indicator |

---

## 3. Typography (`client/src/styles/typography.css`)

- **Primary Sans:** `Geist` (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` fallback)
- **Technical Mono:** `IBM Plex Mono` (`ui-monospace, SFMono-Regular, Menlo, monospace` fallback)
- **Tabular Numbers:** `.tabular-nums` applied to room PINs, countdowns, file sizes, transfer speeds, network latency, and media durations.

---

## 4. Brand Identity

- **Custom Monogram:** `FileStreamMark` (`client/src/assets/FileStreamMark.tsx`) and `client/public/favicon.svg` — interlocking `#EDEDED` and `#FF5A1F` frames representing direct peer-to-peer pairing.
- **Browser Title:** `FileStream — Local media. Direct connection.`
- **Developer Credit:** Discreet `Built by Jagan Sakthivel` in the application shell footer (omitted in immersive Theater mode).

---

## 5. Component Ergonomics & Motion

- **PIN Keycaps:** `56px × 56px` recessed surfaces (`.fs-keycap`) with subtle inset shadow and digit transitions.
- **QR Container:** Neutral corner scanner brackets on `#0E0E0E` without decorative glows or radar rings.
- **Theater HUD:** Floating dock capped at `640px` max width, `16px` horizontal padding, `12px` backdrop blur, and 3-layer timeline (unloaded track, discontinuous `HTMLMediaElement.buffered` segments, Safety Orange progress).
- **Motion:** Powered by `motion/react` using transform/opacity transitions, honoring `prefers-reduced-motion` and the user's Settings motion override (`data-reduced-motion`).
