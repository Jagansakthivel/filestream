export interface BufferTargets {
  startupBufferSec: number;
  forwardTargetSec: number;
  forwardMaxSec: number;
  backwardRetainSec: number;
  maxPendingSegmentBytes: number;
}

export const DEFAULT_BUFFER_TARGETS: BufferTargets = {
  startupBufferSec: 3,
  forwardTargetSec: 20,
  forwardMaxSec: 30,
  backwardRetainSec: 10,
  maxPendingSegmentBytes: 16 * 1024 * 1024, // 16 MiB
};

export interface BufferDecision {
  bufferAheadSec: number;
  shouldFetchMore: boolean;
  shouldPauseWorker: boolean;
  evictBeforeSec: number | null;
}

export function computeBufferedRanges(
  buffered: TimeRanges
): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < buffered.length; i++) {
    out.push({ start: buffered.start(i), end: buffered.end(i) });
  }
  return out;
}

export function computeBufferAheadSec(
  currentTime: number,
  buffered: TimeRanges
): number {
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i);
    const end = buffered.end(i);
    if (currentTime >= start - 0.1 && currentTime <= end) {
      return Math.max(0, end - currentTime);
    }
  }
  return 0;
}

/**
 * Evaluates adaptive buffering decisions from actual HTMLMediaElement.buffered
 * and pending MSE segment bytes.
 */
export class BufferManager {
  constructor(public readonly targets: BufferTargets = DEFAULT_BUFFER_TARGETS) {}

  evaluate(
    currentTime: number,
    buffered: TimeRanges,
    pendingSegmentBytes: number,
    isEnded: boolean
  ): BufferDecision {
    const bufferAheadSec = computeBufferAheadSec(currentTime, buffered);
    const queueFull = pendingSegmentBytes >= this.targets.maxPendingSegmentBytes;

    const shouldPauseWorker =
      queueFull || bufferAheadSec >= this.targets.forwardMaxSec;

    const shouldFetchMore =
      !isEnded &&
      !queueFull &&
      bufferAheadSec < this.targets.forwardTargetSec;

    let evictBeforeSec: number | null = null;
    if (buffered.length > 0) {
      const oldestStart = buffered.start(0);
      const targetEvict = currentTime - this.targets.backwardRetainSec;
      if (targetEvict > oldestStart + 2) {
        evictBeforeSec = targetEvict;
      }
    }

    return {
      bufferAheadSec,
      shouldFetchMore,
      shouldPauseWorker,
      evictBeforeSec,
    };
  }
}
