export interface PlannedRange {
  offset: number;
  length: number;
  isLast: boolean;
}

/**
 * Computes demand-driven byte ranges for progressive MP4 fetching,
 * clamping to file boundaries and avoiding duplicate/overlapping fetches.
 */
export class RangePlanner {
  private cursor = 0;
  private readonly initialChunkBytes: number;
  private readonly streamingChunkBytes: number;

  constructor(
    private readonly fileSize: number,
    initialChunkBytes = 256 * 1024,
    streamingChunkBytes = 512 * 1024
  ) {
    this.initialChunkBytes = initialChunkBytes;
    this.streamingChunkBytes = streamingChunkBytes;
  }

  get currentCursor(): number {
    return this.cursor;
  }

  get isAtEnd(): boolean {
    return this.cursor >= this.fileSize;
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

  planMetadataJump(offset: number, requestedLength?: number): PlannedRange | null {
    if (offset < 0 || offset >= this.fileSize) return null;
    const targetLen = requestedLength ?? this.streamingChunkBytes;
    const length = Math.min(targetLen, this.fileSize - offset);
    // Do not advance sequential cursor past an un-fetched mdat gap
    return {
      offset,
      length,
      isLast: false,
    };
  }

  planAtOffset(offset: number, requestedLength?: number): PlannedRange | null {
    if (offset < 0 || offset >= this.fileSize) return null;
    const targetLen = requestedLength ?? this.streamingChunkBytes;
    const length = Math.min(targetLen, this.fileSize - offset);
    this.cursor = offset + length;
    return {
      offset,
      length,
      isLast: this.cursor >= this.fileSize,
    };
  }

  planNextSequential(): PlannedRange | null {
    if (this.cursor >= this.fileSize) return null;
    const offset = this.cursor;
    const length = Math.min(this.streamingChunkBytes, this.fileSize - offset);
    this.cursor = offset + length;
    return {
      offset,
      length,
      isLast: this.cursor >= this.fileSize,
    };
  }

  resetTo(offset: number): void {
    this.cursor = Math.max(0, Math.min(offset, this.fileSize));
  }
}
