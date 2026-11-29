import type { MediaItem } from "@filestream/protocol/media";
import { useVirtualizer } from "@tanstack/react-virtual";
import React, { useEffect, useRef, useState } from "react";
import { MediaCard } from "./MediaCard.js";

interface MediaGridProps {
  items: MediaItem[];
  source: "local" | "remote";
  isControlOpen: boolean;
  selectedMediaId: string | null;
  onOpen: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onRemove?: (mediaId: string) => void;
}

function getColumnCount(width: number): number {
  if (width >= 1200) return 5;
  if (width >= 960) return 4;
  if (width >= 680) return 3;
  return 2;
}

export const MediaGrid: React.FC<MediaGridProps> = ({
  items,
  source,
  isControlOpen,
  selectedMediaId,
  onOpen,
  onSelect,
  onRemove,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState<number>(() =>
    typeof window !== "undefined" ? getColumnCount(window.innerWidth) : 5
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateCols = (w: number) => setCols(getColumnCount(w));
    updateCols(el.clientWidth || window.innerWidth);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateCols(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rowCount = Math.ceil(items.length / cols);
  // Estimate row height from column width (4:3 aspect + ~44px caption + 16px gap)
  const containerWidth = scrollRef.current?.clientWidth ?? 1200;
  const colWidth = Math.max(120, (containerWidth - (cols - 1) * 16) / cols);
  const estimatedRowHeight = Math.round(colWidth * 0.75 + 62);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  // For small libraries (<= 40 items), render a clean CSS grid directly without virtual height guesswork
  if (items.length <= 40) {
    return (
      <div
        ref={scrollRef}
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-4 gap-y-4"
        data-testid="media-grid"
      >
        {items.map((item) => (
          <MediaCard
            key={item.id}
            item={item}
            source={source}
            isControlOpen={isControlOpen}
            isSelected={selectedMediaId === item.id}
            onOpen={onOpen}
            onSelect={onSelect}
            onRemove={onRemove}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="h-[calc(100dvh-220px)] min-h-[360px] overflow-y-auto pr-1"
      data-testid="media-grid-virtual"
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((vRow) => {
          const startIdx = vRow.index * cols;
          const rowItems = items.slice(startIdx, startIdx + cols);
          return (
            <div
              key={vRow.key}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vRow.start}px)`,
              }}
              className="pb-4"
            >
              <div
                className="grid gap-x-4"
                style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
              >
                {rowItems.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    source={source}
                    isControlOpen={isControlOpen}
                    isSelected={selectedMediaId === item.id}
                    onOpen={onOpen}
                    onSelect={onSelect}
                    onRemove={onRemove}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
