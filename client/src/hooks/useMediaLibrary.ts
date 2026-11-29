import type { MediaItem } from "@filestream/protocol/media";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";
import { isImageMime, isVideoMime } from "../core/media/MediaMetadata.js";
import type { MediaFilter, MediaSort } from "../core/media/RemoteLibrary.js";
import { useUIStore } from "../stores/useUIStore.js";

function filterAndSort(
  items: MediaItem[],
  filter: MediaFilter,
  search: string,
  sort: MediaSort
): MediaItem[] {
  let list = items;
  if (filter === "image") {
    list = list.filter((i) => isImageMime(i.mimeType));
  } else if (filter === "video") {
    list = list.filter((i) => isVideoMime(i.mimeType));
  }
  const q = search.trim().toLowerCase();
  if (q) {
    list = list.filter((i) => i.filename.toLowerCase().includes(q));
  }
  const sorted = [...list];
  if (sort === "name-asc") {
    sorted.sort((a, b) => a.filename.localeCompare(b.filename));
  } else if (sort === "date-desc") {
    sorted.sort((a, b) => b.lastModified - a.lastModified);
  } else if (sort === "size-desc") {
    sorted.sort((a, b) => b.size - a.size);
  }
  return sorted;
}

export function useMediaLibrary(isControlOpen: boolean) {
  const engine = useEngine();
  const activeTab = useUIStore((s) => s.activeTab);
  const filter = useUIStore((s) => s.filter);
  const searchQuery = useUIStore((s) => s.searchQuery);
  const sort = useUIStore((s) => s.sort);

  const [localItems, setLocalItems] = useState<MediaItem[]>(() =>
    engine.localRegistry.listAll()
  );
  const [remoteItems, setRemoteItems] = useState<MediaItem[]>(() =>
    engine.remoteLibrary.query()
  );
  const [isRefreshingRemote, setIsRefreshingRemote] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [indexingError, setIndexingError] = useState<string | null>(null);
  const autoRefreshedRef = useRef(false);

  useEffect(() => {
    setLocalItems(engine.localRegistry.listAll());
    setRemoteItems(engine.remoteLibrary.query());

    const unsubs = [
      engine.localRegistry.on("changed", () => {
        setLocalItems(engine.localRegistry.listAll());
      }),
      engine.remoteLibrary.on("updated", () => {
        setRemoteItems(engine.remoteLibrary.query());
      }),
      engine.remoteLibrary.on("invalidated", () => {
        setRemoteItems([]);
        autoRefreshedRef.current = false;
      }),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [engine]);

  const refreshRemote = useCallback(async () => {
    if (!engine.controlChannel.isOpen) return;
    setIsRefreshingRemote(true);
    try {
      await engine.remoteLibrary.refresh(engine.controlChannel, engine.config.manifestPageSize);
    } finally {
      setIsRefreshingRemote(false);
    }
  }, [engine]);

  useEffect(() => {
    if (isControlOpen && !autoRefreshedRef.current) {
      autoRefreshedRef.current = true;
      void refreshRemote().catch(() => {
        autoRefreshedRef.current = false;
      });
    } else if (!isControlOpen) {
      autoRefreshedRef.current = false;
    }
  }, [isControlOpen, refreshRemote]);

  const addFiles = useCallback(
    async (files: Iterable<File>) => {
      setIsIndexing(true);
      setIndexingError(null);
      try {
        return await engine.addLocalFiles(files);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setIndexingError(msg);
        throw err;
      } finally {
        setIsIndexing(false);
      }
    },
    [engine]
  );

  const addDirectory = useCallback(
    async (dirHandle: FileSystemDirectoryHandle) => {
      setIsIndexing(true);
      setIndexingError(null);
      try {
        return await engine.addLocalDirectory(dirHandle);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setIndexingError(msg);
        throw err;
      } finally {
        setIsIndexing(false);
      }
    },
    [engine]
  );

  const cancelIndexing = useCallback(() => {
    const controller = (engine as unknown as { indexAbortController?: AbortController | null })
      .indexAbortController;
    controller?.abort();
    setIsIndexing(false);
  }, [engine]);

  const unshare = useCallback(
    (mediaIds: string[]) => {
      engine.unshareMedia(mediaIds);
    },
    [engine]
  );

  const clearLocal = useCallback(() => {
    const ids = engine.localRegistry.listAll().map((i) => i.id);
    if (ids.length > 0) {
      engine.unshareMedia(ids);
    }
  }, [engine]);

  const filteredLocal = useMemo(
    () => filterAndSort(localItems, filter, searchQuery, sort),
    [localItems, filter, searchQuery, sort]
  );

  const filteredRemote = useMemo(
    () => filterAndSort(remoteItems, filter, searchQuery, sort),
    [remoteItems, filter, searchQuery, sort]
  );

  const activeItems = activeTab === "local" ? filteredLocal : filteredRemote;

  return {
    localItems,
    remoteItems,
    filteredLocal,
    filteredRemote,
    activeItems,
    isRefreshingRemote,
    isIndexing,
    indexingError,
    refreshRemote,
    addFiles,
    addDirectory,
    cancelIndexing,
    unshare,
    clearLocal,
  };
}
