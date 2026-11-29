import { motion } from "motion/react";
import React from "react";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";

/**
 * Custom editorial laptop-to-phone vector illustration for the V6 Pairing hero.
 */
export const DeviceBridgeIllustration: React.FC<{ isConnected?: boolean }> = ({
  isConnected = false,
}) => {
  const reducedMotion = useReducedMotion();

  return (
    <div className="relative w-full max-w-[340px] py-4 select-none" aria-hidden="true">
      <svg
        viewBox="0 0 340 160"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-auto"
      >
        {/* Laptop Silhouette */}
        <g>
          <rect
            x="14"
            y="30"
            width="138"
            height="88"
            rx="10"
            fill="var(--fs-surface)"
            stroke="var(--fs-border)"
            strokeWidth="1.5"
          />
          <rect
            x="22"
            y="38"
            width="122"
            height="72"
            rx="5"
            fill="var(--fs-elevated)"
          />
          {/* Media preview cards inside laptop */}
          <rect x="29" y="45" width="46" height="32" rx="4" fill="var(--fs-surface)" />
          <rect x="81" y="45" width="27" height="32" rx="4" fill="var(--fs-surface)" />
          <rect x="114" y="45" width="23" height="32" rx="4" fill="var(--fs-surface)" />
          <rect x="29" y="83" width="34" height="20" rx="3" fill="var(--fs-surface)" />
          <rect x="69" y="83" width="68" height="20" rx="3" fill="var(--fs-surface)" />
          {/* Play accent on laptop */}
          <circle cx="52" cy="61" r="7" fill="var(--fs-accent)" fillOpacity="0.9" />
          <path d="M50 58L55.5 61L50 64V58Z" fill="var(--fs-accent-fg)" />
          {/* Laptop base */}
          <path
            d="M6 122C6 120.343 7.34315 119 9 119H157C158.657 119 160 120.343 160 122V124C160 126.209 158.209 128 156 128H10C7.79086 128 6 126.209 6 124V122Z"
            fill="var(--fs-surface)"
            stroke="var(--fs-border)"
            strokeWidth="1.5"
          />
        </g>

        {/* Connection Path */}
        <line
          x1="164"
          y1="82"
          x2="246"
          y2="82"
          stroke="var(--fs-border)"
          strokeWidth="1.5"
          strokeDasharray="4 5"
        />

        {/* Phone Silhouette */}
        <g>
          <rect
            x="252"
            y="24"
            width="72"
            height="112"
            rx="14"
            fill="var(--fs-surface)"
            stroke="var(--fs-border)"
            strokeWidth="1.5"
          />
          <rect
            x="258"
            y="34"
            width="60"
            height="92"
            rx="8"
            fill="var(--fs-elevated)"
          />
          {/* Speaker pill */}
          <rect
            x="279"
            y="28"
            width="18"
            height="3"
            rx="1.5"
            fill="var(--fs-border)"
          />
          {/* Media preview on phone */}
          <rect x="263" y="42" width="50" height="44" rx="5" fill="var(--fs-surface)" />
          <circle cx="288" cy="64" r="8" fill="var(--fs-accent)" />
          <path d="M286 60.5L292 64L286 67.5V60.5Z" fill="var(--fs-accent-fg)" />
          <rect x="263" y="92" width="23" height="26" rx="4" fill="var(--fs-surface)" />
          <rect x="290" y="92" width="23" height="26" rx="4" fill="var(--fs-surface)" />
        </g>
      </svg>

      {/* Purposeful traveling signal pulse */}
      {!reducedMotion && (
        <motion.div
          animate={
            isConnected
              ? { x: [0, 74], opacity: [0, 1, 1, 0] }
              : { x: [0, 74], opacity: [0, 0.85, 0] }
          }
          transition={{
            duration: 2.1,
            repeat: Infinity,
            ease: "easeInOut",
          }}
          className="absolute top-[51%] left-[48.5%] w-2.5 h-2.5 -translate-y-1/2 rounded-full bg-[var(--fs-accent)] shadow-[0_0_8px_rgba(255,99,42,0.45)]"
        />
      )}
    </div>
  );
};
