import { WS_CLOSE_CODES } from "@filestream/protocol/constants";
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
  private epoch = 0;
  private incoming: Promise<void> = Promise.resolve();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private iceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryCount = 0;
  private iceAttempts = 0;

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
      signalingState: this.retryCount > 0 && this.signaling.currentState !== "connected" ? "reconnecting" : this.signaling.currentState,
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

  reportError(error: unknown): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.lastError = err.message;
    this.emit("error", err);
    this.emitSnapshot();
  }

  private clearRecovery(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    if (this.iceTimer !== null) clearTimeout(this.iceTimer);
    this.retryTimer = this.iceTimer = null;
    this.retryCount = this.iceAttempts = 0;
  }

  private scheduleReconnect(): void {
    if (!this.session || this.retryTimer !== null) return;
    if (this.retryCount >= 5) {
      this.retryCount = 0;
      this.reportError(new Error("Signaling connection lost; create a fresh code and reconnect"));
      return;
    }
    const epoch = this.epoch;
    const delay = Math.min(8000, 500 * 2 ** this.retryCount++);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (epoch !== this.epoch || !this.session) return;
      void this.reconnectSignaling().catch(err => {
        if (epoch === this.epoch) { this.reportError(err); this.scheduleReconnect(); }
      });
    }, delay);
    this.emitSnapshot();
  }

  private scheduleIceRecovery(): void {
    if (!this.session || !this.remotePeerId || this.iceTimer !== null ||
        this.signaling.currentState !== "connected") return;
    const epoch = this.epoch;
    this.iceTimer = setTimeout(() => {
      this.iceTimer = null;
      if (epoch !== this.epoch || !this.peerConn || this.signaling.currentState !== "connected") return;
      const snap = this.getSnapshot();
      if (snap.controlChannelState === "open" && snap.mediaChannelState === "open" && snap.rtcState === "connected") return;
      if (this.iceAttempts++ >= 2) {
        this.reportError(new Error("ICE connection failed; verify both devices are on the same Wi-Fi without client isolation"));
        return;
      }
      void this.peerConn.restartIce().catch(err => this.reportError(err)).finally(() => {
        if (epoch === this.epoch) this.scheduleIceRecovery();
      });
    }, this.iceAttempts === 0 ? 8000 : 12000);
  }

  private bindSignaling(): void {
    this.unsubscribers.push(
      this.signaling.on("stateChange", (state) => {
        if (state === "connected") {
          if (this.retryTimer !== null) clearTimeout(this.retryTimer);
          this.retryTimer = null;
          this.retryCount = 0;
          this.lastError = null;
        }
        this.emitSnapshot();
      }),
      this.signaling.on("close", ({ code, reason }) => {
        if (!this.session) return;
        if (code === WS_CLOSE_CODES.ROOM_EXPIRED || code === WS_CLOSE_CODES.ROOM_TERMINATED) {
          this.disconnect();
          this.pairingStatus = "expired";
          this.emit("expired", { reason: code === WS_CLOSE_CODES.ROOM_TERMINATED ? "terminated" : "expired" });
          this.emitSnapshot();
        } else if (code === WS_CLOSE_CODES.DECLINED_BY_HOST || code === WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION) {
          this.disconnect();
          this.reportError(new Error(reason || "Session closed by pairing service"));
        } else {
          this.scheduleReconnect();
        }
      }),
      this.signaling.on("error", (err) => {
        this.lastError = err.message;
        this.emit("error", err);
        this.emitSnapshot();
      }),
      this.signaling.on("message", (msg) => {
        const epoch = this.epoch;
        this.incoming = this.incoming.then(async () => {
          if (epoch === this.epoch && this.session) await this.handleSignalingMessage(msg);
        }).catch(err => { if (epoch === this.epoch) this.reportError(err); });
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
        this.disconnect();
        this.pairingStatus = "expired";
        this.emit("expired", { reason: msg.reason });
        this.emitSnapshot();
        break;

      case "peer:connected":
        if (this.remotePeerId && this.remotePeerId !== msg.peerId) {
          this.peerConn?.destroy();
          this.peerConn = null;
        }
        const hadPeer = this.peerConn?.rtcPeerConnection != null;
        this.remotePeerId = msg.peerId;
        this.pairingStatus = "approved";
        this.pendingGuestPeerId = null;
        this.lastError = null;
        this.ensurePeerConnection();
        if (!hadPeer) this.peerConn?.start();
        else if (!this.peerConn?.isConnected && this.session?.role === "host") {
          await this.peerConn?.restartIce();
        }
        this.scheduleIceRecovery();
        this.emitSnapshot();
        break;

      case "peer:disconnected":
        // The signaling socket may disconnect while the direct data channels remain healthy.
        if (!this.peerConn?.isConnected) {
          this.emit("peerDisconnected", { peerId: msg.peerId });
        }
        this.scheduleIceRecovery();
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
        if (this.pairingStatus === "approved") this.ensurePeerConnection();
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
    pc.on("connectionStateChange", (state) => {
      if (state === "connected") { this.iceAttempts = 0; this.lastError = null; }
      if (state === "failed" || state === "disconnected") this.scheduleIceRecovery();
      this.emitSnapshot();
    });
    pc.on("controlChannelOpen", (dc) => {
      this.emit("controlChannelOpen", dc);
      this.emitSnapshot();
    });
    pc.on("controlChannelClose", () => { this.scheduleIceRecovery(); this.emitSnapshot(); });
    pc.on("mediaChannelOpen", (dc) => {
      this.emit("mediaChannelOpen", dc);
      this.emitSnapshot();
    });
    pc.on("mediaChannelClose", () => { this.scheduleIceRecovery(); this.emitSnapshot(); });
    pc.on("error", (err) => {
      this.lastError = err.message;
      this.emit("error", err);
      this.emitSnapshot();
    });
    this.peerConn = pc;
  }

  async createRoom(): Promise<RoomSessionInfo> {
    this.disconnect();
    const epoch = this.epoch;
    const res = await fetch(`${this.serverUrl}/api/rooms`, { method: "POST", signal: AbortSignal.timeout(15000) });
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to create room");
    }
    if (epoch !== this.epoch) throw new DOMException("Room creation superseded", "AbortError");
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
    // Keep the current room on invalid PIN; replace only after successful join.
    const epoch = ++this.epoch;
    const res = await fetch(`${this.serverUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await res.json()) as any;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to join room");
    }
    if (epoch !== this.epoch) throw new DOMException("Join superseded", "AbortError");
    this.disconnect();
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
    this.pairingStatus = "approved";
    this.emit("approved", undefined);
    this.emitSnapshot();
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
    const session = this.session;
    const epoch = this.epoch;
    const res = await fetch(
      `${this.serverUrl}/api/rooms/${session.roomId}/ws-ticket`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${session.sessionToken}` },
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = (await res.json()) as any;
    if (epoch !== this.epoch || this.session !== session) return;
    if (!res.ok) {
      throw new Error(data?.error?.message ?? "Failed to refresh WS ticket");
    }
    session.wsTicket = data.wsTicket;
    this.signaling.connect(session.roomId, data.wsTicket);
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
    ++this.epoch;
    this.clearRecovery();
    this.incoming = Promise.resolve();
    const previousPeer = this.remotePeerId;
    this.session = null;
    this.lastError = null;
    this.signaling.disconnect();
    this.peerConn?.destroy();
    this.peerConn = null;
    this.remotePeerId = null;
    this.pendingGuestPeerId = null;
    this.pairingStatus = "idle";
    if (previousPeer) this.emit("peerDisconnected", { peerId: previousPeer });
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
