import type { MediaItem } from "@filestream/protocol/media";
import { useCallback, useEffect, useRef, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";

export interface BufferedRange {
  start: number;
  end: number;
}

export interface PlayerUIState {
  status: "idle" | "loading" | "ready" | "playing" | "paused" | "buffering" | "seeking" | "error" | "ended";
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  bufferedRanges: BufferedRange[];
  imageUrl: string | null;
  error: string | null;
  autoplayBlocked: boolean;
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
};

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
  const [state, setState] = useState<PlayerUIState>(INITIAL_PLAYER_STATE);
  const scrubOverrideRef = useRef<number | null>(null);

  const bindVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el;
      if (el) {
        engine.playback.bindVideoElement(el);
      }
    },
    [engine]
  );

  // Sync HTMLMediaElement events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncFromVideo = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : item?.durationMs ? item.durationMs / 1000 : 0;
      const currentTime =
        scrubOverrideRef.current !== null
          ? scrubOverrideRef.current
          : video.currentTime || 0;
      const bufferedRanges = readBufferedRanges(video);

      setState((prev) => {
        let nextStatus = prev.status;
        if (video.ended) nextStatus = "ended";
        else if (video.seeking) nextStatus = "seeking";
        else if (!video.paused && video.readyState >= 3) nextStatus = "playing";
        else if (!video.paused && video.readyState < 3) nextStatus = "buffering";
        else if (video.paused && prev.status !== "loading" && prev.status !== "error" && prev.status !== "idle") {
          nextStatus = "paused";
        }

        return {
          ...prev,
          status: nextStatus,
          currentTime,
          duration,
          volume: video.volume,
          muted: video.muted,
          playbackRate: video.playbackRate,
          bufferedRanges,
        };
      });
    };

    const events = [
      "loadedmetadata",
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
    return () => {
      for (const ev of events) {
        video.removeEventListener(ev, syncFromVideo);
      }
    };
  }, [item?.id, item?.durationMs]);

  // Open media when item changes
  useEffect(() => {
    if (!item) {
      engine.playback.stopActive();
      setState(INITIAL_PLAYER_STATE);
      return;
    }

    let cancelled = false;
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
        } else {
          setState((prev) => ({
            ...prev,
            status: "ready",
            imageUrl: null,
            error: null,
          }));
        }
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
  }, [engine, item]);

  const togglePlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      const res = await engine.playback.playActive();
      if (res.autoplayBlocked) {
        setState((prev) => ({ ...prev, autoplayBlocked: true, status: "paused" }));
      } else {
        setState((prev) => ({ ...prev, autoplayBlocked: false }));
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
      const clamped = Math.max(0, positionSec);
      engine.playback.seekActive(clamped);
      setState((prev) => ({ ...prev, currentTime: clamped }));
    },
    [engine]
  );

  const skipBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      const cur = video ? video.currentTime : state.currentTime;
      const dur = video && Number.isFinite(video.duration) ? video.duration : state.duration;
      const target = Math.max(0, Math.min(dur || Infinity, cur + deltaSec));
      engine.playback.seekActive(target);
    },
    [engine, state.currentTime, state.duration]
  );

  const setVolume = useCallback(
    (vol: number) => {
      engine.playback.setVolume(Math.max(0, Math.min(1, vol)));
    },
    [engine]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    const nextMuted = video ? !video.muted : !state.muted;
    engine.playback.setMuted(nextMuted);
  }, [engine, state.muted]);

  const setPlaybackRate = useCallback(
    (rate: number) => {
      engine.playback.setPlaybackRate(rate);
    },
    [engine]
  );

  const retry = useCallback(() => {
    if (!item) return;
    setState((prev) => ({ ...prev, status: "loading", error: null }));
    void engine.playback
      .openMedia(item, engine.controlChannel, true)
      .then((res) => {
        if (res.kind === "image") {
          setState((prev) => ({ ...prev, status: "ready", imageUrl: res.image.objectUrl }));
        } else {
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
