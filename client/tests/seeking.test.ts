import { describe, expect, it, vi } from "vitest";
import { KeyframeIndex } from "../src/core/playback/progressive/KeyframeIndex.js";
import { PlaybackGeneration } from "../src/core/playback/progressive/PlaybackGeneration.js";
import { SeekController } from "../src/core/playback/progressive/SeekController.js";
import { SeekDiagnosticsTracker } from "../src/core/playback/progressive/SeekDiagnostics.js";
import {
  IntervalSet,
  SeekRangePlanner,
} from "../src/core/playback/progressive/SeekRangePlanner.js";

describe("Phase 4 Seeking, KeyframeIndex, & Regression Audit", () => {
  it("IntervalSet merges overlapping ranges and eliminates duplicate moov-at-end fetches", () => {
    const iv = new IntervalSet();
    iv.add(0, 100);
    iv.add(50, 200);
    expect(iv.count).toBe(1);
    expect(iv.uniqueBytes).toBe(200);

    // Simulate moov-at-end file of 1,000,000 bytes
    const fileSize = 1_000_000;
    const planner = new SeekRangePlanner(fileSize, 256 * 1024, 512 * 1024);

    // 1. Initial 256 KiB
    const init = planner.planInitialRange()!;
    expect(init.offset).toBe(0);
    planner.recordReceived(init.offset, init.length, false);

    // 2. Metadata jump to moov at EOF [990,000 .. 1,000,000)
    const jump = planner.planMetadataJump(990_000, 10_000)!;
    expect(jump).toEqual({ offset: 990_000, length: 10_000, isLast: false });
    planner.recordReceived(jump.offset, jump.length, false);

    // 3. Sequential mdat reads must NOT re-download [990,000 .. 1,000,000)
    while (!planner.isAtEnd) {
      const next = planner.planNextSequential();
      if (!next) break;
      planner.recordReceived(next.offset, next.length, false);
    }

    expect(planner.uniqueSourceBytes).toBe(fileSize);
    expect(planner.totalTransportBytes).toBe(fileSize);
    expect(planner.duplicateSourceBytes).toBe(0);
  });

  it("re-fetches partially overlapping and sequential evicted bytes after a seek", () => {
    const p = new SeekRangePlanner(10000, 1000, 2000);
    p.recordReceived(0, 5000);
    expect(p.planSeekAt(4000, 2000, true)).toEqual({offset:4000,length:2000,isLast:false});
    p.recordReceived(4000, 2000);
    expect(p.planSeekAt(1000, 2000, true)).toEqual({offset:1000,length:2000,isLast:false});
    expect(p.planNextSequential()).toEqual({offset:3000,length:2000,isLast:false});
  });

  it("SeekRangePlanner rejects out-of-bounds offsets and tracks cancelled bytes", () => {
    const planner = new SeekRangePlanner(10_000, 1000, 2000);
    expect(planner.planSeekAt(-1)).toBeNull();
    expect(planner.planSeekAt(10_000)).toBeNull();

    planner.recordReceived(0, 1000, true); // Cancelled stale response
    expect(planner.cancelledBytes).toBe(1000);
    expect(planner.uniqueSourceBytes).toBe(0);
  });

  it("KeyframeIndex aligns video RAP and audio track across differing timescales and B-frames", () => {
    const idx = new KeyframeIndex(10);
    // Video timescale 90000, keyframes at 0s and 4.0s, with B-frame CTS reordering
    idx.addTrackSamples(1, "video", 90000, [
      { number: 0, dts: 0, cts: 0, offset: 100, is_sync: true },
      { number: 1, dts: 3000, cts: 9000, offset: 500, is_sync: false },
      { number: 2, dts: 6000, cts: 3000, offset: 900, is_sync: false },
      { number: 3, dts: 360000, cts: 360000, offset: 50_000, is_sync: true },
    ]);
    // Audio timescale 48000, samples every 1s
    idx.addTrackSamples(2, "audio", 48000, [
      { number: 0, dts: 0, cts: 0, offset: 200, is_sync: true },
      { number: 1, dts: 192000, cts: 192000, offset: 50_500, is_sync: true },
    ]);

    // Seeking to 5.5s should snap BOTH video and audio to 4.0s RAP
    const target = idx.resolveSeek(5.5);
    expect(target.rapTimeSec).toBeCloseTo(4.0);
    expect(target.minByteOffset).toBe(50_000);
    expect(target.tracks.find((t) => t.kind === "video")?.sampleNumber).toBe(3);
    expect(target.tracks.find((t) => t.kind === "audio")?.ptsSec).toBeCloseTo(4.0);
  });

  it("PlaybackGeneration invalidates stale work and SeekController debounces rapid scrubbing", () => {
    vi.useFakeTimers();
    const gen = new PlaybackGeneration();
    const g1 = gen.advance();
    const g2 = gen.advance();
    expect(gen.isCurrent(g1)).toBe(false);
    expect(gen.isCurrent(g2)).toBe(true);

    const executed: number[] = [];
    const ctrl = new SeekController((t) => executed.push(t), 150);
    ctrl.beginScrubbing(true);
    for (let i = 1; i <= 20; i++) {
      ctrl.updateScrubPosition(i * 2);
    }
    expect(executed.length).toBe(0);
    vi.advanceTimersByTime(160);
    expect(executed).toEqual([40]); // Only latest scrub position executed

    ctrl.commitScrubPosition(45);
    expect(executed).toEqual([40, 45]);
    expect(ctrl.resumeAfterSeek).toBe(true);
    vi.useRealTimers();
  });

  it("SeekRangePlanner separates reseekBytes, duplicateSourceBytes, and protocolOverheadBytes", () => {
    const fileSize = 100_000_000;
    const planner = new SeekRangePlanner(fileSize, 262_144, 524_288);

    // Initial 256 KiB (16 x 16 KiB chunks)
    const init = planner.planInitialRange()!;
    planner.recordReceived(init.offset, init.length, false, 16384);

    // Unbuffered random-access jump directly to 60 MiB (32 x 16 KiB chunks)
    const jump = planner.planSeekAt(60_000_000, 524_288, true)!;
    expect(jump.offset).toBe(60_000_000);
    expect(jump.length).toBe(524_288);
    planner.recordReceived(jump.offset, jump.length, false, 16384);

    // Intentional backward re-fetch of evicted range at offset 0 (allowRefetch = true)
    const reseek = planner.planSeekAt(0, 262_144, true)!;
    expect(reseek).toEqual({ offset: 0, length: 262_144, isLast: false });
    planner.recordReceived(reseek.offset, reseek.length, false, 16384);

    // Partial overlap (5,000 new bytes before 60_000_000 + 10,000 duplicate bytes)
    planner.recordReceived(59_995_000, 15_000, false, 16384);

    expect(planner.uniqueSourceBytes).toBe(262_144 + 524_288 + 5_000);
    expect(planner.reseekBytes).toBe(262_144);
    expect(planner.duplicateSourceBytes).toBe(10_000);
    expect(planner.protocolOverheadBytes).toBe((16 + 32 + 16 + 1) * 24);
  });

  it("SeekDiagnosticsTracker isolates per-seek bytes and firstRequestedOffset", () => {
    const tracker = new SeekDiagnosticsTracker();
    tracker.beginSeek(60, null, 262_144);
    tracker.updateRapAndOffset(59.9, 50_000_000);
    tracker.recordSeekBytes(524_288);
    tracker.recordSeekBytes(524_288);
    tracker.recordSeekFirstFrame();
    tracker.recordSeekResumed(59.9);
    // Bytes after seek resumed should not be counted in bytesTransferredForSeek
    tracker.recordSeekBytes(524_288);

    const snap = tracker.getSnapshot({
      totalTransportBytes: 1_310_720,
      uniqueSourceBytes: 1_310_720,
      reseekBytes: 0,
      duplicateSourceBytes: 0,
      cancelledBytes: 0,
      protocolOverheadBytes: 1536,
    });

    expect(snap.seekCount).toBe(1);
    expect(snap.requestedSeekTimeSec).toBe(60);
    expect(snap.chosenRapTimeSec).toBe(59.9);
    expect(snap.actualResumedTimeSec).toBe(59.9);
    expect(snap.firstRequestedOffset).toBe(50_000_000);
    expect(snap.bytesTransferredBeforeSeek).toBe(262_144);
    expect(snap.bytesTransferredForSeek).toBe(1_048_576);
  });
});
