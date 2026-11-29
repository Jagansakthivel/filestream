import { useEffect, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";
import type {
  ConnectionSnapshot,
  RoomSessionInfo,
} from "../core/connection/ConnectionState.js";

export type ConnectionPhase =
  | "idle"
  | "creating-room"
  | "waiting-for-peer"
  | "approval-required"
  | "joining"
  | "awaiting-approval"
  | "connecting"
  | "establishing-channel"
  | "connected"
  | "reconnecting"
  | "failed"
  | "expired"
  | "disconnected";

export interface PendingGuestInfo {
  peerId: string;
  joinMethod?: "pin" | "qr";
}

export interface ConnectionErrorInfo {
  code: string;
  title: string;
  message: string;
}

export function mapConnectionError(raw: string | null): ConnectionErrorInfo | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (lower.includes("pin") && (lower.includes("invalid") || lower.includes("incorrect") || lower.includes("not found"))) {
    return {
      code: "INVALID_PIN",
      title: "Incorrect PIN",
      message: "That 4-digit room PIN doesn't match an active session. Double-check the host's code and try again.",
    };
  }
  if (lower.includes("pin") && lower.includes("expired")) {
    return {
      code: "PIN_EXPIRED",
      title: "PIN expired",
      message: "This room PIN has expired. Ask the host to regenerate a fresh PIN.",
    };
  }
  if (lower.includes("full") || lower.includes("capacity") || lower.includes("already has a peer")) {
    return {
      code: "ROOM_FULL",
      title: "Room is full",
      message: "This room already has two paired devices. Disconnect the existing session or create a new room.",
    };
  }
  if (lower.includes("declined")) {
    return {
      code: "DECLINED",
      title: "Request declined",
      message: "The host declined the connection request.",
    };
  }
  if (lower.includes("ice") || lower.includes("network") || lower.includes("candidate")) {
    return {
      code: "NETWORK_ISOLATION",
      title: "Network isolation",
      message: "Direct P2P connection could not be established. Ensure both devices are on the same network without AP isolation.",
    };
  }
  if (lower.includes("rate") && lower.includes("limit")) {
    return {
      code: "RATE_LIMITED",
      title: "Too many attempts",
      message: "Too many invalid PIN attempts. Wait a moment before trying again.",
    };
  }
  return {
    code: "CONNECTION_FAILED",
    title: "Connection unavailable",
    message: raw,
  };
}

function derivePhase(
  snap: ConnectionSnapshot,
  session: RoomSessionInfo | null,
  pendingGuest: PendingGuestInfo | null,
  isCreating: boolean,
  isJoining: boolean
): ConnectionPhase {
  if (isCreating) return "creating-room";
  if (isJoining) return "joining";

  if (snap.pairingStatus === "expired") return "expired";
  if (snap.pairingStatus === "declined") return "failed";

  if (
    snap.controlChannelState === "open" &&
    snap.mediaChannelState === "open" &&
    snap.pairingStatus === "approved"
  ) {
    return "connected";
  }

  if (snap.signalingState === "reconnecting") return "reconnecting";

  if (snap.rtcState === "failed" || snap.iceState === "failed") {
    return "failed";
  }

  if (snap.pairingStatus === "approved" && snap.remotePeerId !== null) {
    if (
      snap.rtcState === "connected" &&
      (snap.controlChannelState !== "open" || snap.mediaChannelState !== "open")
    ) {
      return "establishing-channel";
    }
    return "connecting";
  }

  if (session?.role === "host" && pendingGuest) {
    return "approval-required";
  }

  if (session?.role === "host" && !snap.remotePeerId) {
    return "waiting-for-peer";
  }

  if (session?.role === "guest" && snap.pairingStatus === "pending") {
    return "awaiting-approval";
  }

  if (snap.signalingState === "closed" && session) {
    return "disconnected";
  }

  return "idle";
}

export function useConnectionState() {
  const engine = useEngine();
  const [snapshot, setSnapshot] = useState<ConnectionSnapshot>(() =>
    engine.session.getSnapshot()
  );
  const [session, setSession] = useState<RoomSessionInfo | null>(
    () => engine.session.currentSession
  );
  const [pendingGuest, setPendingGuest] = useState<PendingGuestInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    setSnapshot(engine.session.getSnapshot());
    setSession(engine.session.currentSession);

    const unsubs = [
      engine.session.on("snapshot", (snap) => {
        setSnapshot(snap);
        setSession(engine.session.currentSession ? { ...engine.session.currentSession } : null);
        if (snap.lastError) {
          setErrorMessage(snap.lastError);
        }
      }),
      engine.session.on("pendingGuest", (guest) => {
        setPendingGuest(guest);
      }),
      engine.session.on("approved", () => {
        setPendingGuest(null);
        setErrorMessage(null);
      }),
      engine.session.on("declined", ({ reason }) => {
        setPendingGuest(null);
        setErrorMessage(reason || "Connection request was declined by the host.");
      }),
      engine.session.on("expired", ({ reason }) => {
        setPendingGuest(null);
        setErrorMessage(
          reason === "terminated"
            ? "The host ended this session."
            : "This room has expired."
        );
      }),
      engine.session.on("peerDisconnected", () => {
        setErrorMessage("Peer disconnected from the room.");
      }),
      engine.session.on("error", (err) => {
        setErrorMessage(err.message);
      }),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, [engine]);

  const phase = derivePhase(snapshot, session, pendingGuest, isCreating, isJoining);
  const isConnected = phase === "connected";
  const errorInfo = mapConnectionError(errorMessage);

  const createRoom = async () => {
    setIsCreating(true);
    setErrorMessage(null);
    setPendingGuest(null);
    try {
      const info = await engine.session.createRoom();
      setSession({ ...info });
      return info;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      throw err;
    } finally {
      setIsCreating(false);
    }
  };

  const joinWithPin = async (pin: string) => {
    setIsJoining(true);
    setErrorMessage(null);
    try {
      const info = await engine.session.joinRoom({ pin });
      setSession({ ...info });
      return info;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      throw err;
    } finally {
      setIsJoining(false);
    }
  };

  const approveGuest = async () => {
    if (!pendingGuest) return;
    await engine.session.approveGuest(pendingGuest.peerId);
    setPendingGuest(null);
  };

  const declineGuest = async () => {
    if (!pendingGuest) return;
    await engine.session.declineGuest(pendingGuest.peerId);
    setPendingGuest(null);
  };

  const regeneratePin = async () => {
    setErrorMessage(null);
    const updated = await engine.session.regeneratePin();
    setSession(engine.session.currentSession ? { ...engine.session.currentSession } : null);
    return updated;
  };

  const disconnect = async () => {
    setPendingGuest(null);
    setErrorMessage(null);
    await engine.session.terminateRoom();
    setSession(null);
  };

  const clearError = () => setErrorMessage(null);

  return {
    snapshot,
    session,
    phase,
    isConnected,
    pendingGuest,
    errorInfo,
    createRoom,
    joinWithPin,
    approveGuest,
    declineGuest,
    regeneratePin,
    disconnect,
    clearError,
  };
}
