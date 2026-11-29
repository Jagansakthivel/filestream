import type { ObjectUrlRegistry } from "../../utils/objectUrls.js";

export interface CachedThumbnail {
  mediaId: string;
  mimeType: "image/webp" | "image/jpeg" | "image/png";
  byteLength: number;
  objectUrl: string;
}

/**
 * Bounded LRU thumbnail cache (by entry count and total bytes)
 * with deterministic Object URL cleanup.
 */
export class ThumbnailCache {
  private readonly map = new Map<string, CachedThumbnail>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
    private readonly urlRegistry: ObjectUrlRegistry
  ) {}

  get size(): number {
    return this.map.size;
  }

  get currentBytes(): number {
    return this.totalBytes;
  }

  get(mediaId: string): CachedThumbnail | null {
    const entry = this.map.get(mediaId);
    if (!entry) return null;
    // Refresh LRU order
    this.map.delete(mediaId);
    this.map.set(mediaId, entry);
    return entry;
  }

  set(
    mediaId: string,
    mimeType: "image/webp" | "image/jpeg" | "image/png",
    bytes: Uint8Array
  ): CachedThumbnail {
    this.delete(mediaId);

    const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
    const objectUrl = this.urlRegistry.create(blob);
    const entry: CachedThumbnail = {
      mediaId,
      mimeType,
      byteLength: bytes.byteLength,
      objectUrl,
    };

    this.map.set(mediaId, entry);
    this.totalBytes += entry.byteLength;
    this.evictIfNeeded();
    return entry;
  }

  delete(mediaId: string): boolean {
    const existing = this.map.get(mediaId);
    if (!existing) return false;
    this.map.delete(mediaId);
    this.totalBytes -= existing.byteLength;
    this.urlRegistry.revoke(existing.objectUrl);
    return true;
  }

  clear(): void {
    for (const entry of this.map.values()) {
      this.urlRegistry.revoke(entry.objectUrl);
    }
    this.map.clear();
    this.totalBytes = 0;
  }

  private evictIfNeeded(): void {
    while (
      this.map.size > this.maxEntries ||
      this.totalBytes > this.maxBytes
    ) {
      const oldestKey = this.map.keys().next().value;
      if (!oldestKey) break;
      this.delete(oldestKey);
    }
  }
}
