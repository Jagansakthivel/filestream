export function formatDuration(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatCountdown(expiresAtMs: number | undefined, nowMs = Date.now()): string {
  if (!expiresAtMs) return "00:00";
  const remainingSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function getMediaTypeLabel(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower === "video/mp4") return "MP4";
  if (lower === "video/webm") return "WEBM";
  if (lower === "video/quicktime") return "MOV";
  if (lower === "image/jpeg") return "JPG";
  if (lower === "image/png") return "PNG";
  if (lower === "image/webp") return "WEBP";
  if (lower === "image/gif") return "GIF";
  if (lower === "image/avif") return "AVIF";
  const sub = lower.split("/")[1];
  return sub ? sub.toUpperCase() : "FILE";
}
