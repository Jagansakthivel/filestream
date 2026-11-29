import { describe, expect, it } from "vitest";
import { MediaIndexer } from "../src/core/media/MediaIndexer.js";
import { MediaRegistry } from "../src/core/media/MediaRegistry.js";
import { RemoteLibrary } from "../src/core/media/RemoteLibrary.js";
import type { ControlChannel } from "../src/core/transport/ControlChannel.js";

function makeFakeFiles(count: number): File[] {
  const files: File[] = [];
  for (let i = 0; i < count; i++) {
    files.push(
      new File([new Uint8Array([i & 0xff])], `photo_${i}.jpg`, {
        type: "image/jpeg",
        lastModified: 1732860000000 + i,
      })
    );
  }
  return files;
}

describe("Media Indexing, Pagination, & Authorization", () => {
  it("indexes 10, 100, and 500 files, filters unsupported formats, and deduplicates", async () => {
    const indexer = new MediaIndexer();
    for (const count of [10, 100, 500]) {
      const files = makeFakeFiles(count);
      files.push(
        new File(["<html>bad</html>"], "evil.html", { type: "text/html" }),
        new File(["<svg></svg>"], "vector.svg", { type: "image/svg+xml" })
      );
      const res = await indexer.indexFiles(files, new Set());
      expect(res.cancelled).toBe(false);
      expect(res.added.length).toBe(count);
      expect(res.skippedUnsupported).toBe(2);

      // Deduplicate on second pass
      const dedupeKeys = new Set(res.added.map((a) => a.dedupeKey));
      const res2 = await indexer.indexFiles(files, dedupeKeys);
      expect(res2.added.length).toBe(0);
      expect(res2.skippedDuplicates).toBe(count);
    }
  });

  it("supports cancellable indexing", async () => {
    const indexer = new MediaIndexer();
    const ac = new AbortController();
    ac.abort();
    const res = await indexer.indexFiles(makeFakeFiles(10), new Set(), ac.signal);
    expect(res.cancelled).toBe(true);
    expect(res.added.length).toBe(0);
  });

  it("paginates manifests and revokes access on media removal", async () => {
    const indexer = new MediaIndexer();
    const indexed = await indexer.indexFiles(makeFakeFiles(150), new Set());
    const registry = new MediaRegistry();
    registry.add(indexed.added);

    const sentMessages: any[] = [];
    const mockControl = {
      isOpen: true,
      send: (m: any) => {
        sentMessages.push(m);
        return true;
      },
    } as unknown as ControlChannel;

    // Request page 1 (limit 100)
    registry.handleManifestRequest({ limit: 100 }, mockControl);
    expect(sentMessages[0].type).toBe("media:manifest-response");
    expect(sentMessages[0].items.length).toBe(100);
    expect(sentMessages[0].nextCursor).toBe("100");
    expect(sentMessages[0].totalCount).toBe(150);

    // Request page 2
    registry.handleManifestRequest({ cursor: "100", limit: 100 }, mockControl);
    expect(sentMessages[1].items.length).toBe(50);
    expect(sentMessages[1].nextCursor).toBeNull();

    // Remove first item -> revokes blob access & emits manifest-update
    const firstId = indexed.added[0]!.item.id;
    expect(registry.getBlobForMedia(firstId)).not.toBeNull();
    registry.remove([firstId], mockControl);
    expect(registry.getBlobForMedia(firstId)).toBeNull();
    expect(sentMessages[2].type).toBe("media:manifest-update");
    expect(sentMessages[2].removedIds).toEqual([firstId]);

    // RemoteLibrary.refresh fetches all pages and applies manifest-update removal
    const remote = new RemoteLibrary();
    const refreshControl = {
      isOpen: true,
      send: (m: any) => {
        if (m.type === "media:manifest-request") {
          const idx = m.cursor ? Number.parseInt(m.cursor, 10) : 0;
          const page = idx === 0 ? sentMessages[0] : sentMessages[1];
          queueMicrotask(() => remote.handleControlMessage(page));
        }
        return true;
      },
    } as unknown as ControlChannel;

    const loaded = await remote.refresh(refreshControl, 100);
    expect(loaded.length).toBe(150);
    expect(remote.size).toBe(150);
    remote.handleControlMessage(sentMessages[2]);
    expect(remote.getItem(firstId)).toBeNull();
    expect(remote.size).toBe(149);
  });
});
