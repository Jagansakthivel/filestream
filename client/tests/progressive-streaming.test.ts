import { describe, expect, it } from "vitest";
import { BufferManager } from "../src/core/playback/progressive/BufferManager.js";
import { RangePlanner } from "../src/core/playback/progressive/RangePlanner.js";
import { SourceBufferQueue } from "../src/core/playback/progressive/SourceBufferQueue.js";

function makeTimeRanges(ranges: Array<[number, number]>): TimeRanges {
  return {
    length: ranges.length,
    start(i: number) {
      return ranges[i]![0];
    },
    end(i: number) {
      return ranges[i]![1];
    },
  };
}

describe("Progressive Streaming Core Units", () => {
  it("RangePlanner plans bounded ranges without exceeding file size", () => {
    const planner = new RangePlanner(1_000_000, 256 * 1024, 512 * 1024);
    const r0 = planner.planInitialRange();
    expect(r0).toEqual({ offset: 0, length: 262144, isLast: false });

    const r1 = planner.planNextSequential();
    expect(r1).toEqual({ offset: 262144, length: 524288, isLast: false });

    const r2 = planner.planNextSequential();
    expect(r2).toEqual({ offset: 786432, length: 213568, isLast: true });
    expect(planner.isAtEnd).toBe(true);
    expect(planner.planNextSequential()).toBeNull();
  });

  it("BufferManager pauses above forwardMaxSec, resumes below forwardTargetSec, and triggers eviction", () => {
    const bm = new BufferManager({
      startupBufferSec: 3,
      forwardTargetSec: 20,
      forwardMaxSec: 30,
      backwardRetainSec: 10,
      maxPendingSegmentBytes: 16 * 1024 * 1024,
    });

    // Low buffer -> fetch more, don't pause
    const d1 = bm.evaluate(5, makeTimeRanges([[0, 10]]), 0, false);
    expect(d1.bufferAheadSec).toBeCloseTo(5);
    expect(d1.shouldFetchMore).toBe(true);
    expect(d1.shouldPauseWorker).toBe(false);
    expect(d1.evictBeforeSec).toBeNull();

    // High buffer (35s ahead) -> pause worker, stop fetching
    const d2 = bm.evaluate(25, makeTimeRanges([[0, 60]]), 0, false);
    expect(d2.bufferAheadSec).toBeCloseTo(35);
    expect(d2.shouldFetchMore).toBe(false);
    expect(d2.shouldPauseWorker).toBe(true);
    expect(d2.evictBeforeSec).toBeCloseTo(15); // 25 - 10 = 15

    // Queue full (16 MiB pending) -> pause worker, stop fetching
    const d3 = bm.evaluate(5, makeTimeRanges([[0, 8]]), 16 * 1024 * 1024, false);
    expect(d3.shouldFetchMore).toBe(false);
    expect(d3.shouldPauseWorker).toBe(true);
  });

  it("SourceBufferQueue sequences appendBuffer strictly via updateend and handles QuotaExceededError", async () => {
    const listeners = new Map<string, Set<() => void>>();
    let updating = false;
    let throwQuotaOnce = true;
    const appended: number[] = [];

    const mockSb = {
      get updating() {
        return updating;
      },
      buffered: makeTimeRanges([[0, 10]]),
      addEventListener(type: string, fn: () => void) {
        let s = listeners.get(type);
        if (!s) {
          s = new Set();
          listeners.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
      appendBuffer(buf: ArrayBuffer) {
        if (updating) throw new Error("appendBuffer called while updating!");
        if (throwQuotaOnce) {
          throwQuotaOnce = false;
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        }
        updating = true;
        appended.push(buf.byteLength);
        queueMicrotask(() => {
          updating = false;
          for (const fn of listeners.get("updateend") ?? []) fn();
        });
      },
      remove() {
        updating = true;
        queueMicrotask(() => {
          updating = false;
          for (const fn of listeners.get("updateend") ?? []) fn();
        });
      },
      abort() {},
    } as unknown as SourceBuffer;

    const q = new SourceBufferQueue(mockSb);
    let quotaHit = false;
    q.on("quotaExceeded", () => {
      quotaHit = true;
    });

    const p1 = q.append(new ArrayBuffer(100));
    expect(quotaHit).toBe(true);
    await q.remove(0, 2, true);
    await p1;
    expect(appended).toEqual([100]);
  });
});
