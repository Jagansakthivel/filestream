import type { MediaItem } from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";
import type { ControlChannel } from "../transport/ControlChannel.js";
import type { IndexedLocalMedia } from "./MediaIndexer.js";

export type MediaRegistryEvents = {
  changed: { added: MediaItem[]; removedIds: string[] };
};

export class MediaRegistry extends TypedEventEmitter<MediaRegistryEvents> {
  private readonly entries = new Map<string, IndexedLocalMedia>();
  private readonly dedupeKeys = new Set<string>();
  private revision = 0;

  get currentRevision(): number {
    return this.revision;
  }

  get size(): number {
    return this.entries.size;
  }

  getDedupeKeys(): Set<string> {
    return new Set(this.dedupeKeys);
  }

  listAll(): MediaItem[] {
    return Array.from(this.entries.values(), (e) => e.item);
  }

  getEntry(mediaId: string): IndexedLocalMedia | null {
    return this.entries.get(mediaId) ?? null;
  }

  getBlobForMedia(mediaId: string): Blob | null {
    return this.entries.get(mediaId)?.file ?? null;
  }

  async getFreshFile(mediaId: string): Promise<File | null> {
    const entry = this.entries.get(mediaId);
    if (!entry) return null;
    if (entry.handle) {
      try {
        const fresh = await entry.handle.getFile();
        entry.file = fresh;
        return fresh;
      } catch {
        // Permission revoked or file deleted -> remove from registry
        this.remove([mediaId]);
        return null;
      }
    }
    return entry.file;
  }

  add(items: IndexedLocalMedia[], controlChannel?: ControlChannel): void {
    const addedItems: MediaItem[] = [];
    for (const entry of items) {
      if (this.dedupeKeys.has(entry.dedupeKey)) continue;
      this.entries.set(entry.item.id, entry);
      this.dedupeKeys.add(entry.dedupeKey);
      addedItems.push(entry.item);
    }
    if (addedItems.length === 0) return;

    this.revision += 1;
    this.emit("changed", { added: addedItems, removedIds: [] });

    if (controlChannel?.isOpen) {
      // Send in bounded batches of 100
      for (let i = 0; i < addedItems.length; i += 100) {
        controlChannel.send({
          v: 1,
          type: "media:manifest-update",
          added: addedItems.slice(i, i + 100),
        });
      }
    }
  }

  remove(mediaIds: string[], controlChannel?: ControlChannel): string[] {
    const removedIds: string[] = [];
    for (const id of mediaIds) {
      const entry = this.entries.get(id);
      if (entry) {
        this.entries.delete(id);
        this.dedupeKeys.delete(entry.dedupeKey);
        removedIds.push(id);
      }
    }
    if (removedIds.length === 0) return [];

    this.revision += 1;
    this.emit("changed", { added: [], removedIds });

    if (controlChannel?.isOpen) {
      for (let i = 0; i < removedIds.length; i += 100) {
        controlChannel.send({
          v: 1,
          type: "media:manifest-update",
          removedIds: removedIds.slice(i, i + 100),
        });
      }
    }
    return removedIds;
  }

  clear(controlChannel?: ControlChannel): void {
    this.remove(Array.from(this.entries.keys()), controlChannel);
  }

  handleManifestRequest(
    msg: { cursor?: string; limit?: number; requestId?: string },
    controlChannel: ControlChannel,
    defaultPageSize = 100
  ): void {
    const all = this.listAll();
    const limit = Math.min(Math.max(1, msg.limit ?? defaultPageSize), 100);
    const startIdx = msg.cursor ? Math.max(0, Number.parseInt(msg.cursor, 10) || 0) : 0;
    const page = all.slice(startIdx, startIdx + limit);
    const nextIdx = startIdx + page.length;
    const nextCursor = nextIdx < all.length ? String(nextIdx) : null;

    controlChannel.send({
      v: 1,
      requestId: msg.requestId,
      type: "media:manifest-response",
      items: page,
      nextCursor,
      totalCount: all.length,
    });
  }
}
