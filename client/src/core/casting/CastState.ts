import type { MediaItem } from "@filestream/protocol/media";

export type CastSessionState =
  | "idle"
  | "requesting"
  | "awaiting-approval"
  | "preparing"
  | "buffering"
  | "ready"
  | "committing"
  | "active"
  | "paused"
  | "recovering"
  | "ending"
  | "ended"
  | "declined"
  | "error";

export type CastRole = "none" | "controller" | "receiver";

export type CastIntent = "play" | "pause" | "view";

export type OwnershipRoute = "local-owner" | "remote-fetch";

export interface IncomingCastRequest {
  castSessionId: string;
  mediaId: string;
  ownerDeviceId: string;
  mediaKind: "image" | "video";
  startPositionSec: number;
  playbackRate: number;
  intent: CastIntent;
  seq: number;
  generation: number;
  filename: string;
  mimeType: string;
  size: number;
  ownershipRoute: OwnershipRoute;
}

export interface RemotePlaybackSnapshot {
  mediaId: string | null;
  state: "playing" | "paused" | "buffering" | "ended" | "error" | "ready";
  positionSec: number;
  durationSec: number | null;
  playbackRate: number;
  volume: number;
  muted: boolean;
  autoplayBlocked: boolean;
  updatedAtMs: number;
}

export interface CastSessionSnapshot {
  castSessionId: string | null;
  role: CastRole;
  state: CastSessionState;
  media: MediaItem | null;
  ownerDeviceId: string | null;
  ownershipRoute: OwnershipRoute | null;
  generation: number;
  lastSeq: number;
  requestedPositionSec: number;
  actualPositionSec: number;
  autoplayBlocked: boolean;
  autoAcceptEnabled: boolean;
  pendingIncoming: IncomingCastRequest | null;
  remotePlayback: RemotePlaybackSnapshot | null;
  lastError: string | null;
}

/** Only idle/terminal sessions may expose a new cast action in the theater. */
export function getTheaterCastMode(
  snapshot: Pick<CastSessionSnapshot, "role" | "state" | "pendingIncoming">,
  isConnected: boolean
): "available" | "receiving" | "sending" | "unavailable" {
  if (!isConnected) return "unavailable";
  const active = !["idle", "ended", "declined", "error"].includes(snapshot.state);
  if (active && snapshot.role === "receiver") return "receiving";
  if (active && snapshot.role === "controller") return "sending";
  if (snapshot.pendingIncoming) return "unavailable";
  return "available";
}
