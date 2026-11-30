import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Cast,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { useCasting } from "../../hooks/useCasting.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { formatDuration } from "../../utils/format.js";
import { Button } from "../ui/Primitives.js";

export const CastOverlay: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const {
    snapshot,
    incoming,
    remoteState,
    castError,
    clearCastError,
    acceptIncoming,
    declineIncoming,
    remotePlay,
    remotePause,
    remoteSeek,
    remoteSetVolume,
    remoteSetRate,
    stopCasting,
    cancelCast,
    completeAutoplayGesture,
  } = useCasting();

  const isControllerActive =
    snapshot.role === "controller" &&
    !["idle", "ended", "declined", "error"].includes(snapshot.state);

  const isReceiverAutoplayBlocked =
    snapshot.role === "receiver" && snapshot.autoplayBlocked &&
    !["idle", "ended", "declined", "error"].includes(snapshot.state);

  const isPreparing =
    snapshot.state === "requesting" ||
    snapshot.state === "awaiting-approval" ||
    snapshot.state === "preparing" ||
    snapshot.state === "committing";

  const pos = remoteState?.positionSec ?? snapshot.actualPositionSec ?? 0;
  const dur =
    remoteState?.durationSec ??
    (snapshot.media?.durationMs ? snapshot.media.durationMs / 1000 : 0);
  const isPlaying = remoteState ? remoteState.state === "playing" : snapshot.state === "active";
  const isMuted = remoteState?.muted ?? false;
  const volume = remoteState?.volume ?? 1;
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const isVideo = snapshot.media?.mimeType.startsWith("video/") ?? false;
  const canControl = ["active", "paused", "buffering", "ready"].includes(snapshot.state);
  useEffect(() => setSeekDraft(null), [snapshot.castSessionId]);
  const commitRemoteSeek = (value: number) => {
    setSeekDraft(null);
    if (canControl && dur > 0) void remoteSeek(Math.max(0, Math.min(dur, value)));
  };

  return (
    <>
      {/* Incoming Cast Request Banner */}
      <AnimatePresence>
        {incoming && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -12 }}
            className="fixed top-16 right-4 left-4 sm:left-auto sm:w-[380px] z-[70] p-4 rounded-[16px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-popover)]"
            role="alertdialog"
            aria-label="Incoming cast request"
            data-testid="incoming-cast-banner"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-[var(--fs-hero)] text-[var(--fs-accent)] flex items-center justify-center shrink-0">
                <Cast className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-[var(--fs-text-secondary)]">
                  Play on this device?
                </div>
                <div className="mt-0.5 text-sm font-medium text-[var(--fs-text)] truncate">
                  {incoming.filename}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void acceptIncoming(incoming.castSessionId).catch(() => {})}
                    data-testid="btn-accept-cast"
                  >
                    Accept
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => declineIncoming(incoming.castSessionId)}
                    data-testid="btn-decline-cast"
                  >
                    Decline
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Receiver Autoplay Gesture Prompt */}
      <AnimatePresence>
        {isReceiverAutoplayBlocked && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, scale: 0.96 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[70] px-4 py-3 rounded-[12px] bg-[#171717] border border-[#FF5A1F] shadow-[0_12px_36px_rgba(0,0,0,0.75)] flex items-center gap-3"
            data-testid="cast-autoplay-prompt"
          >
            <span className="text-xs text-[#EDEDED]">
              Browser paused autoplay on this device.
            </span>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void completeAutoplayGesture().catch(() => {})}
              data-testid="btn-complete-autoplay"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Start playback</span>
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Controller Remote Playback Dock */}
      <AnimatePresence>
        {isControllerActive && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 16 }}
            className="fixed bottom-16 md:bottom-4 right-4 left-4 sm:left-auto sm:w-[390px] z-[60] p-3.5 rounded-[16px] bg-[var(--fs-surface)]/95 backdrop-blur-md border border-[var(--fs-border)] shadow-[var(--fs-shadow-popover)]"
            data-testid="cast-controller-hud"
          >
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[var(--fs-accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--fs-text)] truncate">
                    {snapshot.media?.filename ?? "Casting"}
                  </div>
                  <div className="text-[11px] text-[var(--fs-text-secondary)]">
                    {isPreparing
                      ? snapshot.state === "awaiting-approval"
                        ? "Waiting for other device..."
                        : "Getting ready..."
                      : snapshot.autoplayBlocked
                      ? "Tap play on the other device"
                      : snapshot.state === "buffering"
                      ? "Buffering..."
                      : snapshot.state === "recovering" ? "Reconnecting…" : snapshot.state === "ending" ? "Stopping…" : !isVideo ? "Photo on connected device" : isPlaying ? "Playing on connected device" : "Paused on connected device"}
                  </div>
                </div>
              </div>

              {isPreparing ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => cancelCast()}
                  data-testid="btn-cancel-cast"
                >
                  Cancel
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => stopCasting()}
                  aria-label="Stop casting"
                  data-testid="btn-stop-cast"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </Button>
              )}
            </div>

            {!isPreparing && isVideo && canControl && (
              <div className="space-y-2 pt-2 border-t border-[var(--fs-border)]">
                <input type="range" min={0} max={dur || 1} step={0.1} disabled={dur <= 0} value={Math.min(dur, seekDraft ?? pos)} aria-label="Remote seek timeline" data-testid="remote-timeline" className="w-full h-8 accent-[var(--fs-accent)]" onChange={e => setSeekDraft(Number(e.currentTarget.value))} onPointerUp={e => commitRemoteSeek(Number(e.currentTarget.value))} onPointerCancel={() => setSeekDraft(null)} onKeyUp={e => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) commitRemoteSeek(Number(e.currentTarget.value)); }} />
                <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={dur <= 0}
                    onClick={() => void remoteSeek(Math.max(0, pos - 10))}
                    aria-label="Remote skip back 10s"
                    className="w-11 h-11 rounded-[8px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void (isPlaying ? remotePause() : remotePlay())}
                    aria-label={isPlaying ? "Remote pause" : "Remote play"}
                    data-testid="btn-remote-play-pause"
                    className="w-11 h-11 rounded-[8px] flex items-center justify-center bg-[var(--fs-accent)] text-[var(--fs-accent-fg)] hover:bg-[var(--fs-accent-hover)] cursor-pointer"
                  >
                    {isPlaying ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={dur <= 0}
                    onClick={() => void remoteSeek(Math.min(dur, pos + 10))}
                    aria-label="Remote skip forward 10s"
                    className="w-11 h-11 rounded-[8px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="font-mono-tech text-[11px] text-[var(--fs-text-secondary)] tabular-nums">
                  {formatDuration(pos)}
                  {dur > 0 ? ` / ${formatDuration(dur)}` : ""}
                </div>

                <button
                  type="button"
                  onClick={() => void remoteSetVolume(volume, !isMuted)}
                  aria-label={isMuted ? "Unmute remote" : "Mute remote"}
                  className="w-11 h-11 rounded-[8px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] cursor-pointer"
                >
                  {isMuted ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                </div>
                <div className="flex items-center gap-3">
                  <input type="range" min={0} max={1} step={0.05} value={isMuted ? 0 : volume} onChange={e => void remoteSetVolume(Number(e.currentTarget.value), Number(e.currentTarget.value) === 0)} aria-label="Remote volume" className="flex-1 min-w-0 h-9 accent-[var(--fs-accent)]" />
                  <select aria-label="Remote playback speed" value={remoteState?.playbackRate ?? 1} onChange={e => void remoteSetRate(Number(e.currentTarget.value))} className="h-10 rounded-[8px] px-2 text-xs bg-[var(--fs-elevated)] text-[var(--fs-text)]">{[0.5,0.75,1,1.25,1.5,1.75,2].map(rate => <option key={rate} value={rate}>{rate}x</option>)}</select>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cast Error Toast */}
      <AnimatePresence>
        {castError && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 12 }}
            role="alert"
            className="fixed top-20 left-4 right-4 z-[75] max-w-sm p-3 rounded-[10px] bg-[#241616] border border-[#7F1D1D] flex items-center gap-2.5 text-xs text-[#FCA5A5] shadow-lg"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{castError}</span>
            <button
              type="button"
              onClick={clearCastError}
              aria-label="Dismiss cast error"
              className="text-[#9CA3AF] hover:text-[#EDEDED]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
