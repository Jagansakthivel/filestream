# FileStream — Browser Compatibility Matrix

FileStream uses progressive feature detection (`client/src/core/playback/MediaCapabilities.ts`, `client/src/core/media/MediaIndexer.ts`) rather than assuming universal browser APIs.

| Feature | Chromium (Desktop/Android) | Firefox | Safari (macOS/iOS) | FileStream Fallback |
|---|---|---|---|---|
| **WebRTC DataChannels (`RTCDataChannel`)** | Supported | Supported | Supported | Required (core transport) |
| **Folder Picker (`showDirectoryPicker`)** | Supported (HTTPS / localhost) | Not supported | Partial (OPFS only, no arbitrary folder) | Falls back to `<input type="file" webkitdirectory multiple>` or multi-file `<input>` / drag-and-drop |
| **`createImageBitmap(..., { imageOrientation })`** | Supported | Supported | Supported (15+) | Falls back to `HTMLImageElement` + `URL.createObjectURL()` |
| **`OffscreenCanvas.convertToBlob()`** | Supported | Supported (105+) | Supported (16.4+) | Falls back to `HTMLCanvasElement.toBlob()` |
| **Thumbnail WebP Encoding** | Supported | Supported | Supported (16+) / partial | Falls back to `image/jpeg` automatically |
| **Video Thumbnail Frame Capture** | MP4 (H.264), WebM (VP8/VP9) | MP4, WebM | MP4 (H.264/HEVC); WebM limited | Graceful error reported to remote peer (`UNSUPPORTED_FORMAT`) |
| **Media Source Extensions (`MediaSource`)** | Supported | Supported | `ManagedMediaSource` (iOS 17.1+); limited MSE on iOS | Phase 2 uses bounded `BlobPlayback` (<= 64 MiB) |
