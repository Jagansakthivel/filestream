import type { MediaItem } from "@filestream/protocol/media";
import { motion } from "motion/react";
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
import { LoadingPulse } from "../components/ui/UiverseControls.js";

interface TheaterScreenProps {
  item: MediaItem;
  sourceLabel: string;
  castMode: "available" | "receiving" | "sending" | "unavailable";
  onStopCast: () => void;
  onClose: () => void;
  onCast: (item: MediaItem, currentTimeSec: number) => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export const TheaterScreen: React.FC<TheaterScreenProps> = ({
  item,
  sourceLabel,
  castMode,
  onStopCast,
  onClose,
  onCast,
}) => {
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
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
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<"back" | "forward" | null>(null);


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
          target.tagName === "SELECT" || target.isContentEditable)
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

      if (e.key === "f" || e.key === "F") { e.preventDefault(); void toggleFullscreen(); return; }
      if (isImage || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || target?.closest("button, [role=slider]")) return;

      if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        void togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        skipBy(-10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        skipBy(10);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        setVolume(state.volume + (e.key === "ArrowUp" ? 0.05 : -0.05));
      } else if (e.key === "Home" || e.key === "End") {
        if (state.duration > 0) { e.preventDefault(); commitSeek(e.key === "Home" ? 0 : state.duration); }
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isImage, onClose, skipBy, toggleFullscreen, toggleMute, togglePlay, setVolume, state.volume, commitSeek, state.duration]);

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

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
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
      className="fixed inset-0 z-50 bg-[#0C0D0C] text-[#F0F0E9] flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${item.filename}`}
      data-testid="theater-screen"
    >
      {/* Minimal Top Bar */}
      <motion.header
            initial={reducedMotion ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="shrink-0 z-20 px-4 sm:px-6 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-3 bg-[#171917] border-b border-[#363A34] flex items-center justify-between gap-3"
          >
            <div className="min-w-0 flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to library"
                data-testid="btn-exit-theater"
                className="inline-flex items-center justify-center w-11 h-11 rounded-[10px] bg-[#191B19]/90 border border-[#363A34] text-[#F0F0E9] hover:bg-[#292D28] transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h2 className="text-sm font-medium text-[#F0F0E9] truncate">
                  {item.filename}
                </h2>
                <div className="text-xs text-[#A7AAA1] truncate">
                  {castMode === "receiving" ? "Casting from connected device" : castMode === "sending" ? "Casting to connected device" : sourceLabel}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isImage && <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} className="w-11 h-11 flex items-center justify-center rounded-[10px] border border-[#363A34]">{isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}</button>}
              {castMode === "available" && (
                <button
                  type="button"
                  onClick={() => onCast(item, state.currentTime)}
                  data-testid="btn-theater-cast"
                  className="inline-flex items-center gap-1.5 h-11 px-3.5 rounded-[10px] bg-[#191B19]/90 border border-[#363A34] text-xs font-medium text-[#F0F0E9] hover:bg-[#292D28] transition-colors cursor-pointer"
                >
                  <Cast className="w-3.5 h-3.5 text-[#FF632A]" />
                  <span className="hidden sm:inline">Cast to other device</span>
                  <span className="sm:hidden">Cast</span>
                </button>
              )}
              {(castMode === "receiving" || castMode === "sending") && (
                <button type="button" onClick={onStopCast} aria-label="Stop casting" data-testid="btn-theater-stop-cast" className="inline-flex items-center gap-2 h-11 px-3 rounded-[10px] border border-[#FF632A]/50 text-xs font-medium text-[#F0F0E9] hover:bg-[#292D28] cursor-pointer">
                  <Cast className="w-4 h-4 text-[#FF632A]" />
                  <span>Stop<span className="hidden sm:inline"> casting</span></span>
                </button>
              )}
            </div>
      </motion.header>

      {/* Media-First Canvas */}
      <div
        className="flex-1 min-h-0 px-2 sm:px-4 py-2 flex items-center justify-center relative overflow-hidden"
        onClick={handleStageTap}
      >
        {isImage ? (
          state.imageUrl ? (
            <img
              src={state.imageUrl}
              alt={item.filename}
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-[6px]"
              data-testid="theater-image"
            />
          ) : state.error ? (
            <ErrorOverlay message={state.error} onRetry={retry} />
          ) : (
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-[12px] bg-[#191B19]/90 border border-[#363A34]">
              <LoadingPulse />
              <span className="text-xs text-[#F0F0E9]">Loading photo...</span>
            </div>
          )
        ) : (
          <>
            <video
              ref={bindVideoRef}
              playsInline
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-[6px]"
              data-testid="theater-video"
            />

            {(state.status === "loading" || state.status === "buffering") && !state.error && (
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                data-testid="theater-buffering"
              >
                <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-[12px] bg-[#191B19]/90 border border-[#363A34] text-xs text-[#F0F0E9] shadow-lg">
                  <LoadingPulse />
                  <span>
                    {state.status === "loading" ? "Loading video..." : "Buffering..."}
                  </span>
                </div>
              </div>
            )}

            {state.autoplayBlocked && !state.error && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void togglePlay();
                  }}
                  className="inline-flex items-center gap-2.5 h-12 px-5 rounded-full bg-[#FF632A] text-[#111211] font-medium text-sm shadow-lg hover:bg-[#FF7645] cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Tap to play</span>
                </button>
              </div>
            )}

            {state.error && <ErrorOverlay message={state.error} onRetry={retry} />}

            {skipFeedback && (
              <div
                className={`pointer-events-none absolute top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-[10px] bg-[#191B19]/90 border border-[#363A34] font-mono-tech text-xs text-[#F0F0E9] ${
                  skipFeedback === "back" ? "left-6 sm:left-10" : "right-6 sm:right-10"
                }`}
              >
                {skipFeedback === "back" ? "-10s" : "+10s"}
              </div>
            )}
          </>
        )}
      </div>

      {/* Dedicated Floating Transport Deck */}
      {!isImage && (
        <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 12 }}
              transition={{ duration: 0.16 }}
              className="shrink-0 z-20 flex justify-center px-2 sm:px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] bg-[#171917] border-t border-[#363A34]"
            >
              <div
                className="w-full max-w-[900px] px-2 sm:px-4 py-1"
                data-testid="theater-hud"
              >
                {/* 3-Layer Precision Timeline */}
                <div className="flex items-center gap-3 mb-2.5">
                  <span className="text-[11px] font-mono-tech text-[#F0F0E9] w-11 text-right shrink-0">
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
                    onPointerCancel={() => { setIsScrubbing(false); commitSeek(state.currentTime); }}
                    onLostPointerCapture={() => { if (isScrubbing) { setIsScrubbing(false); commitSeek(state.currentTime); } }}
                    onKeyDown={(e) => {
                      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) e.stopPropagation();
                      if (e.key === "Home" || e.key === "End") {
                        e.preventDefault(); commitSeek(e.key === "Home" ? 0 : state.duration);
                      } else if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        skipBy(-10);
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        skipBy(10);
                      }
                    }}
                    className="relative flex-1 h-11 flex items-center cursor-pointer touch-none group"
                  >
                    <div className="w-full h-1.5 rounded-full bg-[#292D28] overflow-hidden relative">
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
                              className="absolute inset-y-0 bg-[#52574F]"
                              data-testid="buffered-segment"
                            />
                          );
                        })}

                      <div
                        style={{ width: `${progressPct}%` }}
                        className="absolute inset-y-0 left-0 bg-[#FF632A]"
                        data-testid="playback-progress-bar"
                      />
                    </div>

                    <div
                      style={{ left: `${progressPct}%` }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#F0F0E9] border-2 border-[#111211] shadow-sm transition-transform group-hover:scale-110"
                    />
                  </div>

                  <span className="text-[11px] font-mono-tech text-[#A7AAA1] w-11 shrink-0">
                    {formatDuration(state.duration)}
                  </span>
                </div>

                {/* Transport Row */}
                <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                  <div className="order-3 sm:order-1 col-span-2 sm:col-span-1 flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={toggleMute}
                      aria-label={state.muted ? "Unmute" : "Mute"}
                      data-testid="btn-mute"
                      className="w-11 h-11 rounded-[9px] flex items-center justify-center text-[#A7AAA1] hover:text-[#F0F0E9] hover:bg-[#292D28] cursor-pointer"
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
                      className="w-full max-w-[120px] min-w-0 accent-[#FF632A] cursor-pointer h-11"
                    />
                  </div>

                  {/* Playback controls remain available on touch and desktop. */}
                  <div className="order-1 sm:order-2 flex items-center gap-0.5 sm:gap-1.5">
                    <button
                      type="button"
                      onClick={() => skipBy(-10)}
                      aria-label="Skip backward 10 seconds"
                      data-testid="btn-skip-back"
                      className="w-11 h-11 rounded-[10px] flex items-center justify-center text-[#A7AAA1] hover:text-[#F0F0E9] hover:bg-[#292D28] active:translate-y-[1px] transition-all cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      aria-label={state.status === "playing" ? "Pause" : "Play"}
                      data-testid="btn-play-pause"
                      className="w-11 h-11 rounded-[11px] flex items-center justify-center bg-[#FF632A] text-[#111211] hover:bg-[#FF7645] active:translate-y-[1px] transition-all shadow-sm cursor-pointer"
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
                      className="w-11 h-11 rounded-[10px] flex items-center justify-center text-[#A7AAA1] hover:text-[#F0F0E9] hover:bg-[#292D28] active:translate-y-[1px] transition-all cursor-pointer"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Right Controls */}
                  <div className="order-2 sm:order-3 flex items-center justify-end gap-1">
                    <select
                      value={state.playbackRate}
                      onChange={(e) => setPlaybackRate(Number(e.target.value))}
                      aria-label="Playback speed"
                      data-testid="select-playback-speed"
                      className="h-11 px-1.5 sm:px-2 rounded-[8px] bg-[#292D28] border border-[#363A34] text-xs text-[#F0F0E9] tabular-nums cursor-pointer"
                    >
                      {SPEED_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}x
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                      data-testid="btn-fullscreen"
                      className="w-11 h-11 rounded-[9px] flex items-center justify-center text-[#A7AAA1] hover:text-[#F0F0E9] hover:bg-[#292D28] cursor-pointer"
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
    </motion.div>
  );
};

const ErrorOverlay: React.FC<{ message: string; onRetry: () => void }> = ({
  message,
  onRetry,
}) => (
  <div
    className="absolute inset-0 flex items-center justify-center p-4 bg-black/75"
    data-testid="theater-error"
  >
    <div className="max-w-sm w-full p-5 rounded-[16px] bg-[#191B19] border border-[#363A34] text-center space-y-3 shadow-xl">
      <AlertCircle className="w-6 h-6 text-[#F87171] mx-auto" />
      <div className="text-sm font-medium text-[#F0F0E9]">
        Can&apos;t play this video
      </div>
      <p className="text-xs text-[#A7AAA1] leading-relaxed">{message}</p>
      <Button type="button" variant="primary" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  </div>
);
