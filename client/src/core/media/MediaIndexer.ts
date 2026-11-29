import type { MediaItem } from "@filestream/protocol/media";
import { generateOpaqueId, sanitizeFilename } from "../../utils/crypto.js";
import { resolveMediaMimeType } from "./MediaMetadata.js";

export interface IndexedLocalMedia {
  item: MediaItem;
  file: File;
  handle?: FileSystemFileHandle;
  dedupeKey: string;
}

export interface IndexResult {
  added: IndexedLocalMedia[];
  skippedUnsupported: number;
  skippedDuplicates: number;
  cancelled: boolean;
  durationMs: number;
}

export function hasDirectoryPickerSupport(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { showDirectoryPicker?: unknown })
      .showDirectoryPicker === "function"
  );
}

/**
 * Asynchronous, cancellable local media indexer.
 * Never reads entire large files into RAM during indexing and never exposes absolute paths.
 */
export class MediaIndexer {
  async indexFiles(
    files: Iterable<File | { file: File; handle?: FileSystemFileHandle }>,
    existingDedupeKeys: Set<string>,
    signal?: AbortSignal
  ): Promise<IndexResult> {
    const t0 = performance.now();
    const added: IndexedLocalMedia[] = [];
    const seen = new Set(existingDedupeKeys);
    let skippedUnsupported = 0;
    let skippedDuplicates = 0;
    let count = 0;

    for (const entry of files) {
      if (signal?.aborted) {
        return {
          added,
          skippedUnsupported,
          skippedDuplicates,
          cancelled: true,
          durationMs: performance.now() - t0,
        };
      }

      const file = entry instanceof File ? entry : entry.file;
      const handle = entry instanceof File ? undefined : entry.handle;

      const mimeType = resolveMediaMimeType(file);
      if (!mimeType) {
        skippedUnsupported += 1;
        continue;
      }

      const filename = sanitizeFilename(file.name);
      const dedupeKey = `${filename}:${file.size}:${file.lastModified}`;
      if (seen.has(dedupeKey)) {
        skippedDuplicates += 1;
        continue;
      }
      seen.add(dedupeKey);

      added.push({
        item: {
          id: generateOpaqueId("m_", 12),
          filename,
          mimeType,
          size: file.size,
          durationMs: null,
          resolution: null,
          lastModified: file.lastModified,
        },
        file,
        handle,
        dedupeKey,
      });

      // Yield periodically on large folders so UI stays responsive
      count += 1;
      if (count % 100 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    return {
      added,
      skippedUnsupported,
      skippedDuplicates,
      cancelled: false,
      durationMs: performance.now() - t0,
    };
  }

  async indexDirectoryHandle(
    dirHandle: FileSystemDirectoryHandle,
    existingDedupeKeys: Set<string>,
    signal?: AbortSignal
  ): Promise<IndexResult> {
    const collected: Array<{ file: File; handle: FileSystemFileHandle }> = [];

    const walk = async (dir: FileSystemDirectoryHandle): Promise<void> => {
      if (signal?.aborted) return;
      const entries = (
        dir as unknown as {
          values: () => AsyncIterable<FileSystemHandle>;
        }
      ).values();
      for await (const handle of entries) {
        if (signal?.aborted) return;
        if (handle.kind === "file") {
          const fileHandle = handle as FileSystemFileHandle;
          try {
            const file = await fileHandle.getFile();
            collected.push({ file, handle: fileHandle });
          } catch {
            // Skip unreadable/revoked entries
          }
        } else if (handle.kind === "directory") {
          await walk(handle as FileSystemDirectoryHandle);
        }
      }
    };

    await walk(dirHandle);
    return this.indexFiles(collected, existingDedupeKeys, signal);
  }
}
