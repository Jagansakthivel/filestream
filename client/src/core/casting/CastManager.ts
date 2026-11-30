import type {
  MediaControlMessage,
  MediaItem,
} from "@filestream/protocol/media";
import { TypedEventEmitter } from "../../utils/events.js";
import type { MediaRegistry } from "../media/MediaRegistry.js";
import { isImageMime, isVideoMime } from "../media/MediaMetadata.js";
import type { RemoteLibrary } from "../media/RemoteLibrary.js";
import type { LoadedImage } from "../playback/ImageViewer.js";
import type { PlaybackEngine } from "../playback/PlaybackEngine.js";
import type { ControlChannel } from "../transport/ControlChannel.js";
import {
  CastDiagnosticsTracker,
  type CastDiagnosticsSnapshot,
} from "./CastDiagnostics.js";
import {
  CommandOrderingGuard,
  generateCastSessionId,
} from "./CastProtocol.js";
import { CastSession } from "./CastSession.js";
import type {
  CastIntent,
  CastSessionSnapshot,
  IncomingCastRequest,
  OwnershipRoute,
  RemotePlaybackSnapshot,
} from "./CastState.js";
import {
  DEFAULT_HANDOFF_TIMEOUTS,
  PlaybackHandoff,
  type HandoffTimeoutConfig,
} from "./PlaybackHandoff.js";
import {
  RemotePlaybackController,
  type PlaybackControlTarget,
} from "./RemotePlaybackController.js";

export interface CastManagerDeps {
  getLocalDeviceId: () => string;
  getRemotePeerId: () => string | null;
  isPeerApproved: () => boolean;
  controlChannel: ControlChannel;
  localRegistry: MediaRegistry;
  remoteLibrary: RemoteLibrary;
  playback: PlaybackEngine;
  getTransportBytes: () => number;
  handoffTimeouts?: HandoffTimeoutConfig;
}

export type CastManagerEvents = {
  stateChange: CastSessionSnapshot;
  incomingRequest: IncomingCastRequest;
  photoLoaded: LoadedImage;
  remoteState: RemotePlaybackSnapshot;
  error: Error;
};

/**
 * Orchestrates cross-device media casting, two-phase playback handoff,
 * ownership routing, remote playback control, and cast diagnostics.
 */
export class CastManager extends TypedEventEmitter<CastManagerEvents> {
  private session: CastSession | null = null;
  private generationCounter = 0;
  private autoAcceptEnabled = false;
  private pendingIncoming: IncomingCastRequest | null = null;
  private remotePlayback: RemotePlaybackSnapshot | null = null;
  private lastError: string | null = null;
  private prepAbortController: AbortController | null = null;
  private receiverStateUnsub: (() => void) | null = null;
  private receiverVideoMountRequired = false;
  private receiverVideoSessionId: string | null = null;
  private commitAckTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly orderingGuard = new CommandOrderingGuard();
  private readonly diagnostics = new CastDiagnosticsTracker();
  private readonly handoff: PlaybackHandoff;
  private readonly remoteController: RemotePlaybackController;
  private readonly controlTarget: PlaybackControlTarget;

  constructor(private readonly deps: CastManagerDeps) {
    super();
    this.handoff = new PlaybackHandoff(
      deps.handoffTimeouts ?? DEFAULT_HANDOFF_TIMEOUTS
    );
    this.remoteController = new RemotePlaybackController(
      deps.controlChannel,
      this.diagnostics
    );
    this.controlTarget = {
      getStateSnapshot: () => this.deps.playback.getStateSnapshot(),
      play: () => this.deps.playback.playActive(),
      pause: () => this.deps.playback.pauseActive(),
      seek: (pos) => this.deps.playback.seekActive(pos),
      setPlaybackRate: (rate) => this.deps.playback.setPlaybackRate(rate),
      setVolume: (vol) => this.deps.playback.setVolume(vol),
      setMuted: (muted) => this.deps.playback.setMuted(muted),
    };
  }

  /** Production UI mounts a dedicated receiver video before opening media. */
  setReceiverVideoMountRequired(required: boolean): void {
    this.receiverVideoMountRequired = required;
  }

  bindReceiverVideo(sessionId: string, video: HTMLVideoElement): void {
    if (this.session?.role !== "receiver" ||
        this.session.castSessionId !== sessionId ||
        this.session.state !== "preparing") return;
    if (this.receiverVideoSessionId === sessionId &&
        this.deps.playback.getVideoElement() === video) return;
    this.deps.playback.stopActive();
    this.deps.playback.bindVideoElement(video);
    this.receiverVideoSessionId = sessionId;
  }

  private async waitForReceiverVideo(sessionId: string, signal: AbortSignal): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (!signal.aborted) {
      if (this.receiverVideoSessionId === sessionId &&
          this.deps.playback.getVideoElement()?.isConnected) return;
      if (Date.now() >= deadline) throw new Error("Receiving video player did not mount");
      await new Promise<void>(resolve => setTimeout(resolve, 25));
    }
    throw new DOMException("Aborted", "AbortError");
  }

  getAutoAcceptEnabled(): boolean {
    return this.autoAcceptEnabled;
  }

  setAutoAcceptForSession(enabled: boolean): void {
    this.autoAcceptEnabled = enabled;
    this.emitSnapshot();
  }

  getDiagnostics(): CastDiagnosticsSnapshot {
    return this.diagnostics.getSnapshot();
  }

  getSnapshot(): CastSessionSnapshot {
    return {
      castSessionId: this.session?.castSessionId ?? null,
      role: this.session?.role ?? "none",
      state: this.session?.state ?? "idle",
      media: this.session?.media ?? null,
      ownerDeviceId: this.session?.ownerDeviceId ?? null,
      ownershipRoute: this.session?.ownershipRoute ?? null,
      generation: this.session?.generation ?? this.generationCounter,
      lastSeq: this.session?.lastSeq ?? 0,
      requestedPositionSec: this.session?.requestedPositionSec ?? 0,
      actualPositionSec: this.session?.actualPositionSec ?? 0,
      autoplayBlocked: this.session?.autoplayBlocked ?? false,
      autoAcceptEnabled: this.autoAcceptEnabled,
      pendingIncoming: this.pendingIncoming,
      remotePlayback: this.remotePlayback,
      lastError: this.lastError,
    };
  }

  /**
   * Resolves media item & ownership route for a locally initiated cast.
   */
  resolveMediaOwnership(mediaId: string): {
    media: MediaItem;
    ownerDeviceId: string;
    ownershipRoute: OwnershipRoute;
  } | null {
    const local = this.deps.localRegistry.getEntry(mediaId)?.item ?? null;
    if (local) {
      return {
        media: local,
        ownerDeviceId: this.deps.getLocalDeviceId(),
        ownershipRoute: "local-owner",
      };
    }
    const remote = this.deps.remoteLibrary.getItem(mediaId);
    const remotePeerId = this.deps.getRemotePeerId();
    if (remote && remotePeerId) {
      return {
        media: remote,
        ownerDeviceId: remotePeerId,
        ownershipRoute: "remote-fetch",
      };
    }
    return null;
  }

  /**
   * Initiates a two-phase cast handoff from this device (controller) to the peer (receiver).
   * Preserves local source playback until destination confirms readiness and commits.
   */
  async castMedia(
    mediaId: string,
    opts: {
      startPositionSec?: number;
      playbackRate?: number;
      intent?: CastIntent;
    } = {}
  ): Promise<void> {
    if (!this.deps.isPeerApproved()) {
      throw new Error("Cannot cast: peer is not approved");
    }
    if (!this.deps.controlChannel.isOpen) {
      throw new Error("Cannot cast: control channel is not open");
    }

    const resolved = this.resolveMediaOwnership(mediaId);
    if (!resolved) {
      throw new Error(`Cannot cast: media ${mediaId} is not shared`);
    }

    const mediaKind = isImageMime(resolved.media.mimeType)
      ? "image"
      : isVideoMime(resolved.media.mimeType)
      ? "video"
      : null;
    if (!mediaKind) {
      throw new Error(`Unsupported media type: ${resolved.media.mimeType}`);
    }

    // If an active cast session exists, end it cleanly before switching media
    if (
      this.session &&
      this.session.state !== "idle" &&
      this.session.state !== "ended" &&
      this.session.state !== "declined" &&
      this.session.state !== "error"
    ) {
      this.stopCasting("Superseded by new cast request");
    }

    this.generationCounter += 1;
    const castSessionId = generateCastSessionId();
    const startPositionSec = Math.max(
      0,
      opts.startPositionSec ??
        (mediaKind === "video" &&
        this.deps.playback.currentMediaId === mediaId
          ? this.deps.playback.getStateSnapshot().positionSec
          : 0)
    );
    const playbackRate = opts.playbackRate ?? 1;
    const intent: CastIntent =
      opts.intent ?? (mediaKind === "image" ? "view" : "play");

    const session = new CastSession(
      {
        castSessionId,
        role: "controller",
        media: resolved.media,
        ownerDeviceId: resolved.ownerDeviceId,
        ownershipRoute: resolved.ownershipRoute,
        generation: this.generationCounter,
        requestedPositionSec: startPositionSec,
        playbackRate,
        intent,
      },
      "awaiting-approval"
    );

    this.session = session;
    this.remotePlayback = null;
    this.lastError = null;
    this.pendingIncoming = null;

    this.diagnostics.beginRequest(
      castSessionId,
      startPositionSec,
      this.deps.getTransportBytes()
    );

    this.handoff.beginRequest(castSessionId, (phase) => {
      if (this.session?.castSessionId !== castSessionId) return;
      this.diagnostics.recordFailedCommand();
      this.lastError = `Cast ${phase} timed out`;
      this.session.state = "error";
      this.session.lastError = this.lastError;
      this.deps.controlChannel.send({
        v: 1,
        type: "playback:cast-cancel",
        castSessionId,
        mediaId,
        seq: session.nextSeq(),
        generation: session.generation,
        reason: this.lastError,
      });
      this.emit("error", new Error(this.lastError));
      this.emitSnapshot();
    });

    const seq = session.nextSeq();
    const sent = this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-request",
      castSessionId,
      mediaId,
      ownerDeviceId: resolved.ownerDeviceId,
      mediaKind,
      startPositionSec,
      playbackRate,
      intent,
      seq,
      generation: session.generation,
    });

    if (!sent) {
      this.handoff.rollback(castSessionId);
      this.session.state = "error";
      this.lastError = "Failed to send cast request over control channel";
      this.emitSnapshot();
      throw new Error(this.lastError);
    }

    this.emitSnapshot();
  }

  /**
   * Destination accepts the pending incoming cast request, opens media,
   * prepares playback/seeking, and sends `playback:cast-ready`.
   */
  async acceptIncomingCast(castSessionId?: string): Promise<void> {
    const req = this.pendingIncoming;
    if (!req) {
      throw new Error("No pending incoming cast request");
    }
    if (castSessionId && req.castSessionId !== castSessionId) {
      throw new Error("Cast session ID mismatch");
    }
    if (!this.deps.isPeerApproved() || !this.deps.controlChannel.isOpen) {
      throw new Error("Peer not approved or control channel closed");
    }

    const media = this.resolveIncomingMediaItem(req);
    if (!media) {
      this.sendCastFailed(
        req.castSessionId,
        req.mediaId,
        req.generation,
        "NOT_FOUND",
        "Requested media is not shared or no longer available"
      );
      this.pendingIncoming = null;
      this.emitSnapshot();
      throw new Error("Requested media is not shared");
    }

    this.generationCounter = Math.max(this.generationCounter + 1, req.generation);
    const session = new CastSession(
      {
        castSessionId: req.castSessionId,
        role: "receiver",
        media,
        ownerDeviceId: req.ownerDeviceId,
        ownershipRoute: req.ownershipRoute,
        generation: req.generation,
        requestedPositionSec: req.startPositionSec,
        playbackRate: req.playbackRate,
        intent: req.intent,
      },
      "preparing"
    );
    session.recordInboundSeq(req.seq);

    this.session = session;
    this.pendingIncoming = null;
    this.lastError = null;
    this.handoff.beginDestinationPrep(session.castSessionId);
    this.diagnostics.beginDestinationPrep(
      session.castSessionId,
      req.startPositionSec,
      this.deps.getTransportBytes()
    );

    this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-accepted",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      seq: session.nextSeq(),
      generation: session.generation,
    });

    this.emitSnapshot();

    await this.prepareDestinationMedia(session);
  }

  declineIncomingCast(
    castSessionId?: string,
    reason = "Declined by destination user"
  ): void {
    const req = this.pendingIncoming;
    if (!req) return;
    if (castSessionId && req.castSessionId !== castSessionId) return;

    this.pendingIncoming = null;
    this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-declined",
      castSessionId: req.castSessionId,
      mediaId: req.mediaId,
      seq: req.seq + 1,
      generation: req.generation,
      reason,
    });
    this.emitSnapshot();
  }

  cancelHandoff(reason = "Cancelled by user"): void {
    const s = this.session;
    if (!s) return;
    if (
      s.state === "active" ||
      s.state === "paused" ||
      s.state === "ended" ||
      s.state === "idle"
    ) {
      return;
    }

    this.abortDestinationPrep();
    this.handoff.rollback(s.castSessionId);
    this.diagnostics.recordCancelledSession();
    s.state = "ended";
    this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-cancel",
      castSessionId: s.castSessionId,
      mediaId: s.media.id,
      seq: s.nextSeq(),
      generation: s.generation,
      reason,
    });
    this.cleanupReceiverState();
    this.emitSnapshot();
  }

  stopCasting(reason = "Stopped by user"): void {
    const s = this.session;
    if (!s) return;
    this.abortDestinationPrep();
    this.handoff.rollback(s.castSessionId);

    if (s.state !== "ended" && s.state !== "declined" && s.state !== "error") {
      this.deps.controlChannel.send({
        v: 1,
        type: "playback:cast-ended",
        castSessionId: s.castSessionId,
        mediaId: s.media.id,
        seq: s.nextSeq(),
        generation: s.generation,
        reason,
      });
    }

    if (s.role === "receiver") {
      this.deps.playback.stopActive();
    }
    this.cleanupReceiverState();
    s.state = "ended";
    this.remotePlayback = null;
    this.emitSnapshot();
  }

  remotePlay(positionSec?: number): boolean {
    if (!this.canSendRemoteControl()) return false;
    return this.remoteController.sendPlay(this.session!, positionSec);
  }

  remotePause(positionSec?: number): boolean {
    if (!this.canSendRemoteControl()) return false;
    return this.remoteController.sendPause(this.session!, positionSec);
  }

  remoteSeek(positionSec: number): boolean {
    if (!this.canSendRemoteControl()) return false;
    this.session!.requestedPositionSec = Math.max(0, positionSec);
    return this.remoteController.sendSeek(this.session!, positionSec);
  }

  remoteSetPlaybackRate(playbackRate: number): boolean {
    if (!this.canSendRemoteControl()) return false;
    return this.remoteController.sendVolume(this.session!, { playbackRate });
  }

  remoteSetVolume(volume: number): boolean {
    if (!this.canSendRemoteControl()) return false;
    return this.remoteController.sendVolume(this.session!, {
      volume: Math.min(1, Math.max(0, volume)),
    });
  }

  remoteSetMuted(muted: boolean): boolean {
    if (!this.canSendRemoteControl()) return false;
    return this.remoteController.sendVolume(this.session!, { muted });
  }

  async nextPhoto(): Promise<boolean> {
    return this.stepPhoto(1);
  }

  async prevPhoto(): Promise<boolean> {
    return this.stepPhoto(-1);
  }

  private async stepPhoto(delta: 1 | -1): Promise<boolean> {
    if (!this.session || this.session.role !== "controller") return false;
    const allImages = [
      ...this.deps.localRegistry.listAll(),
      ...this.deps.remoteLibrary.query({ filter: "image" }),
    ].filter((m) => isImageMime(m.mimeType));

    // Deduplicate by ID preserving order
    const seen = new Set<string>();
    const unique: MediaItem[] = [];
    for (const item of allImages) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        unique.push(item);
      }
    }
    if (unique.length === 0) return false;
    const idx = unique.findIndex((m) => m.id === this.session?.media.id);
    const nextIdx =
      idx === -1 ? 0 : (idx + delta + unique.length) % unique.length;
    const target = unique[nextIdx]!;
    await this.castMedia(target.id, { intent: "view" });
    return true;
  }

  handleControlMessage(msg: MediaControlMessage): void {
    if (!msg.type.startsWith("playback:")) return;

    if (!this.deps.isPeerApproved()) {
      this.diagnostics.recordFailedCommand();
      return;
    }

    switch (msg.type) {
      case "playback:cast-request":
        this.onInboundCastRequest(msg);
        break;
      case "playback:cast-accepted":
        this.onInboundCastAccepted(msg);
        break;
      case "playback:cast-declined":
        this.onInboundCastDeclined(msg);
        break;
      case "playback:cast-ready":
        this.onInboundCastReady(msg);
        break;
      case "playback:cast-commit":
        this.onInboundCastCommit(msg);
        break;
      case "playback:cast-failed":
        this.onInboundCastFailed(msg);
        break;
      case "playback:cast-cancel":
        this.onInboundCastCancel(msg);
        break;
      case "playback:cast-ended":
        this.onInboundCastEnded(msg);
        break;
      case "playback:play":
      case "playback:pause":
      case "playback:seek":
      case "playback:volume":
        this.onInboundPlaybackCommand(msg);
        break;
      case "playback:state":
        this.onInboundPlaybackState(msg);
        break;
      case "playback:ack":
        if (
          this.session &&
          msg.castSessionId === this.session.castSessionId &&
          msg.generation === this.session.generation
        ) {
          this.remoteController.handleAck(msg.ackedSeq);
        }
        break;
    }
  }

  handleMediaUnshared(mediaIds: string[]): void {
    if (
      this.pendingIncoming &&
      mediaIds.includes(this.pendingIncoming.mediaId)
    ) {
      this.declineIncomingCast(
        this.pendingIncoming.castSessionId,
        "Media unshared"
      );
    }
    if (this.session && mediaIds.includes(this.session.media.id)) {
      this.stopCasting("Media unshared");
    }
  }

  handleSignalingReconnecting(): void {
    if (
      this.session &&
      (this.session.state === "active" || this.session.state === "paused")
    ) {
      this.diagnostics.recordReconnection();
      this.session.state = "recovering";
      this.emitSnapshot();
    }
  }

  handleSignalingReconnected(): void {
    if (this.session && this.session.state === "recovering") {
      this.session.state = this.session.autoplayBlocked ? "paused" : "active";
      if (this.session.role === "receiver") {
        this.remoteController.broadcastAuthoritativeState(
          this.session,
          this.controlTarget,
          true
        );
      }
      this.emitSnapshot();
    }
  }

  handlePeerDisconnected(): void {
    this.abortDestinationPrep();
    if (this.session) {
      this.handoff.rollback(this.session.castSessionId);
      if (this.session.role === "receiver") {
        this.deps.playback.stopActive();
      }
      this.cleanupReceiverState();
      this.session.state = "ended";
    }
    this.pendingIncoming = null;
    this.remotePlayback = null;
    this.emitSnapshot();
  }

  handleDataChannelClosed(): void {
    if (!this.session) return;
    if (
      this.session.state === "awaiting-approval" ||
      this.session.state === "preparing" ||
      this.session.state === "committing"
    ) {
      this.abortDestinationPrep();
      this.handoff.rollback(this.session.castSessionId);
      this.session.state = "error";
      this.lastError = "DataChannel closed during cast handoff";
      this.emitSnapshot();
    } else if (
      this.session.state === "active" ||
      this.session.state === "paused"
    ) {
      this.session.state = "recovering";
      this.diagnostics.recordReconnection();
      this.emitSnapshot();
    }
  }

  private onInboundCastRequest(
    msg: Extract<MediaControlMessage, { type: "playback:cast-request" }>
  ): void {
    if (this.orderingGuard.check(msg.castSessionId, msg.seq) !== "accept") {
      this.diagnostics.recordFailedCommand();
      return;
    }

    // Duplicate cast session check
    if (this.session?.castSessionId === msg.castSessionId) {
      this.diagnostics.recordFailedCommand();
      return;
    }

    // Simultaneous cast request tie-breaker when we are also awaiting approval
    if (this.session && this.session.state === "awaiting-approval") {
      const localId = this.deps.getLocalDeviceId();
      const remoteId = this.deps.getRemotePeerId() ?? "";
      if (localId < remoteId) {
        // Local device wins tie-breaker; reject incoming competing request
        this.sendCastFailed(
          msg.castSessionId,
          msg.mediaId,
          msg.generation,
          "CANCELLED",
          "Simultaneous cast request resolved in favor of peer"
        );
        return;
      }
      // Yield local request in favor of peer
      this.handoff.rollback(this.session.castSessionId);
      this.session = null;
    }

    // Verify media is actually shared on either localRegistry (Case A) or remoteLibrary (Case B)
    const ownership = this.resolveInboundOwnership(msg.mediaId);
    if (!ownership) {
      this.diagnostics.recordFailedCommand();
      this.sendCastFailed(
        msg.castSessionId,
        msg.mediaId,
        msg.generation,
        "NOT_FOUND",
        "Media is not shared or authorized"
      );
      return;
    }

    const req: IncomingCastRequest = {
      castSessionId: msg.castSessionId,
      mediaId: msg.mediaId,
      ownerDeviceId: msg.ownerDeviceId,
      mediaKind: msg.mediaKind,
      startPositionSec: msg.startPositionSec,
      playbackRate: msg.playbackRate,
      intent: msg.intent,
      seq: msg.seq,
      generation: msg.generation,
      filename: ownership.media.filename,
      mimeType: ownership.media.mimeType,
      size: ownership.media.size,
      ownershipRoute: ownership.ownershipRoute,
    };

    this.pendingIncoming = req;
    this.emit("incomingRequest", req);
    this.emitSnapshot();

    if (this.autoAcceptEnabled) {
      void this.acceptIncomingCast(req.castSessionId).catch((err) => {
        this.emit(
          "error",
          err instanceof Error ? err : new Error(String(err))
        );
      });
    }
  }

  private onInboundCastAccepted(
    msg: Extract<MediaControlMessage, { type: "playback:cast-accepted" }>
  ): void {
    const s = this.session;
    if (
      !s ||
      s.role !== "controller" ||
      s.castSessionId !== msg.castSessionId ||
      s.generation !== msg.generation
    ) {
      return;
    }
    if (this.orderingGuard.check(msg.castSessionId, msg.seq) !== "accept") {
      return;
    }
    if (
      !this.handoff.markAccepted(s.castSessionId, (phase) => {
        if (this.session?.castSessionId !== s.castSessionId) return;
        this.diagnostics.recordFailedCommand();
        this.lastError = `Cast ${phase} timed out`;
        s.state = "error";
        this.emit("error", new Error(this.lastError));
        this.emitSnapshot();
      })
    ) {
      return;
    }

    this.diagnostics.recordAccepted();
    s.recordInboundSeq(msg.seq);
    s.state = "preparing";
    this.emitSnapshot();
  }

  private onInboundCastDeclined(
    msg: Extract<MediaControlMessage, { type: "playback:cast-declined" }>
  ): void {
    const s = this.session;
    if (
      !s ||
      s.role !== "controller" ||
      s.castSessionId !== msg.castSessionId ||
      s.generation !== msg.generation
    ) {
      return;
    }
    this.handoff.rollback(s.castSessionId);
    s.state = "declined";
    s.lastError = msg.reason ?? "Cast declined by destination";
    this.lastError = s.lastError;
    // Source playback is intentionally NOT interrupted on decline
    this.emitSnapshot();
  }

  private onInboundCastReady(
    msg: Extract<MediaControlMessage, { type: "playback:cast-ready" }>
  ): void {
    const s = this.session;
    if (
      !s ||
      s.role !== "controller" ||
      s.castSessionId !== msg.castSessionId ||
      s.generation !== msg.generation
    ) {
      return;
    }
    if (this.orderingGuard.check(msg.castSessionId, msg.seq) !== "accept") {
      return;
    }
    if (!this.handoff.markReady(s.castSessionId)) {
      return;
    }

    s.recordInboundSeq(msg.seq);
    s.actualPositionSec = msg.actualPositionSec;
    s.autoplayBlocked = msg.autoplayBlocked;
    s.state = "committing";
    this.emitSnapshot();

    // Phase 2 Commit: send commit first, wait for destination playback:state acknowledgement
    // before pausing local source playback.
    const commitSent = this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-commit",
      castSessionId: s.castSessionId,
      mediaId: s.media.id,
      seq: s.nextSeq(),
      generation: s.generation,
    });

    if (!commitSent) {
      this.handoff.rollback(s.castSessionId);
      s.state = "error";
      this.lastError = "Failed to send cast commit";
      this.emitSnapshot();
      return;
    }

    this.diagnostics.recordDestinationReady(
      msg.actualPositionSec,
      this.deps.getTransportBytes(),
      msg.bytesTransferred
    );

    this.clearCommitAckTimer();
    const expectedSessionId = s.castSessionId;
    const expectedGeneration = s.generation;
    this.commitAckTimer = setTimeout(() => {
      this.commitAckTimer = null;
      const cur = this.session;
      if (
        !cur ||
        cur.castSessionId !== expectedSessionId ||
        cur.generation !== expectedGeneration ||
        cur.state !== "committing"
      ) {
        return;
      }
      this.handoff.rollback(cur.castSessionId);
      this.diagnostics.recordFailedCommand();
      cur.state = "error";
      cur.lastError = "Destination did not acknowledge cast commit";
      this.lastError = cur.lastError;
      this.emit("error", new Error(this.lastError));
      this.emitSnapshot();
    }, 5_000);
  }

  private onInboundCastCommit(
    msg: Extract<MediaControlMessage, { type: "playback:cast-commit" }>
  ): void {
    const s = this.session;
    if (
      !s ||
      s.role !== "receiver" ||
      s.castSessionId !== msg.castSessionId ||
      s.generation !== msg.generation
    ) {
      return;
    }
    if (this.orderingGuard.check(msg.castSessionId, msg.seq) !== "accept") {
      return;
    }
    if (!this.handoff.commit(s.castSessionId)) {
      return;
    }

    s.recordInboundSeq(msg.seq);
    this.diagnostics.recordHandoffCommitted(
      this.deps.playback.getStateSnapshot().positionSec
    );
    s.state =
      s.autoplayBlocked || s.intent === "pause" ? "paused" : "active";
    this.attachReceiverStateListeners(s);
    this.remoteController.broadcastAuthoritativeState(
      s,
      this.controlTarget,
      true
    );
    this.emitSnapshot();
  }

  private onInboundCastFailed(
    msg: Extract<MediaControlMessage, { type: "playback:cast-failed" }>
  ): void {
    const s = this.session;
    if (
      !s ||
      s.castSessionId !== msg.castSessionId ||
      s.generation !== msg.generation
    ) {
      return;
    }
    this.abortDestinationPrep();
    this.handoff.rollback(s.castSessionId);
    this.diagnostics.recordFailedCommand();
    s.state = "error";
    s.lastError = `${msg.code}: ${msg.reason}`;
    this.lastError = s.lastError;
    this.cleanupReceiverState();
    this.emit("error", new Error(s.lastError));
    this.emitSnapshot();
  }

  private onInboundCastCancel(
    msg: Extract<MediaControlMessage, { type: "playback:cast-cancel" }>
  ): void {
    if (this.pendingIncoming?.castSessionId === msg.castSessionId) {
      this.pendingIncoming = null;
      this.emitSnapshot();
      return;
    }
    const s = this.session;
    if (!s || s.castSessionId !== msg.castSessionId) return;
    this.abortDestinationPrep();
    this.handoff.rollback(s.castSessionId);
    this.diagnostics.recordCancelledSession();
    if (s.role === "receiver") {
      this.deps.playback.stopActive();
    }
    this.cleanupReceiverState();
    s.state = "ended";
    s.lastError = msg.reason ?? "Cancelled";
    this.emitSnapshot();
  }

  private onInboundCastEnded(
    msg: Extract<MediaControlMessage, { type: "playback:cast-ended" }>
  ): void {
    const s = this.session;
    if (!s || s.castSessionId !== msg.castSessionId) return;
    this.abortDestinationPrep();
    this.handoff.rollback(s.castSessionId);
    if (s.role === "receiver") {
      this.deps.playback.stopActive();
    }
    this.cleanupReceiverState();
    s.state = "ended";
    this.remotePlayback = null;
    this.emitSnapshot();
  }

  private onInboundPlaybackCommand(
    msg: Extract<
      MediaControlMessage,
      {
        type:
          | "playback:play"
          | "playback:pause"
          | "playback:seek"
          | "playback:volume";
      }
    >
  ): void {
    const s = this.session;
    if (!s || s.role !== "receiver") {
      this.diagnostics.recordFailedCommand();
      return;
    }
    if (msg.castSessionId && msg.castSessionId !== s.castSessionId) {
      this.diagnostics.recordFailedCommand();
      return;
    }
    if (msg.generation !== undefined && msg.generation !== s.generation) {
      this.diagnostics.recordFailedCommand();
      return;
    }
    if (msg.seq !== undefined) {
      const check = this.orderingGuard.check(s.castSessionId, msg.seq);
      if (check === "duplicate") {
        // Idempotent duplicate: re-ack without re-executing
        this.remoteController.sendAck(s, msg.seq, msg.type, true, "idempotent");
        return;
      }
      if (check === "stale") {
        this.diagnostics.recordFailedCommand();
        return;
      }
      s.recordInboundSeq(msg.seq);
    }

    void this.remoteController
      .applyInboundCommand(s, msg, this.controlTarget)
      .then(() => this.emitSnapshot())
      .catch((err) => {
        this.diagnostics.recordFailedCommand();
        this.emit(
          "error",
          err instanceof Error ? err : new Error(String(err))
        );
      });
  }

  private onInboundPlaybackState(
    msg: Extract<MediaControlMessage, { type: "playback:state" }>
  ): void {
    const s = this.session;
    if (!s || s.role !== "controller") return;
    if (msg.castSessionId && msg.castSessionId !== s.castSessionId) return;
    if (msg.generation !== undefined && msg.generation !== s.generation) return;
    if (msg.seq !== undefined) {
      if (this.orderingGuard.check(s.castSessionId, msg.seq) !== "accept") {
        return;
      }
      s.recordInboundSeq(msg.seq);
    }

    s.actualPositionSec = msg.positionSec;
    s.autoplayBlocked = msg.autoplayBlocked ?? false;

    if (s.state === "committing") {
      this.clearCommitAckTimer();
      if (msg.state === "error") {
        this.handoff.rollback(s.castSessionId);
        this.diagnostics.recordFailedCommand();
        s.state = "error";
        s.lastError = "Destination playback failed during commit";
        this.lastError = s.lastError;
        this.emit("error", new Error(this.lastError));
        this.emitSnapshot();
        return;
      }
      this.handoff.commit(s.castSessionId);
      this.diagnostics.recordHandoffCommitted(msg.positionSec);
      // Pause local source playback only after destination acknowledges active/paused state
      if (this.deps.playback.currentMediaId === s.media.id) {
        this.deps.playback.pauseActive();
      }
    }

    if (msg.state === "playing") s.state = "active";
    else if (msg.state === "paused") s.state = "paused";
    else if (msg.state === "buffering") s.state = "buffering";
    else if (msg.state === "error") s.state = "error";

    this.diagnostics.updateActualPosition(msg.positionSec);
    this.remotePlayback = this.remoteController.toRemoteSnapshot(msg);
    this.emit("remoteState", this.remotePlayback);
    this.emitSnapshot();
  }

  private async prepareDestinationMedia(session: CastSession): Promise<void> {
    this.abortDestinationPrep();
    const ac = new AbortController();
    this.prepAbortController = ac;
    const bytesBefore = this.deps.getTransportBytes();

    try {
      if (this.receiverVideoMountRequired && isVideoMime(session.media.mimeType)) {
        await this.waitForReceiverVideo(session.castSessionId, ac.signal);
      }
      if (ac.signal.aborted) return;
      const result = await this.deps.playback.openMedia(
        session.media,
        undefined,
        true
      );
      if (
        ac.signal.aborted ||
        this.session?.castSessionId !== session.castSessionId
      ) {
        return;
      }

      if (result.kind === "image") {
        this.diagnostics.recordFirstDecodedFrame();
        const bytesUsed = Math.max(
          0,
          this.deps.getTransportBytes() - bytesBefore
        );
        this.diagnostics.recordDestinationReady(
          0,
          this.deps.getTransportBytes(),
          bytesUsed
        );
        this.handoff.markReady(session.castSessionId);
        session.state = "ready";
        session.actualPositionSec = 0;
        this.emit("photoLoaded", result.image);
        this.deps.controlChannel.send({
          v: 1,
          type: "playback:cast-ready",
          castSessionId: session.castSessionId,
          mediaId: session.media.id,
          seq: session.nextSeq(),
          generation: session.generation,
          actualPositionSec: 0,
          durationSec: null,
          playbackRate: 1,
          state: "ready",
          autoplayBlocked: false,
          bytesTransferred: bytesUsed,
        });
        this.emitSnapshot();
        return;
      }

      // Video: wait until metadata + initial frame are ready, then seek if needed
      await this.waitForVideoReady(ac.signal);
      if (ac.signal.aborted) return;

      if (session.requestedPositionSec > 0.05) {
        session.state = "buffering";
        this.emitSnapshot();
        this.deps.playback.seekActive(session.requestedPositionSec);
        await this.waitForVideoSeeked(
          session.requestedPositionSec,
          ac.signal
        );
        if (ac.signal.aborted) return;
      }

      this.deps.playback.setPlaybackRate(session.playbackRate);
      let autoplayBlocked = false;
      if (session.intent === "play") {
        const playRes = await this.deps.playback.playActive();
        autoplayBlocked = playRes.autoplayBlocked;
      } else {
        this.deps.playback.pauseActive();
      }
      if (ac.signal.aborted) return;

      this.diagnostics.recordFirstDecodedFrame();
      const snap = this.deps.playback.getStateSnapshot();
      const bytesUsed = Math.max(
        0,
        this.deps.getTransportBytes() - bytesBefore
      );
      this.diagnostics.recordDestinationReady(
        snap.positionSec,
        this.deps.getTransportBytes(),
        bytesUsed
      );

      this.handoff.markReady(session.castSessionId);
      session.state = "ready";
      session.actualPositionSec = snap.positionSec;
      session.autoplayBlocked = autoplayBlocked;

      this.deps.controlChannel.send({
        v: 1,
        type: "playback:cast-ready",
        castSessionId: session.castSessionId,
        mediaId: session.media.id,
        seq: session.nextSeq(),
        generation: session.generation,
        actualPositionSec: snap.positionSec,
        durationSec: snap.durationSec,
        playbackRate: snap.playbackRate,
        state:
          autoplayBlocked || session.intent === "pause"
            ? "paused"
            : "playing",
        autoplayBlocked,
        bytesTransferred: bytesUsed,
      });
      this.emitSnapshot();
    } catch (err) {
      if (ac.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      this.diagnostics.recordFailedCommand();
      this.handoff.rollback(session.castSessionId);
      session.state = "error";
      session.lastError = message;
      this.lastError = message;
      this.deps.playback.stopActive();
      this.sendCastFailed(
        session.castSessionId,
        session.media.id,
        session.generation,
        "DECODE_ERROR",
        message
      );
      this.emit("error", err instanceof Error ? err : new Error(message));
      this.emitSnapshot();
    }
  }

  private waitForVideoReady(signal: AbortSignal): Promise<void> {
    const videoEl = this.deps.playback.getVideoElement();
    if (!videoEl) {
      return this.receiverVideoMountRequired
        ? Promise.reject(new Error("Receiving video player is missing"))
        : Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + 20_000;
      const check = () => {
        if (signal.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        const playback = this.deps.playback;
        const failure = playback.activeMode === "video-progressive"
          ? playback.progressivePlayback.getSnapshot().error
          : playback.activeMode === "video-blob"
            ? playback.videoPlayback.getSnapshot().error : null;
        if (failure || videoEl.error) {
          reject(new Error(failure || videoEl.error?.message ||
            `Destination video failed to decode (code ${videoEl.error?.code})`));
        } else if (videoEl.readyState >= 2) {
          resolve();
        } else if (Date.now() >= deadline) {
          reject(new Error("Destination video did not decode a frame in time"));
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });
  }

  private waitForVideoSeeked(
    targetSec: number,
    signal: AbortSignal
  ): Promise<void> {
    const videoEl = this.deps.playback.getVideoElement();
    if (!videoEl) return Promise.resolve();
    if (
      Math.abs(videoEl.currentTime - targetSec) < 2.0 &&
      videoEl.readyState >= 2
    ) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, 15_000);
      const cleanup = () => {
        clearTimeout(timer);
        videoEl.removeEventListener("seeked", onSeeked);
        videoEl.removeEventListener("canplay", onSeeked);
        signal.removeEventListener("abort", onAbort);
      };
      const onSeeked = () => {
        if (Math.abs(videoEl.currentTime - targetSec) < 3.0) {
          cleanup();
          resolve();
        }
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Aborted", "AbortError"));
      };
      videoEl.addEventListener("seeked", onSeeked);
      videoEl.addEventListener("canplay", onSeeked);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private attachReceiverStateListeners(session: CastSession): void {
    this.cleanupReceiverState();
    const videoEl = this.deps.playback.getVideoElement();
    if (!videoEl) return;

    const onDiscrete = () => {
      if (this.remoteController.isApplyingRemoteCommand) return;
      if (this.session?.castSessionId !== session.castSessionId) return;
      const snap = this.controlTarget.getStateSnapshot();
      session.state = snap.state === "playing" ? "active" : "paused";
      this.remoteController.broadcastAuthoritativeState(
        session,
        this.controlTarget,
        true
      );
      this.emitSnapshot();
    };
    const onTimeUpdate = () => {
      if (this.remoteController.isApplyingRemoteCommand) return;
      if (this.session?.castSessionId !== session.castSessionId) return;
      this.remoteController.broadcastAuthoritativeState(
        session,
        this.controlTarget,
        false
      );
    };

    videoEl.addEventListener("play", onDiscrete);
    videoEl.addEventListener("playing", onDiscrete);
    videoEl.addEventListener("pause", onDiscrete);
    videoEl.addEventListener("seeked", onDiscrete);
    videoEl.addEventListener("ended", onDiscrete);
    videoEl.addEventListener("timeupdate", onTimeUpdate);

    this.receiverStateUnsub = () => {
      videoEl.removeEventListener("play", onDiscrete);
      videoEl.removeEventListener("playing", onDiscrete);
      videoEl.removeEventListener("pause", onDiscrete);
      videoEl.removeEventListener("seeked", onDiscrete);
      videoEl.removeEventListener("ended", onDiscrete);
      videoEl.removeEventListener("timeupdate", onTimeUpdate);
    };
  }

  private clearCommitAckTimer(): void {
    if (this.commitAckTimer !== null) {
      clearTimeout(this.commitAckTimer);
      this.commitAckTimer = null;
    }
  }

  private cleanupReceiverState(): void {
    this.clearCommitAckTimer();
    this.receiverStateUnsub?.();
    this.receiverStateUnsub = null;
    this.remoteController.reset();
  }

  private abortDestinationPrep(): void {
    this.prepAbortController?.abort();
    this.prepAbortController = null;
  }

  private resolveInboundOwnership(mediaId: string): {
    media: MediaItem;
    ownershipRoute: OwnershipRoute;
  } | null {
    // Case A: destination IS the local owner of this media
    const local = this.deps.localRegistry.getEntry(mediaId)?.item ?? null;
    if (local) {
      return { media: local, ownershipRoute: "local-owner" };
    }
    // Case B: peer owns this media, destination fetches via remote library
    const remote = this.deps.remoteLibrary.getItem(mediaId);
    if (remote) {
      return { media: remote, ownershipRoute: "remote-fetch" };
    }
    return null;
  }

  private resolveIncomingMediaItem(req: IncomingCastRequest): MediaItem | null {
    return (
      this.deps.localRegistry.getEntry(req.mediaId)?.item ??
      this.deps.remoteLibrary.getItem(req.mediaId) ??
      null
    );
  }

  private canSendRemoteControl(): boolean {
    if (!this.session || this.session.role !== "controller") return false;
    if (!this.deps.controlChannel.isOpen) return false;
    return (
      this.session.state === "active" ||
      this.session.state === "paused" ||
      this.session.state === "buffering" ||
      this.session.state === "ready"
    );
  }

  private sendCastFailed(
    castSessionId: string,
    mediaId: string,
    generation: number,
    code: Extract<
      MediaControlMessage,
      { type: "playback:cast-failed" }
    >["code"],
    reason: string
  ): void {
    this.deps.controlChannel.send({
      v: 1,
      type: "playback:cast-failed",
      castSessionId,
      mediaId,
      seq: 0,
      generation,
      code,
      reason: reason.slice(0, 256),
    });
  }

  private emitSnapshot(): void {
    this.emit("stateChange", this.getSnapshot());
  }

  destroy(): void {
    this.abortDestinationPrep();
    this.handoff.reset();
    this.cleanupReceiverState();
    this.orderingGuard.reset();
    this.session = null;
    this.pendingIncoming = null;
    this.remotePlayback = null;
    this.removeAllListeners();
  }
}
