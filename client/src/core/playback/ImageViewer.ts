import type { MediaItem } from "@filestream/protocol/media";
import type { ObjectUrlRegistry } from "../../utils/objectUrls.js";
import { isImageMime } from "../media/MediaMetadata.js";
import type { RangeRequestManager } from "../transport/RangeRequestManager.js";

export interface LoadedImage {
  mediaId: string;
  objectUrl: string;
  byteLength: number;
  sha256: string;
  durationMs: number;
}

export class ImageViewer {
  private currentUrl: string | null = null;
  private activeStreamId: number | null = null;

  constructor(
    private readonly rangeManager: RangeRequestManager,
    private readonly urlRegistry: ObjectUrlRegistry,
    private readonly maxBytes: number
  ) {}

  get activeObjectUrl(): string | null {
    return this.currentUrl;
  }

  async load(item: MediaItem): Promise<LoadedImage> {
    if (!isImageMime(item.mimeType)) {
      throw new Error(`Unsupported image MIME type: ${item.mimeType}`);
    }
    if (item.size <= 0 || item.size > this.maxBytes) {
      throw new Error(
        `Image size (${item.size} bytes) exceeds configured limit (${this.maxBytes} bytes)`
      );
    }

    this.cancelPending();

    const { streamId, promise } = this.rangeManager.requestRange({
      mediaId: item.id,
      offset: 0,
      length: item.size,
    });
    this.activeStreamId = streamId;

    try {
      const res = await promise;
      const blob = new Blob([new Uint8Array(res.bytes)], {
        type: item.mimeType,
      });
      const nextUrl = this.urlRegistry.create(blob);
      this.revokeCurrent();
      this.currentUrl = nextUrl;
      return {
        mediaId: item.id,
        objectUrl: nextUrl,
        byteLength: res.bytes.byteLength,
        sha256: res.sha256,
        durationMs: res.durationMs,
      };
    } finally {
      if (this.activeStreamId === streamId) {
        this.activeStreamId = null;
      }
    }
  }

  cancelPending(): void {
    if (this.activeStreamId !== null) {
      this.rangeManager.cancelTransfer(this.activeStreamId, "Image load superseded");
      this.activeStreamId = null;
    }
  }

  revokeCurrent(): void {
    if (this.currentUrl) {
      this.urlRegistry.revoke(this.currentUrl);
      this.currentUrl = null;
    }
  }

  destroy(): void {
    this.cancelPending();
    this.revokeCurrent();
  }
}
