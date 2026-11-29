import type { PeerRole } from "@filestream/protocol/schemas";

export type SignalingState =
  | "disconnected"
  | "connecting"
  | "authenticating"
  | "connected"
  | "reconnecting"
  | "closed";

export type PairingStatus = "idle" | "waiting" | "pending" | "approved" | "declined" | "expired";

export interface RoomSessionInfo {
  roomId: string;
  peerId: string;
  role: PeerRole;
  sessionToken: string;
  wsTicket: string;
  pin?: string;
  pinExpiresAt?: number;
  qrToken?: string;
  roomExpiresAt?: number;
}

export interface ConnectionSnapshot {
  signalingState: SignalingState;
  pairingStatus: PairingStatus;
  iceState: RTCIceConnectionState;
  rtcState: RTCPeerConnectionState;
  controlChannelState: RTCDataChannelState;
  mediaChannelState: RTCDataChannelState;
  remotePeerId: string | null;
  lastError: string | null;
}
