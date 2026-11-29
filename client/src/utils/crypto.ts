/**
 * Generates a cryptographically random opaque ID (URL-safe base64).
 */
export function generateOpaqueId(prefix = "", byteLength = 12): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return prefix ? `${prefix}${b64}` : b64;
}

/**
 * Strips any directory path and validates a safe basename.
 */
export function sanitizeFilename(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() ?? "file";
  const cleaned = base.replace(/\0/g, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "unnamed_media";
  }
  return cleaned.slice(0, 255);
}

export async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes =
    buffer instanceof Uint8Array
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const out = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < out.length; i++) {
    hex += out[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}
