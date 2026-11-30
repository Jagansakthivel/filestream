import type { MediaItem } from "@filestream/protocol/media";
import React from "react";
import { MediaCard } from "./MediaCard.js";

interface MediaGridProps {
  items: MediaItem[];
  isLocal: boolean;
  isControlOpen: boolean;
  selectedMediaId: string | null;
  onOpen: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onRemoveLocal?: (mediaId: string) => void;
}

export const MediaGrid: React.FC<MediaGridProps> = ({
  items,
  isLocal,
  isControlOpen,
  selectedMediaId,
  onOpen,
  onSelect,
  onRemoveLocal,
}) => {
  return (
    <div
      className="studio-media-grid grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4"
      data-testid="media-grid"
    >
      {items.map((item) => (
        <MediaCard
          key={item.id}
          item={item}
          isLocal={isLocal}
          isControlOpen={isControlOpen}
          isSelected={selectedMediaId === item.id}
          onOpen={onOpen}
          onSelect={onSelect}
          onRemoveLocal={onRemoveLocal}
        />
      ))}
    </div>
  );
};
