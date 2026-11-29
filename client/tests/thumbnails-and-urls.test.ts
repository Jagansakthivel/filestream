import { describe, expect, it, vi } from "vitest";
import { MediaRegistry } from "../src/core/media/MediaRegistry.js";
import { ThumbnailCache } from "../src/core/thumbnails/ThumbnailCache.js";
import type { ThumbnailGenerator } from "../src/core/thumbnails/ThumbnailGenerator.js";
import { ThumbnailScheduler } from "../src/core/thumbnails/ThumbnailScheduler.js";
import { ObjectUrlRegistry } from "../src/utils/objectUrls.js";

describe("Thumbnail Cache, Deduplication, & Object URL Cleanup", () => {
  it("evicts LRU entries by count and byte size and revokes Object URLs", () => {
    const revoked: string[] = [];
    let seq = 0;
    vi.stubGlobal("URL", {
      createObjectURL: () => `blob:mock/${++seq}`,
      revokeObjectURL: (u: string) => revoked.push(u),
    });

    const urlReg = new ObjectUrlRegistry();
    const cache = new ThumbnailCache(2, 100, urlReg);

    cache.set("m1", "image/webp", new Uint8Array(40));
    cache.set("m2", "image/webp", new Uint8Array(40));
    expect(cache.size).toBe(2);
    expect(cache.currentBytes).toBe(80);

    // Touch m1 so m2 is LRU
    expect(cache.get("m1")).not.toBeNull();

    // Insert m3 (40 bytes) -> exceeds both count (2) and bytes (100), evicts m2
    cache.set("m3", "image/webp", new Uint8Array(40));
    expect(cache.size).toBe(2);
    expect(cache.get("m2")).toBeNull();
    expect(revoked).toContain("blob:mock/2");

    cache.clear();
    expect(cache.size).toBe(0);
    expect(urlReg.activeCount).toBe(0);

    vi.unstubAllGlobals();
  });

  it("deduplicates concurrent thumbnail generation requests", async () => {
    let calls = 0;
    const fakeGen = {
      generate: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return { mimeType: "image/webp" as const, bytes: new Uint8Array([1, 2, 3]) };
      },
    } as unknown as ThumbnailGenerator;

    const registry = new MediaRegistry();
    registry.add([
      {
        item: {
          id: "m_dedupe",
          filename: "pic.jpg",
          mimeType: "image/jpeg",
          size: 100,
          lastModified: 1,
        },
        file: new File([new Uint8Array(100)], "pic.jpg", { type: "image/jpeg" }),
        dedupeKey: "pic.jpg:100:1",
      },
    ]);

    const urlReg = new ObjectUrlRegistry();
    const cache = new ThumbnailCache(10, 1024, urlReg);
    const scheduler = new ThumbnailScheduler(fakeGen, cache, registry, 2, 320);

    const [r1, r2] = await Promise.all([
      scheduler.requestLocal("m_dedupe", "high"),
      scheduler.requestLocal("m_dedupe", "normal"),
    ]);

    expect(calls).toBe(1);
    expect(r1.bytes).toEqual(r2.bytes);
  });
});
