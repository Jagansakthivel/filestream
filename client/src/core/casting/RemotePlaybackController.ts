import type { MediaControlMessage } from "@filestream/protocol/media";
import type { ControlChannel } from "../transport/ControlChannel.js";
import type { CastDiagnosticsTracker } from "./CastDiagnostics.js";
import type { CastSession } from "./CastSession.js";
import type { RemotePlaybackSnapshot } from "./CastState.js";

export interface PlaybackControlTarget {
  getStateSnapshot(): {
    mediaId: string | null;
    state: "playing" | "paused" | "buffering" | "ended" | "error" | "ready";
    positionSec: number;
    durationSec: number | null;
    playbackRate: number;
    volume: number;
    muted: boolean;
  };
  play(): Promise<{ autoplayBlocked: boolean }>;
  pause(): void;
  seek(positionSec: number): void;
  setPlaybackRate(rate: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
}

/**
 * Handles remote playback command dispatch (Controller) and authoritative
 * throttled state broadcasting + command acknowledgements (Receiver).
 */
export class RemotePlaybackController {
  private lastStateSentMs = 0;
  private lastSentStateKey = "";
  private stateThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private applyingRemoteCommand = false;
  private readonly pendingAcks = new Map<
    number,
    { type: string; sentAtMs: number }
  >();

  constructor(
    private readonly controlChannel: ControlChannel,
    private readonly diagnostics: CastDiagnosticsTracker,
    private readonly stateThrottleMs = 250
  ) {}

  get isApplyingRemoteCommand(): boolean {
    return this.applyingRemoteCommand;
  }

  get pendingAckCount(): number {
    return this.pendingAcks.size;
  }

  sendPlay(session: CastSession, positionSec?: number): boolean {
    const seq = session.nextSeq();
    this.pendingAcks.set(seq, {
      type: "playback:play",
      sentAtMs: performance.now(),
    });
    return this.controlChannel.send({
      v: 1,
      type: "playback:play",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      positionSec,
      playbackRate: session.playbackRate,
      seq,
      generation: session.generation,
    });
  }

  sendPause(session: CastSession, positionSec?: number): boolean {
    const seq = session.nextSeq();
    this.pendingAcks.set(seq, {
      type: "playback:pause",
      sentAtMs: performance.now(),
    });
    return this.controlChannel.send({
      v: 1,
      type: "playback:pause",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      positionSec,
      seq,
      generation: session.generation,
    });
  }

  sendSeek(session: CastSession, positionSec: number): boolean {
    const seq = session.nextSeq();
    this.pendingAcks.set(seq, {
      type: "playback:seek",
      sentAtMs: performance.now(),
    });
    return this.controlChannel.send({
      v: 1,
      type: "playback:seek",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      positionSec: Math.max(0, positionSec),
      seq,
      generation: session.generation,
    });
  }

  sendVolume(
    session: CastSession,
    opts: { volume?: number; muted?: boolean; playbackRate?: number }
  ): boolean {
    if (opts.playbackRate !== undefined) {
      session.playbackRate = opts.playbackRate;
    }
    const seq = session.nextSeq();
    this.pendingAcks.set(seq, {
      type: "playback:volume",
      sentAtMs: performance.now(),
    });
    return this.controlChannel.send({
      v: 1,
      type: "playback:volume",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      volume: opts.volume,
      muted: opts.muted,
      playbackRate: opts.playbackRate,
      seq,
      generation: session.generation,
    });
  }

  sendAck(
    session: CastSession,
    ackedSeq: number,
    ackedType: string,
    ok = true,
    message?: string
  ): void {
    this.diagnostics.recordAckSent();
    this.controlChannel.send({
      v: 1,
      type: "playback:ack",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      seq: session.nextSeq(),
      generation: session.generation,
      ackedSeq,
      ackedType,
      ok,
      message,
    });
  }

  handleAck(ackedSeq: number): void {
    if (this.pendingAcks.delete(ackedSeq)) {
      this.diagnostics.recordAckReceived();
    }
  }

  async applyInboundCommand(
    session: CastSession,
    msg: MediaControlMessage,
    target: PlaybackControlTarget
  ): Promise<void> {
    this.applyingRemoteCommand = true;
    try {
      if (msg.type === "playback:play") {
        if (msg.playbackRate !== undefined) {
          session.playbackRate = msg.playbackRate;
          target.setPlaybackRate(msg.playbackRate);
        }
        if (msg.positionSec !== undefined) {
          target.seek(msg.positionSec);
        }
        const res = await target.play();
        session.autoplayBlocked = res.autoplayBlocked;
        session.state = res.autoplayBlocked ? "paused" : "active";
        if (msg.seq !== undefined) {
          this.sendAck(
            session,
            msg.seq,
            msg.type,
            true,
            res.autoplayBlocked ? "autoplay-blocked" : undefined
          );
        }
        this.broadcastAuthoritativeState(session, target, true);
        return;
      }

      if (msg.type === "playback:pause") {
        target.pause();
        if (msg.positionSec !== undefined) {
          target.seek(msg.positionSec);
        }
        session.state = "paused";
        if (msg.seq !== undefined) {
          this.sendAck(session, msg.seq, msg.type, true);
        }
        this.broadcastAuthoritativeState(session, target, true);
        return;
      }

      if (msg.type === "playback:seek") {
        target.seek(msg.positionSec);
        session.requestedPositionSec = msg.positionSec;
        if (msg.seq !== undefined) {
          this.sendAck(session, msg.seq, msg.type, true);
        }
        this.broadcastAuthoritativeState(session, target, true);
        return;
      }

      if (msg.type === "playback:volume") {
        if (msg.volume !== undefined) target.setVolume(msg.volume);
        if (msg.muted !== undefined) target.setMuted(msg.muted);
        if (msg.playbackRate !== undefined) {
          session.playbackRate = msg.playbackRate;
          target.setPlaybackRate(msg.playbackRate);
        }
        this.sendAck(session, msg.seq, msg.type, true);
        this.broadcastAuthoritativeState(session, target, true);
      }
    } finally {
      this.applyingRemoteCommand = false;
    }
  }

  /**
   * Throttled authoritative state broadcast from destination (receiver) to controller.
   * Avoids animation-frame spam and duplicate state emission.
   */
  broadcastAuthoritativeState(
    session: CastSession,
    target: PlaybackControlTarget,
    force = false
  ): void {
    if (!this.controlChannel.isOpen) return;
    if (session.role !== "receiver") return;
    if (
      session.state !== "active" &&
      session.state !== "paused" &&
      session.state !== "buffering" &&
      session.state !== "ready"
    ) {
      return;
    }

    const now = performance.now();
    const elapsed = now - this.lastStateSentMs;
    if (!force && elapsed < this.stateThrottleMs) {
      if (this.stateThrottleTimer === null) {
        this.stateThrottleTimer = setTimeout(() => {
          this.stateThrottleTimer = null;
          this.broadcastAuthoritativeState(session, target, true);
        }, this.stateThrottleMs - elapsed);
      }
      return;
    }

    const snap = target.getStateSnapshot();
    const stateKey = `${snap.state}|${snap.positionSec.toFixed(2)}|${snap.playbackRate}|${snap.volume}|${snap.muted}|${session.autoplayBlocked}`;
    if (!force && stateKey === this.lastSentStateKey) {
      return;
    }

    this.lastStateSentMs = now;
    this.lastSentStateKey = stateKey;
    session.actualPositionSec = snap.positionSec;

    this.controlChannel.send({
      v: 1,
      type: "playback:state",
      castSessionId: session.castSessionId,
      mediaId: session.media.id,
      state: snap.state,
      positionSec: snap.positionSec,
      durationSec: snap.durationSec,
      playbackRate: snap.playbackRate,
      volume: snap.volume,
      muted: snap.muted,
      autoplayBlocked: session.autoplayBlocked,
      seq: session.nextSeq(),
      generation: session.generation,
    });
  }

  toRemoteSnapshot(msg: {
    mediaId: string;
    state: "playing" | "paused" | "buffering" | "ended" | "error" | "ready";
    positionSec: number;
    durationSec?: number | null;
    playbackRate?: number;
    volume?: number;
    muted?: boolean;
    autoplayBlocked?: boolean;
  }): RemotePlaybackSnapshot {
    return {
      mediaId: msg.mediaId,
      state: msg.state,
      positionSec: msg.positionSec,
      durationSec: msg.durationSec ?? null,
      playbackRate: msg.playbackRate ?? 1,
      volume: msg.volume ?? 1,
      muted: msg.muted ?? false,
      autoplayBlocked: msg.autoplayBlocked ?? false,
      updatedAtMs: performance.now(),
    };
  }

  reset(): void {
    if (this.stateThrottleTimer !== null) {
      clearTimeout(this.stateThrottleTimer);
      this.stateThrottleTimer = null;
    }
    this.pendingAcks.clear();
    this.lastStateSentMs = 0;
    this.lastSentStateKey = "";
    this.applyingRemoteCommand = false;
  }
}
