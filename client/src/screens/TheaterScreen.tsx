import type { MediaItem } from "@filestream/protocol/media";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Cast,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { isImageMime } from "../core/media/MediaMetadata.js";
import { usePlayback } from "../hooks/usePlayback.js";
import { useReducedMotion } from "../hooks/useReducedMotion.js";
import { formatDuration } from "../utils/format.js";
import { Button } from "../components/ui/Primitives.js";

interface TheaterScreenProps {
  item: MediaItem;
  sourceLabel: string;
  isConnected: boolean;
  onClose: () => void;
  onCast: (item: MediaItem, currentTimeSec: number) => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2];

export const TheaterScreen: React.FC<TheaterScreenProps> = ({
  item,
  sourceLabel,
  isConnected,
  onClose,
  onCast,
}) => {
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: "left" | "right" } | null>(null);

  const {
    bindVideoRef,
    state,
    togglePlay,
    previewScrub,
    commitSeek,
    skipBy,
    setVolume,
    toggleMute,
    setPlaybackRate,
    retry,
  } = usePlayback(item);

  const isImage = isImageMime(item.mimeType);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isInteractingWithDock, setIsInteractingWithDock] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<"back" | "forward" | null>(null);

  const mustStayVisible =
    isImage ||
    state.status !== "playing" ||
    isScrubbing ||
    isInteractingWithDock ||
    Boolean(state.error);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (!mustStayVisible) {
      hideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 2000);
    }
  }, [mustStayVisible]);

  useEffect(() => {
    if (mustStayVisible) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
    } else {
      revealControls();
    }
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [mustStayVisible, revealControls]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el || !document.fullscreenEnabled) {
      setIsFullscreen((prev) => !prev);
      return;
    }
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          onClose();
        }
        return;
      }

      if (isImage) return;

      if (e.code === "Space") {
        e.preventDefault();
        revealControls();
        void togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        revealControls();
        skipBy(-10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        revealControls();
        skipBy(10);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        revealControls();
        toggleMute();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isImage, onClose, revealControls, skipBy, toggleFullscreen, toggleMute, togglePlay]);

  // Scrubbing pointer handlers on 3-layer timeline
  const computeTimeFromPointer = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || state.duration <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * state.duration;
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (state.duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    previewScrub(computeTimeFromPointer(e.clientX));
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    previewScrub(computeTimeFromPointer(e.clientX));
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    commitSeek(computeTimeFromPointer(e.clientX));
  };

  // Double-tap skip zones for touch / mobile
  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    revealControls();
    if (isImage) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const side: "left" | "right" | null =
      relX < 0.35 ? "left" : relX > 0.65 ? "right" : null;

    if (!side) return;
    const now = Date.now();
    if (
      lastTapRef.current &&
      lastTapRef.current.side === side &&
      now - lastTapRef.current.time < 300
    ) {
      lastTapRef.current = null;
      skipBy(side === "left" ? -10 : 10);
      setSkipFeedback(side === "left" ? "back" : "forward");
      setTimeout(() => setSkipFeedback(null), 500);
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const progressPct =
    state.duration > 0 ? Math.min(100, (state.currentTime / state.duration) * 100) : 0;

  return (
    <motion.div
      ref={containerRef}
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={reducedMotion ? undefined : { opacity: 0 }}
      transition={{ duration: 0.18 }}
      onMouseMove={revealControls}
      onFocusCapture={() => {
        setIsInteractingWithDock(true);
        setControlsVisible(true);
      }}
      onBlurCapture={() => setIsInteractingWithDock(false)}
      className="fixed inset-0 z-50 bg-[#0E0E0E] flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Theater viewer: ${item.filename}`}
      data-testid="theater-screen"
    >
      {/* Top Bar */}
      <AnimatePresence>
        {controlsVisible && (
          <motion.header
            initial={reducedMotion ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="absolute top-0 inset-x-0 z-20 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between gap-3"
          >
            <div className="min-w-0 flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="Exit theater"
                data-testid="btn-exit-theater"
                className="inline-flex items-center justify-center w-9 h-9 rounded-[8px] bg-[#171717]/90 border border-[#262626] text-[#EDEDED] hover:border-[#363636] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h2 className="text-sm font-medium text-[#EDEDED] truncate">
                  {item.filename}
                </h2>
                <div className="text-[11px] font-mono-tech text-[#888888]">
                  {sourceLabel}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isConnected && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onCast(item, state.currentTime)}
                  data-testid="btn-theater-cast"
                >
                  <Cast className="w-3.5 h-3.5 text-[#FF5A1F]" />
                  <span>Push to device</span>
                </Button>
              )}
            </div>
          </motion.header>
        )}
      </AnimatePresence>

      {/* Edge-to-edge Media Canvas (~10px horizontal inset) */}
      <div
        className="flex-1 min-h-0 px-[10px] py-2 flex items-center justify-center relative overflow-hidden"
        onClick={handleStageTap}
      >
        {isImage ? (
          state.imageUrl ? (
            <img
              src={state.imageUrl}
              alt={item.filename}
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-[4px]"
              data-testid="theater-image"
            />
          ) : state.error ? (
            <ErrorOverlay message={state.error} onRetry={retry} />
          ) : (
            <div className="text-xs font-mono-tech text-[#888888]">Loading photo…</div>
          )
        ) : (
          <>
            <video
              ref={bindVideoRef}
              playsInline
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-[4px]"
              data-testid="theater-video"
            />

            {(state.status === "loading" || state.status === "buffering") && !state.error && (
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                data-testid="theater-buffering"
              >
                <div className="px-3 py-1.5 rounded-[8px] bg-[#171717]/90 border border-[#262626] text-xs font-mono-tech text-[#EDEDED]">
                  {state.status === "loading" ? "Loading stream…" : "Buffering…"}
                </div>
              </div>
            )}

            {state.error && <ErrorOverlay message={state.error} onRetry={retry} />}

            {skipFeedback && (
              <div
                className={`pointer-events-none absolute top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-[8px] bg-[#171717]/90 border border-[#262626] text-xs font-mono-tech text-[#EDEDED] ${
                  skipFeedback === "back" ? "left-8" : "right-8"
                }`}
              >
                {skipFeedback === "back" ? "-10s" : "+10s"}
              </div>
            )}
          </>
        )}
      </div>

      {/* Floating Playback HUD (max 640px width, 16px horizontal padding, 12px backdrop blur) */}
      {!isImage && (
        <AnimatePresence>
          {controlsVisible && (
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 12 }}
              transition={{ duration: 0.16 }}
              onMouseEnter={() => setIsInteractingWithDock(true)}
              onMouseLeave={() => setIsInteractingWithDock(false)}
              className="absolute bottom-[calc(1rem+env(safe-area-inset-bottom))] inset-x-0 z-20 flex justify-center px-3 pointer-events-none"
            >
              <div
                className="pointer-events-auto w-full max-w-[640px] px-4 py-3 rounded-[14px] bg-[#171717]/85 backdrop-blur-[12px] border border-[#262626] shadow-[0_8px_32px_rgba(0,0,0,0.65)]"
                data-testid="theater-hud"
              >
                {/* 3-Layer Timeline: Unloaded -> Discontinuous Buffered Ranges -> Safety Orange Progress */}
                <div className="flex items-center gap-3 mb-2.5">
                  <span className="text-[11px] font-mono-tech text-[#EDEDED] tabular-nums w-11 text-right shrink-0">
                    {formatDuration(state.currentTime)}
                  </span>

                  <div
                    ref={trackRef}
                    role="slider"
                    tabIndex={0}
                    aria-label="Seek timeline"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(state.duration)}
                    aria-valuenow={Math.round(state.currentTime)}
                    data-testid="theater-timeline"
                    onPointerDown={handleTrackPointerDown}
                    onPointerMove={handleTrackPointerMove}
                    onPointerUp={handleTrackPointerUp}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        skipBy(-10);
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        skipBy(10);
                      }
                    }}
                    className="relative flex-1 h-5 flex items-center cursor-pointer touch-none group"
                  >
                    {/* Layer 1: Unloaded timeline */}
                    <div className="w-full h-1.5 rounded-full bg-[#262626] overflow-hidden relative">
                      {/* Layer 2: Actual discontinuous HTMLMediaElement.buffered ranges */}
                      {state.duration > 0 &&
                        state.bufferedRanges.map((r, idx) => {
                          const leftPct = Math.max(0, (r.start / state.duration) * 100);
                          const widthPct = Math.max(
                            0,
                            Math.min(100 - leftPct, ((r.end - r.start) / state.duration) * 100)
                          );
                          return (
                            <div
                              key={idx}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              className="absolute inset-y-0 bg-[#525252]"
                              data-testid="buffered-segment"
                            />
                          );
                        })}

                      {/* Layer 3: Safety Orange playback progress */}
                      <div
                        style={{ width: `${progressPct}%` }}
                        className="absolute inset-y-0 left-0 bg-[#FF5A1F]"
                        data-testid="playback-progress-bar"
                      />
                    </div>

                    {/* Scrubber Thumb */}
                    <div
                      style={{ left: `${progressPct}%` }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#EDEDED] border border-[#0E0E0E] shadow-sm transition-transform group-hover:scale-110"
                    />
                  </div>

                  <span className="text-[11px] font-mono-tech text-[#888888] tabular-nums w-11 shrink-0">
                    {formatDuration(state.duration)}
                  </span>
                </div>

                {/* Controls Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => skipBy(-10)}
                      aria-label="Skip backward 10 seconds"
                      data-testid="btn-skip-back"
                      className="min-w-[40px] min-h-[40px] rounded-[8px] flex items-center justify-center text-[#B3B3B3] hover:text-[#EDEDED] hover:bg-[#242424]"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      aria-label={state.status === "playing" ? "Pause" : "Play"}
                      data-testid="btn-play-pause"
                      className="min-w-[40px] min-h-[40px] rounded-[8px] flex items-center justify-center bg-[#FF5A1F] text-[#0E0E0E] hover:bg-[#FF6F3B]"
                    >
                      {state.status === "playing" ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => skipBy(10)}
                      aria-label="Skip forward 10 seconds"
                      data-testid="btn-skip-forward"
                      className="min-w-[40px] min-h-[40px] rounded-[8px] flex items-center justify-center text-[#B3B3B3] hover:text-[#EDEDED] hover:bg-[#242424]"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {/* Volume */}
                    <button
                      type="button"
                      onClick={toggleMute}
                      aria-label={state.muted ? "Unmute" : "Mute"}
                      data-testid="btn-mute"
                      className="min-w-[36px] min-h-[36px] rounded-[8px] flex items-center justify-center text-[#B3B3B3] hover:text-[#EDEDED] hover:bg-[#242424]"
                    >
                      {state.muted || state.volume === 0 ? (
                        <VolumeX className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={state.muted ? 0 : state.volume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      aria-label="Volume"
                      className="hidden sm:block w-16 accent-[#FF5A1F] cursor-pointer"
                    />

                    {/* Playback Speed */}
                    <select
                      value={state.playbackRate}
                      onChange={(e) => setPlaybackRate(Number(e.target.value))}
                      aria-label="Playback speed"
                      data-testid="select-playback-speed"
                      className="h-8 px-1.5 rounded-[6px] bg-[#242424] border border-[#363636] text-[11px] font-mono-tech text-[#EDEDED] tabular-nums"
                    >
                      {SPEED_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}x
                        </option>
                      ))}
                    </select>

                    {/* Fullscreen */}
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                      data-testid="btn-fullscreen"
                      className="min-w-[36px] min-h-[36px] rounded-[8px] flex items-center justify-center text-[#B3B3B3] hover:text-[#EDEDED] hover:bg-[#242424]"
                    >
                      {isFullscreen ? (
                        <Minimize className="w-4 h-4" />
                      ) : (
                        <Maximize className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </motion.div>
  );
};

const ErrorOverlay: React.FC<{ message: string; onRetry: () => void }> = ({
  message,
  onRetry,
}) => (
  <div className="absolute inset-0 flex items-center justify-center p-4 bg-black/70">
    <div className="max-w-sm w-full p-4 rounded-[12px] bg-[#171717] border border-[#7F1D1D] text-center space-y-3">
      <AlertCircle className="w-6 h-6 text-[#F87171] mx-auto" />
      <div className="text-sm font-medium text-[#EDEDED]">Playback error</div>
      <p className="text-xs text-[#B3B3B3]">{message}</p>
      <Button type="button" variant="primary" size="sm" onClick={onRetry}>
        Retry playback
      </Button>
    </div>
  </div>
);
