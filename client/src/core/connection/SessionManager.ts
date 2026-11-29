import { TypedEventEmitter } from "../../utils/events.js";
import type {
  ConnectionSnapshot,
  PairingStatus,
  RoomSessionInfo,
} from "./ConnectionState.js";
import { PeerConnectionManager } from "./PeerConnection.js";
import { SignalingClient } from "./SignalingClient.js";

export type SessionEvents = {
  snapshot: ConnectionSnapshot;
  pendingGuest: { peerId: string; joinMethod?: "pin" | "qr" };
  approved: void;
  declined: { reason?: string };
  expired: { reason: "expired" | "terminated" };
  peerDisconnected: { peerId: string };
  controlChannelOpen: RTCDataChannel;
  mediaChannelOpen: RTCDataChannel;
  error: Error;
};

export class SessionManager extends TypedEventEmitter<SessionEvents> {
  private readonly serverUrl: string;
  private readonly iceServers: RTCIceServer[];
  private readonly signaling: SignalingClient;
  private peerConn: PeerConnectionManager | null = null;
  private session: RoomSessionInfo | null = null;
  private pendingGuestPeerId: string | null = null;
  private remotePeerId: string | null = null;
  private pairingStatus: PairingStatus = "idle";
  private lastError: string | null = null;
  private unsubscribers: Array<() => void> = [];

  constructor(serverUrl: string, iceServers: RTCIceServer[]) {
    super();
    this.serverUrl = serverUrl.replace(/\/+$/, "");
    this.iceServers = iceServers;
    this.signaling = new SignalingClient(this.serverUrl);
    this.bindSignaling();
  }

  get currentSession(): RoomSessionInfo | null {
    return this.session;
  }

  get peerConnection(): PeerConnectionManager | null {
    return this.peerConn;
  }

  getSnapshot(): ConnectionSnapshot {
    return {
      signalingState: this.signaling.currentState,
      pairingStatus: this.pairingStatus,
      iceState: this.peerConn?.rtcPeerConnection?.iceConnectionState ?? "new",
      rtcState: this.peerConn?.rtcPeerConnection?.connectionState ?? "new",
      controlChannelState: this.peerConn?.controlChannel?.readyState ?? "closed",
      mediaChannelState: this.peerConn?.mediaChannel?.readyState ?? "closed",
      remotePeerId: this.remotePeerId,
      lastError: this.lastError,
    };
  }

  private emitSnapshot(): void {
    this.emit("snapshot", this.getSnapshot());
  }

  private bindSignaling(): void {
    this.unsubscribers.push(
      this.signaling.on("stateChange", () => this.emitSnapshot()),
      this.signaling.on("error", (err) => {
        this.lastError = err.message;
        this.emit("error", err);
        this.emitSnapshot();
      }),
      this.signaling.on("message", (msg) => {
        void this.handleSignalingMessage(msg);
      })
    );
  }

  private async handleSignalingMessage(
    msg: import("@filestream/protocol/signaling").AnySignalingMessage
  ): Promise<void> {
    switch (msg.type) {
      case "room:joined":
        if (msg.role === "guest" && msg.status === "pending" && this.session?.role === "host") {
          this.pendingGuestPeerId = msg.peerId;
          this.emit("pendingGuest", {
            peerId: msg.peerId,
            joinMethod: msg.joinMethod,
          });
        } else {
          this.pairingStatus = msg.status === "approved" ? "approved" : "pending";
          this.emitSnapshot();
        }
        break;

      case "room:approved":
        this.pairingStatus = "approved";
        this.emit("approved", undefined);
        this.emitSnapshot();
        break;

      case "room:declined":
        this.pairingStatus = "declined";
        this.emit("declined", { reason: msg.reason });
        this.emitSnapshot();
        break;

      case "room:expired":
        this.pairingStatus = "expired";
        this.emit("expired", { reason: msg.reason });
        this.disconnect();
        break;

      case "peer:connected":
        this.remotePeerId = msg.peerId;
        this.pairingStatus = "approved";
        this.ensurePeerConnection();
        this.peerConn?.start();
        this.emitSnapshot();
        break;

      case "peer:disconnected":
        this.emit("peerDisconnected", { peerId: msg.peerId });
        this.emitSnapshot();
        break;

      case "webrtc:offer":
        this.ensurePeerConnection();
        await this.peerConn?.handleOffer(msg.sdp);
        break;

      case "webrtc:answer":
        await this.peerConn?.handleAnswer(msg.sdp);
        break;

      case "webrtc:ice-candidate":
        await this.peerConn?.handleIceCandidate(msg.candidate);
        break;

      case "webrtc:restart":
        if (this.session?.role === "host") {
          await this.peerConn?.restartIce();
        }
        break;

      case "error":
        this.lastError = `${msg.code}: ${msg.message}`;
        this.emit("error", new Error(this.lastError));
        this.emitSnapshot();
        break;
    }
  }

  private ensurePeerConnection(): void {
    if (this.peerConn || !this.session) return;
    const pc = new PeerConnectionManager(
      this.session.role,
      this.iceServers,
      this.signaling
    );
    pc.on("iceStateChange", () => this.emitSnapshot());
    pc.on("connectionStateChange", () => this.emitSnapshot());
    pc.on("controlChannelOpen", (dc) => {
      this.emit("controlChannelOpen", dc);
      this.emitSnapshot();
    });
    pc.on("controlChannelClose", () => this.emitSnapshot());
    pc.on("mediaChannelOpen", (dc) => {
      this.emit("mediaChannelOpen", dc);
      this.emitSnapshot();
    });
    pc.on("mediaChannelClose", () => this.emitSnapshot());
    pc.on("error", (err) => {
      this.lastError = err.message;
      this.emit("error", err);
      this.emitSnapshot();
    });
    this.peerConn = pc;
  }

  async createRoom(): Promise<RoomSessionInfo> {
    const res = await fetch(`${this.serverUrl}/api/rooms`, { method: "POST" });
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to create room");
    }
    this.session = {
      roomId: data.roomId,
      peerId: data.hostPeerId,
      role: "host",
      sessionToken: data.hostSessionToken,
      wsTicket: data.wsTicket,
      pin: data.pin,
      pinExpiresAt: data.pinExpiresAt,
      qrToken: data.qrToken,
      roomExpiresAt: data.roomExpiresAt,
    };
    this.pairingStatus = "waiting";
    this.signaling.connect(this.session.roomId, this.session.wsTicket);
    this.emitSnapshot();
    return this.session;
  }

  async joinRoom(params: { pin?: string; qrToken?: string }): Promise<RoomSessionInfo> {
    const res = await fetch(`${this.serverUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to join room");
    }
    this.session = {
      roomId: data.roomId,
      peerId: data.peerId,
      role: "guest",
      sessionToken: data.peerSessionToken,
      wsTicket: data.wsTicket,
    };
    this.pairingStatus = "pending";
    this.signaling.connect(this.session.roomId, this.session.wsTicket);
    this.emitSnapshot();
    return this.session;
  }

  async approveGuest(peerId?: string): Promise<void> {
    if (!this.session || this.session.role !== "host") {
      throw new Error("Only host can approve peer");
    }
    const targetPeerId = peerId ?? this.pendingGuestPeerId;
    if (!targetPeerId) {
      throw new Error("No pending guest peer to approve");
    }
    const res = await fetch(
      `${this.serverUrl}/api/rooms/${this.session.roomId}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.session.sessionToken}`,
        },
        body: JSON.stringify({ peerId: targetPeerId }),
      }
    );
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to approve peer");
    }
    this.pendingGuestPeerId = null;
  }

  async declineGuest(peerId?: string): Promise<void> {
    if (!this.session || this.session.role !== "host") {
      throw new Error("Only host can decline peer");
    }
    const targetPeerId = peerId ?? this.pendingGuestPeerId;
    if (!targetPeerId) return;
    await fetch(
      `${this.serverUrl}/api/rooms/${this.session.roomId}/decline`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.session.sessionToken}`,
        },
        body: JSON.stringify({ peerId: targetPeerId }),
      }
    );
    this.pendingGuestPeerId = null;
  }

  async regeneratePin(): Promise<{ pin: string; pinExpiresAt: number }> {
    if (!this.session || this.session.role !== "host") {
      throw new Error("Only host can regenerate PIN");
    }
    const res = await fetch(
      `${this.serverUrl}/api/rooms/${this.session.roomId}/regenerate-pin`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.session.sessionToken}`,
        },
      }
    );
    const data = (await res.json()) as {
      pin?: string;
      pinExpiresAt?: number;
      error?: { message?: string };
    };
    if (!res.ok || !data.pin || !data.pinExpiresAt) {
      throw new Error(data?.error?.message ?? "Failed to regenerate PIN");
    }
    this.session.pin = data.pin;
    this.session.pinExpiresAt = data.pinExpiresAt;
    this.emitSnapshot();
    return { pin: data.pin, pinExpiresAt: data.pinExpiresAt };
  }

  /**
   * Refreshes the single-use WS ticket and reconnects signaling WITHOUT
   * destroying a healthy RTCPeerConnection.
   */
  async reconnectSignaling(): Promise<void> {
    if (!this.session) {
      throw new Error("No active session");
    }
    const res = await fetch(
      `${this.serverUrl}/api/rooms/${this.session.roomId}/ws-ticket`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${this.session.sessionToken}` },
      }
    );
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to refresh WS ticket");
    }
    this.session.wsTicket = data.wsTicket;
    this.signaling.connect(this.session.roomId, data.wsTicket);
    this.emitSnapshot();
  }

  async terminateRoom(): Promise<void> {
    if (this.session?.role === "host") {
      try {
        await fetch(`${this.serverUrl}/api/rooms/${this.session.roomId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${this.session.sessionToken}` },
        });
      } catch {
        // ignore network errors during teardown
      }
    }
    this.disconnect();
  }

  disconnect(): void {
    this.signaling.disconnect();
    this.peerConn?.destroy();
    this.peerConn = null;
    this.remotePeerId = null;
    this.pendingGuestPeerId = null;
    this.pairingStatus = "idle";
    this.emitSnapshot();
  }

  destroy(): void {
    this.disconnect();
    this.signaling.destroy();
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.removeAllListeners();
  }
}
