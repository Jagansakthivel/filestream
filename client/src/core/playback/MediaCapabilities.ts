export interface BrowserMediaCapabilities {
  hasFileSystemAccess: boolean;
  hasCreateImageBitmap: boolean;
  hasOffscreenCanvas: boolean;
  hasMediaSource: boolean;
  supportedVideoMimes: string[];
  supportedMseMimes: string[];
}

const CANDIDATE_VIDEO_MIMES = [
  "video/mp4",
  "video/webm",
  "video/ogg",
];

const CANDIDATE_MSE_MIMES = [
  'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
  'video/mp4; codecs="avc1.640028, mp4a.40.2"',
  'video/webm; codecs="vp8, vorbis"',
  'video/webm; codecs="vp9, opus"',
];

export function detectBrowserMediaCapabilities(): BrowserMediaCapabilities {
  const videoEl =
    typeof document !== "undefined" ? document.createElement("video") : null;

  const supportedVideoMimes = videoEl
    ? CANDIDATE_VIDEO_MIMES.filter((m) => videoEl.canPlayType(m) !== "")
    : [];

  const hasMediaSource =
    typeof window !== "undefined" && typeof window.MediaSource === "function";

  const supportedMseMimes = hasMediaSource
    ? CANDIDATE_MSE_MIMES.filter((m) => window.MediaSource.isTypeSupported(m))
    : [];

  return {
    hasFileSystemAccess:
      typeof window !== "undefined" &&
      typeof (window as unknown as { showDirectoryPicker?: unknown })
        .showDirectoryPicker === "function",
    hasCreateImageBitmap: typeof createImageBitmap === "function",
    hasOffscreenCanvas: typeof OffscreenCanvas !== "undefined",
    hasMediaSource,
    supportedVideoMimes,
    supportedMseMimes,
  };
}

export function canPlayVideoMime(mimeType: string): boolean {
  if (typeof document === "undefined") return false;
  const video = document.createElement("video");
  return video.canPlayType(mimeType) !== "";
}
