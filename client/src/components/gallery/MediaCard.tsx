import type { MediaItem } from "@filestream/protocol/media";
import { motion } from "motion/react";
import { AlertTriangle, Film, Image as ImageIcon, Trash2 } from "lucide-react";
import React from "react";
import { isImageMime, isVideoMime } from "../../core/media/MediaMetadata.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useThumbnail } from "../../hooks/useThumbnail.js";
import { formatBytes, formatDuration, getMediaTypeLabel } from "../../utils/format.js";

interface MediaCardProps {
  item: MediaItem;
  source: "local" | "remote";
  isControlOpen: boolean;
  isSelected: boolean;
  onOpen: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onRemove?: (mediaId: string) => void;
}

export const MediaCard: React.FC<MediaCardProps> = React.memo(
  ({ item, source, isControlOpen, isSelected, onOpen, onSelect, onRemove }) => {
    const reducedMotion = useReducedMotion();
    const { containerRef, url, status } = useThumbnail(item.id, source, isControlOpen);

    const isVideo = isVideoMime(item.mimeType);
    const isImage = isImageMime(item.mimeType);
    const isSupported = isVideo || isImage;
    const badgeText =
      isVideo && item.durationMs != null
        ? formatDuration(item.durationMs / 1000)
        : getMediaTypeLabel(item.mimeType);

    return (
      <motion.article
        ref={containerRef}
        layout={!reducedMotion}
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.16 }}
        className="group flex flex-col min-w-0"
        data-testid={`media-card-${item.id}`}
      >
        <div
          className={`relative aspect-[4/3] w-full rounded-[10px] overflow-hidden bg-[#171717] border transition-colors ${
            isSelected
              ? "border-[#FF5A1F] ring-1 ring-[#FF5A1F]"
              : "border-[#262626] group-hover:border-[#363636]"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onSelect(item);
              onOpen(item);
            }}
            aria-label={`Open ${item.filename}`}
            className="w-full h-full block text-left focus-visible:outline-none"
          >
            {url ? (
              <img
                src={url}
                alt={item.filename}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-[#5A5A5A] bg-[#141414]">
                {status === "loading" ? (
                  <div className="w-full h-full animate-pulse bg-[#1C1C1C]" />
                ) : !isSupported ? (
                  <>
                    <AlertTriangle className="w-5 h-5 text-[#F59E0B]" />
                    <span className="text-[10px] font-mono-tech text-[#888888]">
                      Unsupported
                    </span>
                  </>
                ) : isVideo ? (
                  <Film className="w-6 h-6" />
                ) : (
                  <ImageIcon className="w-6 h-6" />
                )}
              </div>
            )}
          </button>

          {/* Top-right file type or duration badge */}
          <span
            className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded-[5px] bg-[#0E0E0E]/85 border border-[#262626] text-[10px] font-mono-tech font-medium text-[#EDEDED] tabular-nums backdrop-blur-xs"
            data-testid="media-card-badge"
          >
            {badgeText}
          </span>

          {/* Local remove button */}
          {source === "local" && onRemove && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(item.id);
              }}
              aria-label={`Remove ${item.filename} from shared library`}
              data-testid={`btn-remove-${item.id}`}
              className="absolute top-2 left-2 w-7 h-7 rounded-[6px] bg-[#0E0E0E]/85 border border-[#262626] text-[#B3B3B3] hover:text-[#F87171] hover:border-[#7F1D1D] flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Single-line truncated title + minimal metadata */}
        <div className="mt-2 min-w-0">
          <div
            className="text-[13px] font-medium text-[#EDEDED] truncate"
            title={item.filename}
          >
            {item.filename}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] font-mono-tech text-[#888888] tabular-nums">
            <span>{getMediaTypeLabel(item.mimeType)}</span>
            <span>{formatBytes(item.size)}</span>
          </div>
        </div>
      </motion.article>
    );
  }
);

MediaCard.displayName = "MediaCard";
