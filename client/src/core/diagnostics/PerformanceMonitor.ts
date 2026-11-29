export interface EngineDiagnosticsSnapshot {
  iceState: RTCIceConnectionState;
  rtcState: RTCPeerConnectionState;
  controlChannelState: RTCDataChannelState;
  mediaChannelState: RTCDataChannelState;
  selectedCandidateType: string | null;
  rttMs: number | null;
  bytesSent: number;
  bytesReceived: number;
  throughputBytesPerSec: number | null;
  bufferedAmount: number;
  peakBufferedAmount: number;
  activeInboundRequests: number;
  activeOutboundRequests: number;
  thumbnailCacheEntries: number;
  thumbnailCacheBytes: number;
  lastIndexingDurationMs: number | null;
  playbackStatus: string;
  errorCount: number;
  cancelCount: number;
}

export class PerformanceMonitor {
  private lastSampleTime = performance.now();
  private lastSampleBytes = 0;

  computeThroughput(totalBytes: number): number | null {
    const now = performance.now();
    const dtSec = (now - this.lastSampleTime) / 1000;
    if (dtSec <= 0.05) return null;
    const deltaBytes = totalBytes - this.lastSampleBytes;
    this.lastSampleTime = now;
    this.lastSampleBytes = totalBytes;
    return deltaBytes >= 0 ? deltaBytes / dtSec : 0;
  }
}
