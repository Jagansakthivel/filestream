import type { MediaItem } from "@filestream/protocol/media";
import React from "react";
import { LibraryScreen as V6LibraryScreen } from "../components/gallery/LibraryScreen.js";
import { hasDirectoryPickerSupport } from "../core/media/MediaIndexer.js";
import { useUIStore } from "../stores/useUIStore.js";

interface LibraryScreenProps {
  localItems: MediaItem[];
  remoteItems: MediaItem[];
  filteredLocal: MediaItem[];
  filteredRemote: MediaItem[];
  isControlOpen: boolean;
  isRefreshingRemote: boolean;
  isIndexing: boolean;
  indexingError: string | null;
  onRefreshRemote: () => Promise<void>;
  onAddFiles: (files: Iterable<File>) => Promise<unknown>;
  onAddDirectory: (handle: FileSystemDirectoryHandle) => Promise<unknown>;
  onCancelIndexing: () => void;
  onUnshare: (mediaIds: string[]) => void;
  onClearLocal: () => void;
  onOpenSettings: () => void;
  onDisconnect: () => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  onRefreshRemote,
  onAddFiles,
  onAddDirectory,
  ...rest
}) => {
  const setActiveTab = useUIStore((s) => s.setActiveTab);

  const handleAddFiles = async (files: FileList | File[]) => {
    await onAddFiles(files);
    setActiveTab("local");
  };

  const handleAddDirectory = async () => {
    if (!hasDirectoryPickerSupport()) return;
    try {
      const handle = await (
        window as unknown as {
          showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker();
      await onAddDirectory(handle);
      setActiveTab("local");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
    }
  };

  return (
    <V6LibraryScreen
      {...rest}
      onRefreshRemote={() => void onRefreshRemote()}
      onAddFiles={handleAddFiles}
      onAddDirectory={handleAddDirectory}
    />
  );
};
