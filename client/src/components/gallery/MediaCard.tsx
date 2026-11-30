import type { MediaItem } from "@filestream/protocol/media";
import { Film, Image as ImageIcon, Info, Play, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import React, { useState } from "react";
import { isImageMime, isVideoMime } from "../../core/media/MediaMetadata.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useThumbnail } from "../../hooks/useThumbnail.js";
import { formatBytes, formatDuration, getMediaTypeLabel } from "../../utils/format.js";

interface MediaCardProps {
  item: MediaItem;
  isLocal: boolean;
  isControlOpen: boolean;
  isSelected: boolean;
  onOpen: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onRemoveLocal?: (mediaId: string) => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  item,
  isLocal,
  isControlOpen,
  isSelected,
  onOpen,
  onSelect,
  onRemoveLocal,
}) => {
  const reducedMotion = useReducedMotion();
  const [showInfo, setShowInfo] = useState(false);

  const { containerRef, url: thumbUrl } = useThumbnail(
    item.id,
    isLocal ? "local" : "remote",
    isControlOpen
  );
  const isVideo = isVideoMime(item.mimeType);
  const isImage = isImageMime(item.mimeType);
  const durationLabel =
    isVideo && item.durationMs && item.durationMs > 0
      ? formatDuration(item.durationMs / 1000)
      : null;

  return (
    <motion.div
      ref={containerRef}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      whileTap={reducedMotion ? undefined : { scale: 0.985 }}
      data-testid={`media-card-${item.id}`}
      className={`studio-media-card group relative rounded-[14px] bg-[var(--fs-surface)] border transition-colors duration-150 overflow-hidden ${
        isSelected
          ? "border-[var(--fs-accent)] ring-1 ring-[var(--fs-accent)]/40"
          : "border-[var(--fs-border)] hover:border-[var(--fs-text-secondary)]/50"
      }`}
    >
      {/* Thumbnail Area */}
      <button
        type="button"
        onClick={() => {
          onSelect(item);
          onOpen(item);
        }}
        className="w-full text-left block focus:outline-none cursor-pointer"
        aria-label={`Open ${item.filename}`}
      >
        <div className="studio-media-thumb relative aspect-[4/3] w-full bg-[var(--fs-elevated)] overflow-hidden">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={item.filename}
              loading="lazy"
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[var(--fs-text-secondary)]">
              {isVideo ? (
                <Film className="w-7 h-7 opacity-60" />
              ) : isImage ? (
                <ImageIcon className="w-7 h-7 opacity-60" />
              ) : null}
            </div>
          )}

          {/* Subtle play indicator on video hover */}
          {isVideo && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150 bg-black/20">
              <div className="w-10 h-10 rounded-full bg-black/65 backdrop-blur-sm text-white flex items-center justify-center shadow-md">
                <Play className="w-4 h-4 fill-current ml-0.5" />
              </div>
            </div>
          )}

          {/* Top-right video duration badge */}
          {durationLabel && (
            <span className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded-[6px] bg-black/70 backdrop-blur-sm text-white font-mono-tech text-[11px] font-medium">
              {durationLabel}
            </span>
          )}
        </div>

        {/* Single-line Filename */}
        <div className="px-3 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[var(--fs-text)] truncate">
            {item.filename}
          </span>
        </div>
      </button>

      {/* Contextual Info & Remove Actions (only visible on hover/focus or when info open) */}
      <div
        className={`studio-media-actions absolute top-2 left-2 flex items-center gap-1 transition-opacity duration-150 ${
          showInfo
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShowInfo((v) => !v);
          }}
          aria-label={`Details for ${item.filename}`}
          className="w-7 h-7 rounded-[8px] bg-black/65 backdrop-blur-sm text-white/90 hover:text-white flex items-center justify-center cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" />
        </button>

        {isLocal && onRemoveLocal && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveLocal(item.id);
            }}
            aria-label={`Remove ${item.filename}`}
            className="w-7 h-7 rounded-[8px] bg-black/65 backdrop-blur-sm text-white/90 hover:text-[#F87171] flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Contextual Details Popover */}
      {showInfo && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="px-3 pb-2.5 pt-0.5 border-t border-[var(--fs-border)]/70 text-[11px] text-[var(--fs-text-secondary)] flex items-center justify-between gap-2 bg-[var(--fs-surface)]"
        >
          <span>{getMediaTypeLabel(item.mimeType)}</span>
          <span className="tabular-nums">{formatBytes(item.size)}</span>
          {item.resolution?.width && item.resolution?.height ? (
            <span className="tabular-nums">
              {item.resolution.width}×{item.resolution.height}
            </span>
          ) : null}
        </div>
      )}
    </motion.div>
  );
};
