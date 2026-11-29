import { isImageMime, isVideoMime } from "../media/MediaMetadata.js";

export interface GeneratedThumbnail {
  mimeType: "image/webp" | "image/jpeg";
  bytes: Uint8Array;
}

function fitDimensions(
  srcW: number,
  srcH: number,
  maxEdge: number
): { width: number; height: number } {
  if (srcW <= 0 || srcH <= 0) return { width: maxEdge, height: maxEdge };
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

async function encodeCanvas(
  canvas: OffscreenCanvas | HTMLCanvasElement
): Promise<GeneratedThumbnail> {
  if (typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas) {
    try {
      const blob = await canvas.convertToBlob({
        type: "image/webp",
        quality: 0.78,
      });
      if (blob.type === "image/webp") {
        return {
          mimeType: "image/webp",
          bytes: new Uint8Array(await blob.arrayBuffer()),
        };
      }
    } catch {
      // Fallback to JPEG
    }
    const jpeg = await canvas.convertToBlob({
      type: "image/jpeg",
      quality: 0.8,
    });
    return {
      mimeType: "image/jpeg",
      bytes: new Uint8Array(await jpeg.arrayBuffer()),
    };
  }

  const htmlCanvas = canvas as HTMLCanvasElement;
  const toBlob = (type: "image/webp" | "image/jpeg") =>
    new Promise<Blob | null>((resolve) =>
      htmlCanvas.toBlob((b) => resolve(b), type, 0.8)
    );

  const webp = await toBlob("image/webp");
  if (webp && webp.type === "image/webp") {
    return {
      mimeType: "image/webp",
      bytes: new Uint8Array(await webp.arrayBuffer()),
    };
  }
  const jpeg = await toBlob("image/jpeg");
  if (!jpeg) throw new Error("Canvas thumbnail encoding failed");
  return {
    mimeType: "image/jpeg",
    bytes: new Uint8Array(await jpeg.arrayBuffer()),
  };
}

function createCanvas(
  width: number,
  height: number
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export class ThumbnailGenerator {
  async generate(
    file: File,
    mimeType: string,
    maxEdge = 320,
    signal?: AbortSignal
  ): Promise<GeneratedThumbnail> {
    if (signal?.aborted) {
      throw new DOMException("Thumbnail generation aborted", "AbortError");
    }
    if (isImageMime(mimeType)) {
      return this.generateImageThumbnail(file, maxEdge, signal);
    }
    if (isVideoMime(mimeType)) {
      return this.generateVideoThumbnail(file, maxEdge, signal);
    }
    throw new Error(`Unsupported media type for thumbnail: ${mimeType}`);
  }

  private async generateImageThumbnail(
    file: File,
    maxEdge: number,
    signal?: AbortSignal
  ): Promise<GeneratedThumbnail> {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      try {
        if (signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const { width, height } = fitDimensions(
          bitmap.width,
          bitmap.height,
          maxEdge
        );
        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext("2d") as
          | OffscreenCanvasRenderingContext2D
          | CanvasRenderingContext2D
          | null;
        if (!ctx) throw new Error("2D context unavailable");
        ctx.drawImage(bitmap, 0, 0, width, height);
        return await encodeCanvas(canvas);
      } finally {
        bitmap.close();
      }
    }

    // Fallback via HTMLImageElement
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Image decode failed"));
        img.src = url;
      });
      const { width, height } = fitDimensions(
        img.naturalWidth,
        img.naturalHeight,
        maxEdge
      );
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d") as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null;
      if (!ctx) throw new Error("2D context unavailable");
      ctx.drawImage(img, 0, 0, width, height);
      return await encodeCanvas(canvas);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private async generateVideoThumbnail(
    file: File,
    maxEdge: number,
    signal?: AbortSignal
  ): Promise<GeneratedThumbnail> {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error("Video thumbnail seek timed out"));
        }, 10_000);

        const onAbort = () => {
          cleanup();
          reject(new DOMException("Aborted", "AbortError"));
        };
        const onError = () => {
          cleanup();
          reject(new Error("Video codec unsupported or decode failed"));
        };
        const onLoadedMetadata = () => {
          const targetTime =
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.min(1.0, video.duration * 0.1)
              : 0;
          if (targetTime > 0) {
            video.currentTime = targetTime;
          } else {
            // If duration is 0 or unknown, wait for first frame
            video.addEventListener("loadeddata", onSeeked, { once: true });
          }
        };
        const onSeeked = () => {
          cleanup();
          resolve();
        };

        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          video.removeEventListener("error", onError);
          video.removeEventListener("loadedmetadata", onLoadedMetadata);
          video.removeEventListener("seeked", onSeeked);
        };

        signal?.addEventListener("abort", onAbort);
        video.addEventListener("error", onError);
        video.addEventListener("loadedmetadata", onLoadedMetadata);
        video.addEventListener("seeked", onSeeked);
        video.src = url;
      });

      const { width, height } = fitDimensions(
        video.videoWidth,
        video.videoHeight,
        maxEdge
      );
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d") as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null;
      if (!ctx) throw new Error("2D context unavailable");
      ctx.drawImage(video, 0, 0, width, height);
      return await encodeCanvas(canvas);
    } finally {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  }
}
