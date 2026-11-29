export type ProgressivePlaybackState =
  | "idle"
  | "loading-metadata"
  | "checking-codecs"
  | "initializing"
  | "buffering"
  | "ready"
  | "playing"
  | "paused"
  | "seeking"
  | "stalled"
  | "ended"
  | "unsupported"
  | "error";

export interface PlaybackSessionSnapshot {
  mediaId: string | null;
  state: ProgressivePlaybackState;
  currentTimeSec: number;
  durationSec: number | null;
  bufferedRanges: Array<{ start: number; end: number }>;
  bufferAheadSec: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  autoplayBlocked: boolean;
  error: string | null;
}
