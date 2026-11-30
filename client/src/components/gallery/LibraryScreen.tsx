import type { MediaItem } from "@filestream/protocol/media";
import {
  Film,
  FolderOpen,
  Image as ImageIcon,
  Laptop,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
  Smartphone,
  Sparkles,
} from "lucide-react";
import React, { useRef } from "react";
import { FileStreamMark } from "../../assets/FileStreamMark.js";
import type { MediaFilter } from "../../core/media/RemoteLibrary.js";
import { useUIStore } from "../../stores/useUIStore.js";
import { Button } from "../ui/Primitives.js";
import { LoadingPulse, SearchField, ThemeSwitch, Tooltip } from "../ui/UiverseControls.js";
import { MediaGrid } from "./MediaGrid.js";

interface LibraryScreenProps {
  localItems: MediaItem[];
  remoteItems: MediaItem[];
  filteredLocal: MediaItem[];
  filteredRemote: MediaItem[];
  isControlOpen: boolean;
  isRefreshingRemote: boolean;
  isIndexing: boolean;
  indexingError: string | null;
  onRefreshRemote: () => void;
  onAddFiles: (files: FileList | File[]) => Promise<void>;
  onAddDirectory: () => Promise<void>;
  onCancelIndexing: () => void;
  onUnshare: (mediaIds: string[]) => void;
  onClearLocal: () => void;
  onOpenSettings: () => void;
  onDisconnect: () => void;
}

const FILTER_OPTIONS: Array<{ value: MediaFilter; label: string; icon: React.ReactNode }> = [
  { value: "all", label: "All media", icon: <Sparkles className="w-3.5 h-3.5" /> },
  { value: "image", label: "Photos", icon: <ImageIcon className="w-3.5 h-3.5" /> },
  { value: "video", label: "Videos", icon: <Film className="w-3.5 h-3.5" /> },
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
  onOpenSettings,
  onDisconnect,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const activeTab = useUIStore((s) => s.activeTab);
  const setActiveTab = useUIStore((s) => s.setActiveTab);
  const filter = useUIStore((s) => s.filter);
  const setFilter = useUIStore((s) => s.setFilter);
  const searchQuery = useUIStore((s) => s.searchQuery);
  const setSearchQuery = useUIStore((s) => s.setSearchQuery);
  const selectedMediaId = useUIStore((s) => s.selectedMediaId);
  const setSelectedMediaId = useUIStore((s) => s.setSelectedMediaId);
  const openTheater = useUIStore((s) => s.openTheater);
  const deviceName = useUIStore((s) => s.deviceName);

  const isLocalTab = activeTab === "local";
  const visibleItems = isLocalTab ? filteredLocal : filteredRemote;
  const rawTabItems = isLocalTab ? localItems : remoteItems;

  const photoCount = rawTabItems.filter((i) => i.mimeType.startsWith("image/")).length;
  const videoCount = rawTabItems.filter((i) => i.mimeType.startsWith("video/")).length;

  const handleChooseFiles = () => {
    fileInputRef.current?.click();
  };

  const handleChooseFolder = () => {
    if ("showDirectoryPicker" in window) {
      void onAddDirectory();
    } else {
      folderInputRef.current?.click();
    }
  };

  return (
    <div className="studio-library flex-1 flex flex-col md:flex-row min-h-0">
      {/* Hidden File/Folder Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onAddFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: "" } as Record<string, string>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onAddFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />

      {/* Desktop Integrated Sidebar */}
      <aside className="studio-library-sidebar hidden md:flex flex-col w-[228px] lg:w-[252px] shrink-0 bg-[var(--fs-nav)] border-r border-[var(--fs-border)] p-4 justify-between theme-surface-transition">
        <div className="studio-sidebar-top space-y-6">
          {/* Brand Header */}
          <div className="studio-sidebar-brand flex items-center justify-between px-1.5 pt-0.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileStreamMark size={22} />
              <span className="font-display text-[15px] font-semibold text-[var(--fs-text)] truncate">
                FileStream
              </span>
            </div>
            <ThemeSwitch />
          </div>

          {/* Devices Navigation */}
          <div className="space-y-1.5">
            <div className="px-2 text-[11px] font-medium text-[var(--fs-text-secondary)]">
              Devices
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("remote")}
              data-testid="tab-remote-library"
              aria-pressed={activeTab === "remote"}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === "remote"
                  ? "bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-[var(--fs-shadow-sm)] border border-[var(--fs-border)]"
                  : "text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)]"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Smartphone className="w-4 h-4 shrink-0 text-[var(--fs-accent)]" />
                <span className="truncate">Connected device</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--fs-connected)]" />
                <span className="text-[11px] text-[var(--fs-text-secondary)] tabular-nums">
                  {remoteItems.length}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("local")}
              data-testid="tab-local-library"
              aria-pressed={activeTab === "local"}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === "local"
                  ? "bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-[var(--fs-shadow-sm)] border border-[var(--fs-border)]"
                  : "text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)]"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Laptop className="w-4 h-4 shrink-0" />
                <span className="truncate">{deviceName}</span>
              </span>
              <span className="text-[11px] text-[var(--fs-text-secondary)] tabular-nums shrink-0">
                {localItems.length}
              </span>
            </button>
          </div>

          {/* Browse Filters */}
          <div className="space-y-1">
            <div className="px-2 text-[11px] font-medium text-[var(--fs-text-secondary)]">
              Browse
            </div>
            {FILTER_OPTIONS.map((opt) => {
              const count =
                opt.value === "all"
                  ? rawTabItems.length
                  : opt.value === "image"
                    ? photoCount
                    : videoCount;
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFilter(opt.value)}
                  data-testid={`filter-${opt.value}`}
                  aria-pressed={active}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--fs-elevated)] text-[var(--fs-text)]"
                      : "text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)]/60"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {opt.icon}
                    <span>{opt.label}</span>
                  </span>
                  <span className="text-[11px] tabular-nums opacity-75">{count}</span>
                </button>
              );
            })}
          </div>

          {/* Share Actions */}
          <div className="studio-sidebar-share space-y-2 pt-2 border-t border-[var(--fs-border)]/70">
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={handleChooseFiles}
              data-testid="btn-share-files"
              className="w-full"
            >
              <Plus className="w-4 h-4" />
              <span>Share files</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={handleChooseFolder}
              data-testid="btn-share-folder"
              className="w-full"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Share folder</span>
            </Button>
          </div>
        </div>

        {/* Sidebar Footer */}
        <div className="studio-sidebar-footer space-y-3 pt-4 border-t border-[var(--fs-border)]/70">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onOpenSettings}
              data-testid="btn-sidebar-settings"
              className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span>Settings</span>
            </button>
            <Tooltip label="Disconnect">
              <button
                type="button"
                onClick={onDisconnect}
                aria-label="Disconnect"
                data-testid="btn-sidebar-disconnect"
                className="w-9 h-9 rounded-[10px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-danger)] hover:bg-[var(--fs-elevated)] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </Tooltip>
          </div>
          <div className="px-2 text-[11px] text-[var(--fs-text-secondary)]">
            Built by Jagan Sakthivel
          </div>
        </div>
      </aside>

      {/* Main Gallery Area */}
      <section className="studio-library-main flex-1 min-w-0 flex flex-col">
        {/* Top Gallery Header */}
        <div className="studio-library-heading px-4 sm:px-6 lg:px-8 pt-5 pb-4 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl sm:text-[28px] font-semibold text-[var(--fs-text)]">
                Library
              </h1>
              <p className="text-[13px] text-[var(--fs-text-secondary)] mt-0.5">
                {isLocalTab ? `Shared from ${deviceName}` : "From connected device"}
                {rawTabItems.length > 0 ? ` · ${rawTabItems.length} items` : ""}
              </p>
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <SearchField
                value={searchQuery}
                onChange={setSearchQuery}
                className="flex-1 sm:w-[240px] md:w-[260px]"
              />
              {!isLocalTab && (
                <Tooltip label="Refresh">
                  <button
                    type="button"
                    onClick={onRefreshRemote}
                    disabled={!isControlOpen || isRefreshingRemote}
                    aria-label="Refresh library"
                    data-testid="btn-refresh-remote"
                    className="w-10 h-10 rounded-[11px] bg-[var(--fs-surface)] border border-[var(--fs-border)] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] transition-colors cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${isRefreshingRemote ? "animate-spin" : ""}`}
                    />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          {/* Mobile Filter Pills */}
          <div className="flex md:hidden items-center gap-2 overflow-x-auto pb-0.5">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFilter(opt.value)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                    active
                      ? "bg-[var(--fs-text)] text-[var(--fs-bg)] border-[var(--fs-text)]"
                      : "bg-[var(--fs-surface)] text-[var(--fs-text-secondary)] border-[var(--fs-border)]"
                  }`}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Indexing Progress / Error */}
          {isIndexing && (
            <div className="rounded-[12px] bg-[var(--fs-surface)] border border-[var(--fs-border)] px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <LoadingPulse />
                <span className="text-[13px] text-[var(--fs-text)]">
                  Adding photos and videos...
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={onCancelIndexing}>
                Cancel
              </Button>
            </div>
          )}

          {indexingError && (
            <div className="rounded-[12px] bg-[var(--fs-danger-bg)] border border-[var(--fs-danger-border)] px-4 py-2.5 text-xs text-[var(--fs-danger)]">
              {indexingError}
            </div>
          )}
        </div>

        {/* Scrollable Media Grid */}
        <div className="studio-library-content flex-1 px-4 sm:px-6 lg:px-8 pb-28 md:pb-8">
          {visibleItems.length > 0 ? (
            <MediaGrid
              items={visibleItems}
              isLocal={isLocalTab}
              isControlOpen={isControlOpen}
              selectedMediaId={selectedMediaId}
              onSelect={(item) => setSelectedMediaId(item.id)}
              onOpen={(item) => openTheater(item.id, activeTab)}
              onRemoveLocal={isLocalTab ? (id) => onUnshare([id]) : undefined}
            />
          ) : (
            <div
              className="studio-empty-state rounded-[20px] bg-[var(--fs-surface)] border border-[var(--fs-border)] p-8 sm:p-12 flex flex-col items-center justify-center text-center my-2"
              data-testid="library-empty-state"
            >
              <div className="studio-empty-icon w-12 h-12 rounded-2xl bg-[var(--fs-hero)] border border-[var(--fs-border)] flex items-center justify-center mb-4">
                <ImageIcon className="w-5 h-5 text-[var(--fs-accent)]" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[var(--fs-text)]">
                {searchQuery || filter !== "all"
                  ? "No matching items"
                  : isLocalTab
                    ? "Choose photos and videos"
                    : "Nothing shared yet"}
              </h2>
              <p className="text-[13px] text-[var(--fs-text-secondary)] max-w-[34ch] mt-1.5 leading-relaxed">
                {searchQuery || filter !== "all"
                  ? "Try clearing your search or switching filters."
                  : isLocalTab
                    ? "Select photos or videos from this device to share them directly."
                    : "Share files on your other device, or share from this device below."}
              </p>
              {!searchQuery && filter === "all" && (
                <div className="studio-empty-actions flex items-center justify-center gap-2.5 mt-5 flex-wrap">
                  <Button variant="primary" size="md" onClick={handleChooseFiles}>
                    <Plus className="w-4 h-4" />
                    <span>Choose photos and videos</span>
                  </Button>
                  <Button variant="secondary" size="md" onClick={handleChooseFolder}>
                    <FolderOpen className="w-4 h-4" />
                    <span>Share folder</span>
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Mobile Bottom Navigation & Share Dock */}
      <div className="studio-mobile-dock md:hidden fixed bottom-0 inset-x-0 z-30 px-3 pt-2 pb-[calc(0.65rem+env(safe-area-inset-bottom))] bg-[var(--fs-nav)]/95 backdrop-blur-md border-t border-[var(--fs-border)] flex items-center justify-between gap-2">
        <div className="flex-1 flex items-center p-1 rounded-[12px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] min-w-0">
          <button
            type="button"
            onClick={() => setActiveTab("remote")}
            className={`flex-1 flex items-center justify-center gap-1.5 h-8 px-2 rounded-[9px] text-xs font-medium transition-colors truncate cursor-pointer ${
              activeTab === "remote"
                ? "bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-sm"
                : "text-[var(--fs-text-secondary)]"
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Other device</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("local")}
            className={`flex-1 flex items-center justify-center gap-1.5 h-8 px-2 rounded-[9px] text-xs font-medium transition-colors truncate cursor-pointer ${
              activeTab === "local"
                ? "bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-sm"
                : "text-[var(--fs-text-secondary)]"
            }`}
          >
            <Laptop className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{deviceName}</span>
          </button>
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={handleChooseFiles}
          className="shrink-0 h-10 px-3.5"
        >
          <Plus className="w-4 h-4" />
          <span>Share</span>
        </Button>
      </div>
    </div>
  );
};
