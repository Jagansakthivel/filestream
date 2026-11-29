/**
 * Monotonic generation counter for latest-request-wins cancellation.
 */
export class PlaybackGeneration {
  private current = 0;

  get id(): number {
    return this.current;
  }

  advance(): number {
    this.current += 1;
    return this.current;
  }

  isCurrent(gen: number): boolean {
    return gen === this.current;
  }
}
