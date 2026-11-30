import {
  DATA_CHANNEL_CONTROL,
  DATA_CHANNEL_MEDIA,
} from "@filestream/protocol/constants";
import type { PeerRole } from "@filestream/protocol/schemas";
import { TypedEventEmitter } from "../../utils/events.js";
import type { SignalingClient } from "./SignalingClient.js";

export type PeerConnectionEvents = {
  iceStateChange: RTCIceConnectionState;
  connectionStateChange: RTCPeerConnectionState;
  controlChannelOpen: RTCDataChannel;
  controlChannelClose: void;
  mediaChannelOpen: RTCDataChannel;
  mediaChannelClose: void;
  error: Error;
};

/**
 * Deterministic WebRTC PeerConnection manager.
 * Uses polite/impolite negotiation ("host" = offerer/impolite, "guest" = answerer/polite)
 * to prevent offer collisions, queues ICE candidates until remoteDescription is set,
 * and manages dual DataChannels (`filestream-control`, `filestream-media`).
 */
export class PeerConnectionManager extends TypedEventEmitter<PeerConnectionEvents> {
  private pc: RTCPeerConnection | null = null;
  private controlDc: RTCDataChannel | null = null;
  private mediaDc: RTCDataChannel | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private makingOffer = false;
  private ignoreOffer = false;
  private readonly role: PeerRole;
  private readonly iceServers: RTCIceServer[];
  private readonly signaling: SignalingClient;

  constructor(
    role: PeerRole,
    iceServers: RTCIceServer[],
    signaling: SignalingClient
  ) {
    super();
    this.role = role;
    this.iceServers = iceServers;
    this.signaling = signaling;
  }

  get rtcPeerConnection(): RTCPeerConnection | null {
    return this.pc;
  }

  get controlChannel(): RTCDataChannel | null {
    return this.controlDc;
  }

  get mediaChannel(): RTCDataChannel | null {
    return this.mediaDc;
  }

  get sctpMaxMessageSize(): number {
    return this.pc?.sctp?.maxMessageSize ?? 65536;
  }

  get isConnected(): boolean {
    return this.pc?.connectionState === "connected";
  }

  start(): void {
    if (this.pc && this.pc.connectionState !== "closed" && this.pc.connectionState !== "failed") {
      return; // Preserve healthy PeerConnection on WS reconnect
    }
    const earlyCandidates = this.pc ? [] : this.pendingIceCandidates.slice();
    this.cleanupPeer();
    this.pendingIceCandidates = earlyCandidates;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;

    pc.addEventListener("icecandidate", (ev) => {
      if (this.pc !== pc || !ev.candidate) return;
      const json = ev.candidate.toJSON();
      this.signaling.send({
        type: "webrtc:ice-candidate",
        candidate: {
          candidate: json.candidate ?? ev.candidate.candidate,
          sdpMid: json.sdpMid ?? null,
          sdpMLineIndex: json.sdpMLineIndex ?? null,
          usernameFragment: json.usernameFragment ?? null,
        },
      });
    });

    pc.addEventListener("iceconnectionstatechange", () => {
      if (this.pc !== pc) return;
      this.emit("iceStateChange", pc.iceConnectionState);
    });

    pc.addEventListener("connectionstatechange", () => {
      if (this.pc !== pc) return;
      this.emit("connectionStateChange", pc.connectionState);
    });

    if (this.role === "host") {
      const controlDc = pc.createDataChannel(DATA_CHANNEL_CONTROL, {
        ordered: true,
      });
      const mediaDc = pc.createDataChannel(DATA_CHANNEL_MEDIA, {
        ordered: true,
      });
      this.attachControlChannel(controlDc);
      this.attachMediaChannel(mediaDc);

      pc.addEventListener("negotiationneeded", () => {
        if (this.pc !== pc) return;
        void this.createAndSendOffer(false);
      });
    } else {
      pc.addEventListener("datachannel", (ev) => {
        if (this.pc !== pc) return;
        if (ev.channel.label === DATA_CHANNEL_CONTROL) {
          this.attachControlChannel(ev.channel);
        } else if (ev.channel.label === DATA_CHANNEL_MEDIA) {
          this.attachMediaChannel(ev.channel);
        }
      });
    }
  }

  private attachControlChannel(dc: RTCDataChannel): void {
    this.controlDc = dc;
    dc.addEventListener("open", () => {
      if (this.controlDc === dc) this.emit("controlChannelOpen", dc);
    });
    dc.addEventListener("close", () => {
      if (this.controlDc === dc) this.emit("controlChannelClose", undefined);
    });
    dc.addEventListener("error", () => {
      if (this.controlDc === dc) this.emit("error", new Error("Control DataChannel error"));
    });
    if (dc.readyState === "open") this.emit("controlChannelOpen", dc);
  }

  private attachMediaChannel(dc: RTCDataChannel): void {
    dc.binaryType = "arraybuffer";
    this.mediaDc = dc;
    dc.addEventListener("open", () => {
      if (this.mediaDc === dc) this.emit("mediaChannelOpen", dc);
    });
    dc.addEventListener("close", () => {
      if (this.mediaDc === dc) this.emit("mediaChannelClose", undefined);
    });
    dc.addEventListener("error", () => {
      if (this.mediaDc === dc) this.emit("error", new Error("Media DataChannel error"));
    });
    if (dc.readyState === "open") this.emit("mediaChannelOpen", dc);
  }

  private async createAndSendOffer(iceRestart: boolean): Promise<void> {
    const pc = this.pc;
    if (!pc || this.makingOffer || pc.signalingState !== "stable") return;
    try {
      this.makingOffer = true;
      const offer = await pc.createOffer({ iceRestart });
      if (this.pc !== pc || pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      if (this.pc !== pc) return;
      if (pc.localDescription?.sdp) {
        this.signaling.send({
          type: "webrtc:offer",
          sdp: pc.localDescription.sdp,
        });
      }
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (this.pc === pc) this.makingOffer = false;
    }
  }

  async handleOffer(sdp: string): Promise<void> {
    if (!this.pc || this.pc.connectionState === "failed" || this.pc.connectionState === "closed") {
      this.start();
    }
    const pc = this.pc!;
    const polite = this.role === "guest";
    const offerCollision =
      this.makingOffer || pc.signalingState !== "stable";

    this.ignoreOffer = !polite && offerCollision;
    if (this.ignoreOffer) return;

    await pc.setRemoteDescription({ type: "offer", sdp });
    if (this.pc !== pc) return;
    await this.flushPendingIceCandidates();
    if (this.pc !== pc) return;

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (this.pc !== pc) return;
    if (pc.localDescription?.sdp) {
      this.signaling.send({
        type: "webrtc:answer",
        sdp: pc.localDescription.sdp,
      });
    }
  }

  async handleAnswer(sdp: string): Promise<void> {
    const pc = this.pc;
    if (!pc || pc.signalingState !== "have-local-offer") return;
    await pc.setRemoteDescription({ type: "answer", sdp });
    if (this.pc !== pc) return;
    await this.flushPendingIceCandidates();
  }

  async handleIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    const pc = this.pc;
    if (!pc || !pc.remoteDescription) {
      if (this.pendingIceCandidates.length < 128) this.pendingIceCandidates.push(candidate);
      return;
    }
    try {
      await pc.addIceCandidate(candidate);
    } catch (err) {
      if (!this.ignoreOffer) {
        this.emit("error", err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private async flushPendingIceCandidates(): Promise<void> {
    const pc = this.pc;
    if (!pc || !pc.remoteDescription) return;
    const queued = this.pendingIceCandidates.splice(0);
    for (const c of queued) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        // Ignore stale candidates
      }
    }
  }

  async restartIce(): Promise<void> {
    if (this.role === "host") {
      if (!this.pc || this.pc.connectionState === "closed") {
        this.start();
        return;
      }
      if (this.makingOffer) return;
      if (this.pc.signalingState === "have-local-offer" && this.pc.localDescription?.sdp) {
        this.signaling.send({ type: "webrtc:offer", sdp: this.pc.localDescription.sdp });
        return;
      }
      await this.createAndSendOffer(true);
    } else {
      this.signaling.send({
        type: "webrtc:restart",
        reason: "Guest requested ICE restart",
      });
    }
  }

  cleanupPeer(): void {
    this.pendingIceCandidates = [];
    this.makingOffer = false;
    this.ignoreOffer = false;

    if (this.controlDc) {
      try {
        this.controlDc.close();
      } catch {
        // ignore
      }
      this.controlDc = null;
    }
    if (this.mediaDc) {
      try {
        this.mediaDc.close();
      } catch {
        // ignore
      }
      this.mediaDc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }

  destroy(): void {
    this.cleanupPeer();
    this.removeAllListeners();
  }
}
