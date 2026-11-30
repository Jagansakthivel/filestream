export interface ByteInterval {
  start: number;
  end: number; // exclusive
}

/**
 * Bounded-memory sorted interval set for tracking unique downloaded source byte ranges
 * without retaining any media payload bytes.
 */
export class IntervalSet {
  private intervals: ByteInterval[] = [];

  get count(): number {
    return this.intervals.length;
  }

  get uniqueBytes(): number {
    let sum = 0;
    for (const iv of this.intervals) {
      sum += iv.end - iv.start;
    }
    return sum;
  }

  add(start: number, end: number): void {
    if (end <= start) return;
    const next: ByteInterval[] = [];
    let inserted = false;
    let curStart = start;
    let curEnd = end;

    for (const iv of this.intervals) {
      if (iv.end < curStart) {
        next.push(iv);
      } else if (iv.start > curEnd) {
        if (!inserted) {
          next.push({ start: curStart, end: curEnd });
          inserted = true;
        }
        next.push(iv);
      } else {
        curStart = Math.min(curStart, iv.start);
        curEnd = Math.max(curEnd, iv.end);
      }
    }
    if (!inserted) {
      next.push({ start: curStart, end: curEnd });
    }
    this.intervals = next;
  }

  contains(start: number, end: number): boolean {
    for (const iv of this.intervals) {
      if (iv.start <= start && iv.end >= end) return true;
    }
    return false;
  }

  /**
   * Returns only the sub-intervals of [start, end) that have NOT yet been downloaded.
   */
  subtractFrom(start: number, end: number): ByteInterval[] {
    if (end <= start) return [];
    let cursor = start;
    const missing: ByteInterval[] = [];

    for (const iv of this.intervals) {
      if (iv.end <= cursor) continue;
      if (iv.start >= end) break;
      if (iv.start > cursor) {
        missing.push({ start: cursor, end: Math.min(iv.start, end) });
      }
      cursor = Math.max(cursor, iv.end);
      if (cursor >= end) break;
    }

    if (cursor < end) {
      missing.push({ start: cursor, end });
    }
    return missing;
  }

  clearFrom(offset: number): void {
    const kept: ByteInterval[] = [];
    for (const iv of this.intervals) {
      if (iv.end <= offset) {
        kept.push(iv);
      } else if (iv.start < offset) {
        kept.push({ start: iv.start, end: offset });
      }
    }
    this.intervals = kept;
  }

  clear(): void {
    this.intervals = [];
  }
}

export interface PlannedRange {
  offset: number;
  length: number;
  isLast: boolean;
}

/**
 * Deduplicating, bounds-checked byte-range planner with transport vs. unique byte accounting.
 */
export class SeekRangePlanner {
  private cursor = 0;
  private replayEvictedBytes = false;
  private readonly downloaded = new IntervalSet();
  private totalTransportBytesCount = 0;
  private cancelledBytesCount = 0;
  private reseekBytesCount = 0;
  private totalChunksCount = 0;

  constructor(
    private readonly fileSize: number,
    private readonly initialChunkBytes = 256 * 1024,
    private readonly streamingChunkBytes = 512 * 1024
  ) {}

  get currentCursor(): number {
    return this.cursor;
  }

  get isAtEnd(): boolean {
    return this.cursor >= this.fileSize;
  }

  get totalTransportBytes(): number {
    return this.totalTransportBytesCount;
  }

  get uniqueSourceBytes(): number {
    return this.downloaded.uniqueBytes;
  }

  get reseekBytes(): number {
    return this.reseekBytesCount;
  }

  get duplicateSourceBytes(): number {
    const dup =
      this.totalTransportBytesCount -
      this.cancelledBytesCount -
      this.reseekBytesCount -
      this.downloaded.uniqueBytes;
    return Math.max(0, dup);
  }

  get cancelledBytes(): number {
    return this.cancelledBytesCount;
  }

  get protocolOverheadBytes(): number {
    return this.totalChunksCount * 24;
  }

  recordReceived(
    offset: number,
    length: number,
    cancelled = false,
    chunkSize = 16384
  ): void {
    this.totalTransportBytesCount += length;
    this.totalChunksCount += Math.max(1, Math.ceil(length / chunkSize));
    if (cancelled) {
      this.cancelledBytesCount += length;
      return;
    }
    const end = Math.min(this.fileSize, offset + length);
    if (this.downloaded.contains(offset, end)) {
      this.reseekBytesCount += length;
    }
    this.downloaded.add(offset, end);
  }

  planInitialRange(): PlannedRange | null {
    if (this.fileSize <= 0) return null;
    const length = Math.min(this.initialChunkBytes, this.fileSize);
    this.cursor = length;
    return {
      offset: 0,
      length,
      isLast: this.cursor >= this.fileSize,
    };
  }

  /**
   * Plans a metadata jump (e.g., moov at EOF) without advancing the sequential mdat cursor,
   * and avoids re-fetching already-downloaded intervals.
   */
  planMetadataJump(offset: number, requestedLength?: number): PlannedRange | null {
    if (offset < 0 || offset >= this.fileSize) return null;
    const end = Math.min(
      this.fileSize,
      offset + (requestedLength ?? this.streamingChunkBytes)
    );
    const missing = this.downloaded.subtractFrom(offset, end);
    if (missing.length === 0) return null;
    const first = missing[0]!;
    return {
      offset: first.start,
      length: first.end - first.start,
      isLast: false,
    };
  }

  /**
   * Plans a seek range at `offset`. When `allowRefetch` is true (e.g., backward seek
   * after SourceBuffer eviction and worker releaseUsedSamples), fetches from `offset`
   * even if previously downloaded.
   */
  planSeekAt(
    offset: number,
    requestedLength?: number,
    allowRefetch = false
  ): PlannedRange | null {
    if (offset < 0 || offset >= this.fileSize) return null;
    const targetEnd = Math.min(
      this.fileSize,
      offset + (requestedLength ?? this.streamingChunkBytes)
    );
    if (allowRefetch) {
      // A demuxer reset discards previously consumed payload; global accounting
      // must not prevent those bytes from being fetched in the new seek generation.
      this.replayEvictedBytes = true;
      this.cursor = targetEnd;
      return { offset, length: targetEnd - offset, isLast: this.cursor >= this.fileSize };
    }
    const missing = this.downloaded.subtractFrom(offset, targetEnd);
    if (missing.length === 0) {
      // Already downloaded up to targetEnd; advance cursor past it
      this.cursor = targetEnd;
      return this.planNextSequential();
    }
    const first = missing[0]!;
    this.cursor = first.end;
    return {
      offset: first.start,
      length: first.end - first.start,
      isLast: this.cursor >= this.fileSize,
    };
  }

  planNextSequential(): PlannedRange | null {
    while (this.cursor < this.fileSize) {
      const targetEnd = Math.min(
        this.fileSize,
        this.cursor + this.streamingChunkBytes
      );
      const missing = this.replayEvictedBytes
        ? [{ start: this.cursor, end: targetEnd }]
        : this.downloaded.subtractFrom(this.cursor, targetEnd);
      if (missing.length > 0) {
        const first = missing[0]!;
        this.cursor = first.end;
        return {
          offset: first.start,
          length: first.end - first.start,
          isLast: this.cursor >= this.fileSize,
        };
      }
      this.cursor = targetEnd;
    }
    return null;
  }

  resetTo(offset: number): void {
    this.cursor = Math.max(0, Math.min(offset, this.fileSize));
  }
}
