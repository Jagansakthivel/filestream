/**
 * Coordinates interactive scrubbing (debounced/committed) and buffered vs. unbuffered seeks,
 * preserving play/pause intent and avoiding redundant range requests during timeline dragging.
 */
export class SeekController {
  private scrubbing = false;
  private scrubTimeSec = 0;
  private scrubDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private wasPlayingBeforeSeek = false;

  constructor(
    private readonly onExecuteSeek: (timeSec: number) => void,
    private readonly debounceMs = 150
  ) {}

  get isScrubbing(): boolean {
    return this.scrubbing;
  }

  get currentScrubTimeSec(): number {
    return this.scrubTimeSec;
  }

  get resumeAfterSeek(): boolean {
    return this.wasPlayingBeforeSeek;
  }

  setPlayIntent(playing: boolean): void {
    this.wasPlayingBeforeSeek = playing;
  }

  beginScrubbing(currentlyPlaying: boolean): void {
    this.scrubbing = true;
    this.wasPlayingBeforeSeek = currentlyPlaying;
  }

  updateScrubPosition(timeSec: number): void {
    this.scrubTimeSec = Math.max(0, timeSec);
    if (this.scrubDebounceTimer) {
      clearTimeout(this.scrubDebounceTimer);
    }
    this.scrubDebounceTimer = setTimeout(() => {
      this.scrubDebounceTimer = null;
      if (this.scrubbing) {
        this.onExecuteSeek(this.scrubTimeSec);
      }
    }, this.debounceMs);
  }

  commitScrubPosition(timeSec?: number): void {
    if (this.scrubDebounceTimer) {
      clearTimeout(this.scrubDebounceTimer);
      this.scrubDebounceTimer = null;
    }
    if (timeSec !== undefined) {
      this.scrubTimeSec = Math.max(0, timeSec);
    }
    this.scrubbing = false;
    this.onExecuteSeek(this.scrubTimeSec);
  }

  cancelScrubbing(): void {
    if (this.scrubDebounceTimer) {
      clearTimeout(this.scrubDebounceTimer);
      this.scrubDebounceTimer = null;
    }
    this.scrubbing = false;
  }

  destroy(): void {
    this.cancelScrubbing();
  }
}
