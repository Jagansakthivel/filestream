import type { MediaItem } from "@filestream/protocol/media";
import { useCallback, useEffect, useRef, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";
import { isImageMime } from "../core/media/MediaMetadata.js";

export interface BufferedRange {
  start: number;
  end: number;
}

export interface PlayerUIState {
  status:
    | "idle"
    | "loading"
    | "ready"
    | "playing"
    | "paused"
    | "buffering"
    | "seeking"
    | "error"
    | "ended";
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  bufferedRanges: BufferedRange[];
  imageUrl: string | null;
  error: string | null;
  autoplayBlocked: boolean;
  isPlaying: boolean;
}

const INITIAL_PLAYER_STATE: PlayerUIState = {
  status: "idle",
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  playbackRate: 1,
  bufferedRanges: [],
  imageUrl: null,
  error: null,
  autoplayBlocked: false,
  isPlaying: false,
};

const MAX_BLOB_FALLBACK_BYTES = 64 * 1024 * 1024;

function readBufferedRanges(video: HTMLVideoElement | null): BufferedRange[] {
  if (!video || !video.buffered) return [];
  const ranges: BufferedRange[] = [];
  for (let i = 0; i < video.buffered.length; i += 1) {
    ranges.push({
      start: video.buffered.start(i),
      end: video.buffered.end(i),
    });
  }
  return ranges;
}

export function usePlayback(item: MediaItem | null) {
  const engine = useEngine();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [state, setState] = useState<PlayerUIState>(INITIAL_PLAYER_STATE);
  const scrubOverrideRef = useRef<number | null>(null);
  const triedBlobFallbackRef = useRef<boolean>(false);

  const bindVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el;
      setVideoEl(el);
      if (el) {
        engine.playback.bindVideoElement(el);
      }
    },
    [engine]
  );

  // Sync HTMLMediaElement events
  useEffect(() => {
    const video = videoEl;
    if (!video) return;

    const syncFromVideo = () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : item?.durationMs
            ? item.durationMs / 1000
            : 0;
      const currentTime =
        scrubOverrideRef.current !== null
          ? scrubOverrideRef.current
          : video.currentTime || 0;
      const bufferedRanges = readBufferedRanges(video);

      setState((prev) => {
        if (prev.status === "error") return prev;
        let nextStatus = prev.status;
        if (video.ended) nextStatus = "ended";
        else if (video.seeking) nextStatus = "seeking";
        else if (!video.paused && video.readyState >= 3) nextStatus = "playing";
        else if (!video.paused && video.readyState < 3) nextStatus = "buffering";
        else if (video.paused && video.readyState >= 2) {
          nextStatus = "paused";
        }

        return {
          ...prev,
          status: nextStatus,
          currentTime,
          duration: duration > 0 ? duration : prev.duration,
          volume: video.volume,
          muted: video.muted,
          playbackRate: video.playbackRate,
          bufferedRanges,
          isPlaying: !video.paused && !video.ended,
        };
      });
    };

    const events = [
      "loadedmetadata",
      "emptied",
      "loadeddata",
      "canplay",
      "durationchange",
      "timeupdate",
      "progress",
      "play",
      "playing",
      "pause",
      "waiting",
      "seeking",
      "seeked",
      "ended",
      "volumechange",
      "ratechange",
    ];
    for (const ev of events) {
      video.addEventListener(ev, syncFromVideo);
    }
    syncFromVideo();
    return () => {
      for (const ev of events) {
        video.removeEventListener(ev, syncFromVideo);
      }
    };
  }, [videoEl, item?.id, item?.durationMs]);

  // Subscribe to ProgressivePlayback and BlobPlayback state changes
  useEffect(() => {
    if (!item || isImageMime(item.mimeType)) return;

    const unsubProg = engine.playback.progressivePlayback.on(
      "stateChange",
      (snap) => {
        if (snap.mediaId && snap.mediaId !== item.id) return;

        if (snap.state === "unsupported" || snap.state === "error") {
          // Attempt bounded Blob fallback once if progressive MSE failed/unsupported
          if (
            !triedBlobFallbackRef.current &&
            item.size > 0 &&
            item.size <= MAX_BLOB_FALLBACK_BYTES
          ) {
            triedBlobFallbackRef.current = true;
            setState((prev) => ({ ...prev, status: "loading", error: null }));
            void engine.playback
              .openMedia(item, engine.controlChannel, false)
              .then(() => {
                setState((prev) => ({
                  ...prev,
                  status: "ready",
                  error: null,
                }));
              })
              .catch((err) => {
                setState((prev) => ({
                  ...prev,
                  status: "error",
                  error:
                    err instanceof Error
                      ? err.message
                      : "This video format or codec is not supported.",
                }));
              });
            return;
          }

          setState((prev) => ({
            ...prev,
            status: "error",
            error:
              snap.error ||
              (snap.state === "unsupported"
                ? "This video format or codec is not supported in this browser."
                : "Unable to play this video."),
          }));
          return;
        }

        setState((prev) => {
          let nextStatus = prev.status;
          if (
            snap.state === "loading-metadata" ||
            snap.state === "checking-codecs" ||
            snap.state === "initializing"
          ) {
            nextStatus = "loading";
          } else if (snap.state === "buffering" || snap.state === "stalled") {
            nextStatus = "buffering";
          } else if (snap.state === "seeking") {
            nextStatus = "seeking";
          } else if (snap.state === "ready") {
            nextStatus = "ready";
          } else if (snap.state === "playing") {
            nextStatus = "playing";
          } else if (snap.state === "paused") {
            nextStatus = "paused";
          } else if (snap.state === "ended") {
            nextStatus = "ended";
          }

          return {
            ...prev,
            status: nextStatus,
            duration:
              snap.durationSec && Number.isFinite(snap.durationSec) && snap.durationSec > 0
                ? snap.durationSec
                : prev.duration,
            bufferedRanges:
              snap.bufferedRanges.length > 0
                ? snap.bufferedRanges
                : prev.bufferedRanges,
            autoplayBlocked: snap.autoplayBlocked,
            error: null,
          };
        });
      }
    );

    const unsubBlob = engine.playback.videoPlayback.on("stateChange", (snap) => {
      if (snap.mediaId && snap.mediaId !== item.id) return;
      setState((prev) => ({
        ...prev,
        status:
          snap.status === "loading"
            ? "loading"
            : snap.status === "playing"
              ? "playing"
              : snap.status === "paused"
                ? "paused"
                : snap.status === "ended"
                  ? "ended"
                  : snap.status === "error"
                    ? "error"
                    : prev.status,
        duration:
          snap.durationSec && Number.isFinite(snap.durationSec) && snap.durationSec > 0
            ? snap.durationSec
            : prev.duration,
        error: snap.error,
      }));
    });

    return () => {
      unsubProg();
      unsubBlob();
    };
  }, [engine, item]);

  // Open media when item & element are ready
  useEffect(() => {
    if (!item) {
      engine.playback.stopActive();
      setState(INITIAL_PLAYER_STATE);
      return;
    }

    const isImg = isImageMime(item.mimeType);
    if (!isImg && !videoEl) {
      // Wait for <video ref={bindVideoRef}> to mount
      return;
    }

    let cancelled = false;
    triedBlobFallbackRef.current = false;
    setState({
      ...INITIAL_PLAYER_STATE,
      status: "loading",
      duration: item.durationMs ? item.durationMs / 1000 : 0,
    });

    engine.playback
      .openMedia(item, engine.controlChannel, true)
      .then((res) => {
        if (cancelled) return;
        if (res.kind === "image") {
          setState((prev) => ({
            ...prev,
            status: "ready",
            imageUrl: res.image.objectUrl,
            error: null,
          }));
        } else if (res.kind === "video-blob") {
          setState((prev) => ({
            ...prev,
            status: "ready",
            imageUrl: null,
            error: null,
          }));
        }
        // For video-progressive, ProgressivePlayback stateChange drives ready/playing/error
      })
      .catch((err) => {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        }));
      });

    return () => {
      cancelled = true;
      engine.playback.stopActive();
    };
  }, [engine, item, videoEl]);

  const togglePlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      try {
      const res = await engine.playback.playActive();
      if (res.autoplayBlocked) {
        setState((prev) => ({ ...prev, autoplayBlocked: true, status: "paused" }));
      } else {
        setState((prev) => ({ ...prev, autoplayBlocked: false }));
      }
      } catch (error) {
        setState(prev => ({ ...prev, status: "error", isPlaying: false, error: error instanceof Error ? error.message : "Unable to start playback." }));
      }
    } else {
      engine.playback.pauseActive();
    }
  }, [engine]);

  const previewScrub = useCallback((positionSec: number) => {
    scrubOverrideRef.current = positionSec;
    setState((prev) => ({ ...prev, currentTime: positionSec }));
  }, []);

  const commitSeek = useCallback(
    (positionSec: number) => {
      scrubOverrideRef.current = null;
      if (!Number.isFinite(positionSec) || state.duration <= 0) return;
      const clamped = Math.max(0, Math.min(state.duration, positionSec));
      engine.playback.seekActive(clamped);
      setState((prev) => ({ ...prev, currentTime: clamped }));
    },
    [engine, state.duration]
  );

  const skipBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      const cur = video ? video.currentTime : state.currentTime;
      const dur =
        video && Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : state.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const target = Math.max(0, Math.min(dur, cur + deltaSec));
      engine.playback.seekActive(target);
    },
    [engine, state.currentTime, state.duration]
  );

  const setVolume = useCallback(
    (vol: number) => {
      const next = Math.max(0, Math.min(1, vol));
      engine.playback.setVolume(next);
      if (next > 0 && videoRef.current?.muted) engine.playback.setMuted(false);
    },
    [engine]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.volume === 0) {
      engine.playback.setVolume(0.5);
      engine.playback.setMuted(false);
      return;
    }
    engine.playback.setMuted(!video.muted);
  }, [engine, state.muted]);

  const setPlaybackRate = useCallback(
    (rate: number) => {
      engine.playback.setPlaybackRate(rate);
    },
    [engine]
  );

  const retry = useCallback(() => {
    if (!item) return;
    triedBlobFallbackRef.current = false;
    setState((prev) => ({ ...prev, status: "loading", error: null, autoplayBlocked: false, isPlaying: false, bufferedRanges: [], imageUrl: null }));
    void engine.playback
      .openMedia(item, engine.controlChannel, true)
      .then((res) => {
        if (res.kind === "image") {
          setState((prev) => ({ ...prev, status: "ready", imageUrl: res.image.objectUrl }));
        } else if (res.kind === "video-blob") {
          setState((prev) => ({ ...prev, status: "ready", imageUrl: null }));
        }
      })
      .catch((err) => {
        setState((prev) => ({
          ...prev,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        }));
      });
  }, [engine, item]);

  return {
    videoRef,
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
  };
}
