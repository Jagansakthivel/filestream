export interface KeyframeEntry {
  sampleNumber: number;
  dtsSec: number;
  ptsSec: number;
  byteOffset: number;
}

export interface TrackSeekPoint {
  trackId: number;
  kind: "video" | "audio" | "other";
  sampleNumber: number;
  ptsSec: number;
  byteOffset: number;
}

export interface ResolvedSeekTarget {
  requestedTimeSec: number;
  rapTimeSec: number;
  minByteOffset: number;
  tracks: TrackSeekPoint[];
}

/**
 * Binary-searchable keyframe (Random Access Point) index built from MP4Box sample tables.
 * Handles differing track timescales, B-frames / CTS offsets, and multi-track A/V alignment.
 */
export class KeyframeIndex {
  private readonly videoRaps: KeyframeEntry[] = [];
  private readonly tracks = new Map<
    number,
    { kind: "video" | "audio" | "other"; timescale: number; samples: KeyframeEntry[] }
  >();
  private readonly durationSec: number;

  constructor(durationSec: number) {
    this.durationSec = Math.max(0, durationSec);
  }

  addTrackSamples(
    trackId: number,
    kind: "video" | "audio" | "other",
    timescale: number,
    samples: Array<{
      number: number;
      dts: number;
      cts: number;
      offset: number;
      is_sync: boolean;
    }>
  ): void {
    const safeScale = timescale > 0 ? timescale : 1;
    const entries: KeyframeEntry[] = [];

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]!;
      const entry: KeyframeEntry = {
        sampleNumber: s.number ?? i,
        dtsSec: s.dts / safeScale,
        ptsSec: s.cts / safeScale,
        byteOffset: s.offset,
      };
      entries.push(entry);
      if (kind === "video" && s.is_sync) {
        this.videoRaps.push(entry);
      }
    }

    // Ensure sorted by presentation time for binary search (handles B-frame reordering)
    if (kind === "video") {
      this.videoRaps.sort((a, b) => a.ptsSec - b.ptsSec);
    }
    this.tracks.set(trackId, { kind, timescale: safeScale, samples: entries });
  }

  get hasVideoRaps(): boolean {
    return this.videoRaps.length > 0;
  }

  findVideoRapAtOrBefore(timeSec: number): KeyframeEntry | null {
    if (this.videoRaps.length === 0) return null;
    const clamped = Math.max(0, Math.min(timeSec, this.durationSec));
    let lo = 0;
    let hi = this.videoRaps.length - 1;
    let best = this.videoRaps[0]!;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cand = this.videoRaps[mid]!;
      if (cand.ptsSec <= clamped + 1e-4) {
        best = cand;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  resolveSeek(requestedTimeSec: number): ResolvedSeekTarget {
    const clamped = Math.max(0, Math.min(requestedTimeSec, this.durationSec));
    const videoRap = this.findVideoRapAtOrBefore(clamped);
    const rapTimeSec = videoRap ? videoRap.ptsSec : clamped;

    const trackPoints: TrackSeekPoint[] = [];
    let minByteOffset = Infinity;

    for (const [trackId, tr] of this.tracks.entries()) {
      if (tr.samples.length === 0) continue;
      let chosen = tr.samples[0]!;
      if (tr.kind === "video" && videoRap) {
        chosen = videoRap;
      } else {
        // Binary search audio/other track by ptsSec <= rapTimeSec so A/V start together
        let lo = 0;
        let hi = tr.samples.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const s = tr.samples[mid]!;
          if (s.ptsSec <= rapTimeSec + 1e-4) {
            chosen = s;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
      }

      if (chosen.byteOffset < minByteOffset) {
        minByteOffset = chosen.byteOffset;
      }
      trackPoints.push({
        trackId,
        kind: tr.kind,
        sampleNumber: chosen.sampleNumber,
        ptsSec: chosen.ptsSec,
        byteOffset: chosen.byteOffset,
      });
    }

    return {
      requestedTimeSec: clamped,
      rapTimeSec,
      minByteOffset: Number.isFinite(minByteOffset) ? minByteOffset : 0,
      tracks: trackPoints,
    };
  }
}
