import type { MediaItem } from "@filestream/protocol/media";
import { motion } from "motion/react";
import {
  FolderPlus,
  Laptop,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import React, { useRef, useState } from "react";
import { hasDirectoryPickerSupport } from "../core/media/MediaIndexer.js";
import type { MediaFilter } from "../core/media/RemoteLibrary.js";
import { useViewportBreakpoint } from "../hooks/useMediaQuery.js";
import { useReducedMotion } from "../hooks/useReducedMotion.js";
import { useUIStore } from "../stores/useUIStore.js";
import { MediaGrid } from "../components/gallery/MediaGrid.js";
import { Button } from "../components/ui/Primitives.js";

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
}

const FILTERS: Array<{ id: MediaFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "image", label: "Photos" },
  { id: "video", label: "Videos" },
];

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  localItems,
  remoteItems,
  filteredLocal,
  filteredRemote,
  isControlOpen,
  isRefreshingRemote,
  isIndexing,
  indexingError,
  onRefreshRemote,
  onAddFiles,
  onAddDirectory,
  onCancelIndexing,
  onUnshare,
  onClearLocal,
}) => {
  const { isMobile } = useViewportBreakpoint();
  const reducedMotion = useReducedMotion();
  const activeTab = useUIStore((s) => s.activeTab);
  const filter = useUIStore((s) => s.filter);
  const searchQuery = useUIStore((s) => s.searchQuery);
  const selectedMediaId = useUIStore((s) => s.selectedMediaId);
  const setActiveTab = useUIStore((s) => s.setActiveTab);
  const setFilter = useUIStore((s) => s.setFilter);
  const setSearchQuery = useUIStore((s) => s.setSearchQuery);
  const setSelectedMediaId = useUIStore((s) => s.setSelectedMediaId);
  const openTheater = useUIStore((s) => s.openTheater);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const items = activeTab === "local" ? filteredLocal : filteredRemote;
  const totalInTab = activeTab === "local" ? localItems.length : remoteItems.length;

  const handleShareFilesClick = () => {
    fileInputRef.current?.click();
  };

  const handleShareFolderClick = async () => {
    if (hasDirectoryPickerSupport()) {
      try {
        const handle = await (
          window as unknown as {
            showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>;
          }
        ).showDirectoryPicker();
        await onAddDirectory(handle);
        setActiveTab("local");
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
    }
    folderInputRef.current?.click();
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await onAddFiles(files);
      setActiveTab("local");
    }
    e.target.value = "";
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      await onAddFiles(files);
      setActiveTab("local");
    }
  };

  return (
    <div
      className="flex-1 flex flex-col max-w-[1600px] w-full mx-auto px-4 sm:px-6 pt-4 pb-24 md:pb-8 relative"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden native pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={handleFileInputChange}
        data-testid="input-share-files"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: "" } as Record<string, string>)}
        className="hidden"
        onChange={handleFileInputChange}
        data-testid="input-share-folder"
      />

      {/* Drag and drop overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-40 bg-[#0E0E0E]/85 border-2 border-dashed border-[#FF5A1F] flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload className="w-8 h-8 text-[#FF5A1F]" />
          <div className="text-sm font-medium text-[#EDEDED]">
            Drop photos or videos to share
          </div>
        </div>
      )}

      {/* Compact Top Navigation Bar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between mb-4">
        <div className="flex items-center gap-3 flex-wrap">
          {/* Desktop Device Switcher */}
          {!isMobile && (
            <div
              className="inline-flex p-1 rounded-[10px] bg-[#171717] border border-[#262626]"
              role="tablist"
              aria-label="Media source device"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "remote"}
                onClick={() => setActiveTab("remote")}
                data-testid="tab-remote-desktop"
                className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-[7px] text-xs font-medium transition-colors ${
                  activeTab === "remote"
                    ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                    : "text-[#888888] hover:text-[#EDEDED]"
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Connected Device</span>
                <span className="font-mono-tech text-[11px] text-[#888888] tabular-nums">
                  {remoteItems.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "local"}
                onClick={() => setActiveTab("local")}
                data-testid="tab-local-desktop"
                className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-[7px] text-xs font-medium transition-colors ${
                  activeTab === "local"
                    ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                    : "text-[#888888] hover:text-[#EDEDED]"
                }`}
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>This Device</span>
                <span className="font-mono-tech text-[11px] text-[#888888] tabular-nums">
                  {localItems.length}
                </span>
              </button>
            </div>
          )}

          {/* Filter Pills */}
          <div
            className="inline-flex p-1 rounded-[10px] bg-[#171717] border border-[#262626]"
            role="group"
            aria-label="Filter media by type"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                data-testid={`filter-${f.id}`}
                aria-pressed={filter === f.id}
                className={`h-7 px-2.5 rounded-[7px] text-xs font-medium transition-colors ${
                  filter === f.id
                    ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                    : "text-[#888888] hover:text-[#EDEDED]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <span
            className="text-xs font-mono-tech text-[#888888] tabular-nums"
            data-testid="media-count"
          >
            {items.length === totalInTab
              ? `${totalInTab} ${totalInTab === 1 ? "item" : "items"}`
              : `${items.length} of ${totalInTab}`}
          </span>
        </div>

        {/* Right: Search + Actions */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-[#888888] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search files…"
              aria-label="Search media files"
              data-testid="input-search-media"
              className="w-full h-9 pl-8 pr-7 rounded-[8px] bg-[#171717] border border-[#262626] text-xs text-[#EDEDED] placeholder:text-[#5A5A5A] focus:border-[#363636] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#888888] hover:text-[#EDEDED]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {activeTab === "remote" && (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => void onRefreshRemote()}
              disabled={!isControlOpen || isRefreshingRemote}
              aria-label="Refresh connected device library"
              data-testid="btn-refresh-remote"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshingRemote ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          )}

          {activeTab === "local" && localItems.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={onClearLocal}
              aria-label="Clear shared library"
              data-testid="btn-clear-local"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Clear</span>
            </Button>
          )}

          {!isMobile && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleShareFilesClick}
                data-testid="btn-share-files"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Share files</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => void handleShareFolderClick()}
                data-testid="btn-share-folder"
              >
                <FolderPlus className="w-4 h-4" />
                <span>Share folder</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Indexing Progress Bar */}
      {isIndexing && (
        <div className="mb-4 p-3 rounded-[10px] bg-[#171717] border border-[#262626] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[#EDEDED]">
            <span className="w-2 h-2 rounded-full bg-[#FF5A1F] animate-pulse" />
            <span>Indexing selected media…</span>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onCancelIndexing}>
            Cancel
          </Button>
        </div>
      )}

      {indexingError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-[10px] bg-[#241616] border border-[#7F1D1D] text-xs text-[#FCA5A5]"
        >
          {indexingError}
        </div>
      )}

      {/* Gallery Content or Empty State */}
      {items.length === 0 ? (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex-1 flex flex-col items-center justify-center py-16 px-4 text-center rounded-[14px] border border-[#262626] bg-[#171717]/40"
          data-testid="gallery-empty-state"
        >
          <div className="text-sm font-medium text-[#EDEDED]">
            {searchQuery || filter !== "all"
              ? "No matching media found."
              : activeTab === "local"
              ? "No media shared yet."
              : "No media shared by the connected device yet."}
          </div>
          <p className="mt-1.5 text-xs text-[#888888] max-w-sm">
            {activeTab === "local"
              ? "Select photos or videos from this device to make them browsable and streamable over the direct P2P link."
              : "Share files on the other device or switch to This Device to share your own media."}
          </p>
          {activeTab === "local" && !searchQuery && filter === "all" && (
            <div className="mt-5 flex items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleShareFilesClick}
                data-testid="btn-empty-share-files"
              >
                <Plus className="w-4 h-4" />
                <span>Share files</span>
              </Button>
              {hasDirectoryPickerSupport() && !isMobile && (
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => void handleShareFolderClick()}
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>Share folder</span>
                </Button>
              )}
            </div>
          )}
        </motion.div>
      ) : (
        <MediaGrid
          items={items}
          source={activeTab}
          isControlOpen={isControlOpen}
          selectedMediaId={selectedMediaId}
          onSelect={(item) => setSelectedMediaId(item.id)}
          onOpen={(item) => openTheater(item.id, activeTab)}
          onRemove={activeTab === "local" ? (id) => onUnshare([id]) : undefined}
        />
      )}

      {/* Mobile Bottom-Mounted Device Switcher & Orange Share Button */}
      {isMobile && (
        <div
          className="fixed bottom-0 inset-x-0 z-30 bg-[#0E0E0E]/95 backdrop-blur-md border-t border-[#262626] px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-2"
          data-testid="mobile-bottom-bar"
        >
          <div
            className="inline-flex p-1 rounded-[10px] bg-[#171717] border border-[#262626] flex-1 min-w-0"
            role="tablist"
            aria-label="Media source device"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "remote"}
              onClick={() => setActiveTab("remote")}
              data-testid="tab-remote-mobile"
              className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 h-8 px-1.5 rounded-[7px] text-xs font-medium truncate ${
                activeTab === "remote"
                  ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                  : "text-[#888888]"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Peer ({remoteItems.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "local"}
              onClick={() => setActiveTab("local")}
              data-testid="tab-local-mobile"
              className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 h-8 px-1.5 rounded-[7px] text-xs font-medium truncate ${
                activeTab === "local"
                  ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                  : "text-[#888888]"
              }`}
            >
              <Laptop className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Local ({localItems.length})</span>
            </button>
          </div>

          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={handleShareFilesClick}
            data-testid="btn-mobile-share"
            className="shrink-0 h-10 px-3"
          >
            <Plus className="w-4 h-4" />
            <span>Share</span>
          </Button>
        </div>
      )}
    </div>
  );
};
