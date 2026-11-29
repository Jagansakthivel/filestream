/**
 * Cryptographically secure token, ID, PIN, hashing, and constant-time comparison helpers.
 */

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function generateRoomId(): string {
  return generateRandomToken(16); // 128-bit URL-safe ID (22 chars)
}

export function generatePeerId(): string {
  return `p_${generateRandomToken(12)}`; // 96-bit peer ID
}

/**
 * Generates a uniform 4-digit PIN (0000-9999) using rejection sampling
 * to eliminate modulo bias.
 */
export function generateFourDigitPin(): string {
  const buf = new Uint16Array(1);
  const limit = 60000; // Largest multiple of 10000 <= 65536
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0]!;
    if (val < limit) {
      return (val % 10000).toString().padStart(4, "0");
    }
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Constant-time string comparison over UTF-8 bytes.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const ba = i < bytesA.length ? bytesA[i]! : 0;
    const bb = i < bytesB.length ? bytesB[i]! : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (!auth) return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]{32,128})$/.exec(auth.trim());
  return match ? match[1]! : null;
}
