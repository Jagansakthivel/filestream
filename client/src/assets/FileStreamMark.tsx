import React from "react";

interface FileStreamMarkProps {
  size?: number;
  className?: string;
}

/**
 * Custom interlocking-frame FileStream monogram.
 * Two overlapping rounded frames representing direct peer-to-peer device pairing.
 */
export const FileStreamMark: React.FC<FileStreamMarkProps> = ({
  size = 24,
  className = "",
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.5"
        y="7.5"
        width="13"
        height="13"
        rx="2.5"
        stroke="var(--fs-text)"
        strokeWidth="2"
      />
      <rect
        x="11.5"
        y="7.5"
        width="13"
        height="13"
        rx="2.5"
        stroke="var(--fs-accent)"
        strokeWidth="2"
      />
    </svg>
  );
};
