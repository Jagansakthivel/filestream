import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "../config/engineConfig.js";
import { ObjectUrlRegistry } from "../utils/objectUrls.js";
import { CastManager } from "./casting/CastManager.js";
import { SessionManager } from "./connection/SessionManager.js";
import { readNetworkStats } from "./diagnostics/NetworkStats.js";
import {
  PerformanceMonitor,
  type EngineDiagnosticsSnapshot,
} from "./diagnostics/PerformanceMonitor.js";
import { MediaIndexer, type IndexResult } from "./media/MediaIndexer.js";
import { MediaRegistry } from "./media/MediaRegistry.js";
import { RemoteLibrary } from "./media/RemoteLibrary.js";
import { PlaybackEngine } from "./playback/PlaybackEngine.js";
import { ThumbnailCache } from "./thumbnails/ThumbnailCache.js";
import { ThumbnailGenerator } from "./thumbnails/ThumbnailGenerator.js";
import { ThumbnailScheduler } from "./thumbnails/ThumbnailScheduler.js";
import { ChunkScheduler } from "./transport/ChunkScheduler.js";
import { ControlChannel } from "./transport/ControlChannel.js";
import { FlowController } from "./transport/FlowController.js";
import { MediaChannel } from "./transport/MediaChannel.js";
import { RangeRequestManager } from "./transport/RangeRequestManager.js";

/**
 * Framework-independent FileStream Media Engine facade.
 * Wires Connection, Local Media Indexing, Remote Library, Thumbnails,
 * FSM1 Binary Transport, Playback, and Diagnostics.
 */
export class FileStreamEngine {
  public readonly config: EngineConfig;
  public readonly urlRegistry = new ObjectUrlRegistry();
  public readonly session: SessionManager;
  public readonly controlChannel = new ControlChannel();
  public readonly mediaChannel = new MediaChannel();
  public readonly flowController: FlowController;
  public readonly chunkScheduler: ChunkScheduler;
  public readonly localIndexer = new MediaIndexer();
  public readonly localRegistry = new MediaRegistry();
  public readonly remoteLibrary = new RemoteLibrary();
  public readonly thumbnailCache: ThumbnailCache;
  public readonly thumbnailScheduler: ThumbnailScheduler;
  public readonly rangeManager: RangeRequestManager;
  public readonly playback: PlaybackEngine;
  public readonly casting: CastManager;
  private readonly perfMonitor = new PerformanceMonitor();
  private lastIndexingDurationMs: number | null = null;
  private indexAbortController: AbortController | null = null;

  constructor(configOverrides: Partial<EngineConfig> = {}) {
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...configOverrides };
    this.session = new SessionManager(
      this.config.serverUrl,
      this.config.iceServers
    );
    this.flowController = new FlowController(
      this.config.highWatermarkBytes,
      this.config.lowWatermarkBytes
    );
    this.chunkScheduler = new ChunkScheduler(
      () => this.mediaChannel.channel,
      () => this.session.peerConnection?.sctpMaxMessageSize ?? 65536,
      this.flowController
    );
    this.rangeManager = new RangeRequestManager(
      this.controlChannel,
      this.chunkScheduler,
      this.config.maxConcurrentMediaRequests,
      this.config.maxBlobPlaybackBytes,
      this.config.transferTimeoutMs,
      this.localRegistry
    );
    this.thumbnailCache = new ThumbnailCache(
      this.config.maxThumbnailCacheEntries,
      this.config.maxThumbnailCacheBytes,
      this.urlRegistry
    );
    this.thumbnailScheduler = new ThumbnailScheduler(
      new ThumbnailGenerator(),
      this.thumbnailCache,
      this.localRegistry,
      this.config.maxConcurrentThumbnails,
      this.config.maxThumbnailEdgePx
    );
    this.playback = new PlaybackEngine(
      this.rangeManager,
      this.urlRegistry,
      this.config.maxBlobPlaybackBytes
    );
    this.casting = new CastManager({
      getLocalDeviceId: () => this.session.currentSession?.peerId ?? "local-device",
      getRemotePeerId: () => this.session.getSnapshot().remotePeerId,
      isPeerApproved: () => {
        const snap = this.session.getSnapshot();
        return (
          snap.pairingStatus === "approved" &&
          snap.remotePeerId !== null &&
          (snap.rtcState === "connected" ||
            snap.controlChannelState === "open")
        );
      },
      controlChannel: this.controlChannel,
      localRegistry: this.localRegistry,
      remoteLibrary: this.remoteLibrary,
      playback: this.playback,
      getTransportBytes: () =>
        this.mediaChannel.totalBytesReceived + this.chunkScheduler.totalBytesSent,
    });

    this.wireChannels();
  }

  private wireChannels(): void {
    this.session.on("controlChannelOpen", (dc) => {
      this.controlChannel.attach(dc);
    });
    this.session.on("mediaChannelOpen", (dc) => {
      this.flowController.configureChannel(dc);
      this.mediaChannel.attach(dc);
    });
    this.session.on("expired", () => {
      this.rangeManager.cancelAll();
      this.thumbnailScheduler.cancelAll();
      this.remoteLibrary.invalidate();
      this.casting.handlePeerDisconnected();
      this.playback.stopActive();
      this.urlRegistry.revokeAll();
    });
    this.session.on("peerDisconnected", () => {
      this.rangeManager.cancelAll();
      this.playback.progressivePlayback.cancel();
      this.casting.handlePeerDisconnected();
      this.remoteLibrary.invalidate();
    });
    this.session.on("snapshot", (snap) => {
      if (snap.signalingState === "reconnecting") {
        this.casting.handleSignalingReconnecting();
      } else if (snap.signalingState === "connected") {
        this.casting.handleSignalingReconnected();
      }
    });
    this.controlChannel.on("close", () => {
      this.casting.handleDataChannelClosed();
    });

    this.controlChannel.on("message", (msg) => {
      if (msg.type === "media:manifest-request") {
        this.localRegistry.handleManifestRequest(
          msg,
          this.controlChannel,
          this.config.manifestPageSize
        );
        return;
      }
      this.remoteLibrary.handleControlMessage(msg);
      this.thumbnailScheduler.handleControlMessage(msg, this.controlChannel);
      this.rangeManager.handleControlMessage(msg);
      this.playback.handleControlMessage(msg, this.controlChannel);
      this.casting.handleControlMessage(msg);
      if (msg.type === "media:manifest-update" && msg.removedIds?.length) {
        this.casting.handleMediaUnshared(msg.removedIds);
      }
    });

    this.mediaChannel.on("chunk", ({ header, payload }) => {
      this.rangeManager.handleIncomingChunk(header, payload);
    });
  }

  async addLocalFiles(files: Iterable<File>): Promise<IndexResult> {
    this.indexAbortController?.abort();
    const controller = new AbortController();
    this.indexAbortController = controller;
    const res = await this.localIndexer.indexFiles(
      files,
      this.localRegistry.getDedupeKeys(),
      controller.signal
    );
    this.lastIndexingDurationMs = res.durationMs;
    if (res.added.length > 0) {
      this.localRegistry.add(res.added, this.controlChannel);
    }
    return res;
  }

  async addLocalDirectory(dirHandle: FileSystemDirectoryHandle): Promise<IndexResult> {
    this.indexAbortController?.abort();
    const controller = new AbortController();
    this.indexAbortController = controller;
    const res = await this.localIndexer.indexDirectoryHandle(
      dirHandle,
      this.localRegistry.getDedupeKeys(),
      controller.signal
    );
    this.lastIndexingDurationMs = res.durationMs;
    if (res.added.length > 0) {
      this.localRegistry.add(res.added, this.controlChannel);
    }
    return res;
  }

  unshareMedia(mediaIds: string[]): void {
    for (const id of mediaIds) {
      this.thumbnailScheduler.cancel(id);
      this.thumbnailCache.delete(id);
    }
    this.localRegistry.remove(mediaIds, this.controlChannel);
    this.casting.handleMediaUnshared(mediaIds);
  }

  async getDiagnostics(): Promise<EngineDiagnosticsSnapshot> {
    const conn = this.session.getSnapshot();
    const net = await readNetworkStats(
      this.session.peerConnection?.rtcPeerConnection ?? null
    );
    const totalBytes =
      this.chunkScheduler.totalBytesSent + this.mediaChannel.totalBytesReceived;
    const throughput = this.perfMonitor.computeThroughput(totalBytes);

    return {
      iceState: conn.iceState,
      rtcState: conn.rtcState,
      controlChannelState: conn.controlChannelState,
      mediaChannelState: conn.mediaChannelState,
      selectedCandidateType: net.selectedCandidateType,
      rttMs: net.rttMs,
      bytesSent: this.chunkScheduler.totalBytesSent,
      bytesReceived: this.mediaChannel.totalBytesReceived,
      throughputBytesPerSec: throughput,
      bufferedAmount: this.mediaChannel.bufferedAmount,
      peakBufferedAmount: this.flowController.peakBufferedAmount,
      activeInboundRequests: this.rangeManager.activeInboundCount,
      activeOutboundRequests: this.rangeManager.activeOutboundCount,
      thumbnailCacheEntries: this.thumbnailCache.size,
      thumbnailCacheBytes: this.thumbnailCache.currentBytes,
      lastIndexingDurationMs: this.lastIndexingDurationMs,
      playbackStatus: this.playback.videoPlayback.getSnapshot().status,
      errorCount: this.rangeManager.stats.errorCount,
      cancelCount: this.rangeManager.stats.cancelCount,
    };
  }

  private cleanupMediaState(): void {
    this.indexAbortController?.abort();
    this.rangeManager.cancelAll();
    this.thumbnailScheduler.cancelAll();
    this.thumbnailCache.clear();
    this.remoteLibrary.invalidate();
    this.casting.destroy();
    this.playback.destroy();
    this.urlRegistry.revokeAll();
  }

  async destroy(): Promise<void> {
    this.cleanupMediaState();
    this.controlChannel.destroy();
    this.mediaChannel.destroy();
    await this.session.terminateRoom();
    this.session.destroy();
  }
}
