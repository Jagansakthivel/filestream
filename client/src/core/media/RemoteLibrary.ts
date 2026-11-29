import type {
  MediaControlMessage,
  MediaItem,
} from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";
import type { ControlChannel } from "../transport/ControlChannel.js";
import { isImageMime, isVideoMime } from "./MediaMetadata.js";

export type MediaFilter = "all" | "image" | "video";
export type MediaSort = "name-asc" | "date-desc" | "size-desc";

export type RemoteLibraryEvents = {
  updated: MediaItem[];
  invalidated: void;
};

export class RemoteLibrary extends TypedEventEmitter<RemoteLibraryEvents> {
  private readonly items = new Map<string, MediaItem>();
  private revision = 0;
  private pendingPageResolve: ((res: { items: MediaItem[]; nextCursor: string | null }) => void) | null = null;
  private pendingPageReject: ((err: Error) => void) | null = null;

  get currentRevision(): number {
    return this.revision;
  }

  get size(): number {
    return this.items.size;
  }

  getItem(mediaId: string): MediaItem | null {
    return this.items.get(mediaId) ?? null;
  }

  query(opts?: {
    search?: string;
    filter?: MediaFilter;
    sort?: MediaSort;
  }): MediaItem[] {
    let list = Array.from(this.items.values());

    if (opts?.filter === "image") {
      list = list.filter((i) => isImageMime(i.mimeType));
    } else if (opts?.filter === "video") {
      list = list.filter((i) => isVideoMime(i.mimeType));
    }

    if (opts?.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      list = list.filter((i) => i.filename.toLowerCase().includes(q));
    }

    const sort = opts?.sort ?? "name-asc";
    if (sort === "name-asc") {
      list.sort((a, b) => a.filename.localeCompare(b.filename));
    } else if (sort === "date-desc") {
      list.sort((a, b) => b.lastModified - a.lastModified);
    } else if (sort === "size-desc") {
      list.sort((a, b) => b.size - a.size);
    }

    return list;
  }

  async refresh(
    controlChannel: ControlChannel,
    pageSize = 100
  ): Promise<MediaItem[]> {
    if (!controlChannel.isOpen) {
      throw new Error("Control channel is not open");
    }
    this.items.clear();
    let cursor: string | undefined;

    do {
      const page = await new Promise<{
        items: MediaItem[];
        nextCursor: string | null;
      }>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingPageResolve = null;
          this.pendingPageReject = null;
          reject(new Error("Manifest request timed out"));
        }, 10_000);

        this.pendingPageResolve = (res) => {
          clearTimeout(timer);
          resolve(res);
        };
        this.pendingPageReject = (err) => {
          clearTimeout(timer);
          reject(err);
        };

        controlChannel.send({
          v: 1,
          type: "media:manifest-request",
          cursor,
          limit: pageSize,
        });
      });

      for (const item of page.items) {
        this.items.set(item.id, item);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    this.revision += 1;
    const all = this.query();
    this.emit("updated", all);
    return all;
  }

  handleControlMessage(msg: MediaControlMessage): void {
    if (msg.type === "media:manifest-response") {
      const resolve = this.pendingPageResolve;
      this.pendingPageResolve = null;
      this.pendingPageReject = null;
      resolve?.({
        items: msg.items,
        nextCursor: msg.nextCursor ?? null,
      });
      return;
    }

    if (msg.type === "media:manifest-update") {
      if (msg.added) {
        for (const item of msg.added) {
          this.items.set(item.id, item);
        }
      }
      if (msg.removedIds) {
        for (const id of msg.removedIds) {
          this.items.delete(id);
        }
      }
      this.revision += 1;
      this.emit("updated", this.query());
    }
  }

  invalidate(): void {
    this.pendingPageReject?.(new Error("Remote library invalidated"));
    this.pendingPageResolve = null;
    this.pendingPageReject = null;
    this.items.clear();
    this.revision += 1;
    this.emit("invalidated", undefined);
  }
}
