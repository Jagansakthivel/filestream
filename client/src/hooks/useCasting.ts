import { useEffect, useRef, useState } from "react";
import { useEngine } from "../app/providers/EngineProvider.js";
import type {
  CastSessionSnapshot,
  IncomingCastRequest,
  RemotePlaybackSnapshot,
} from "../core/casting/CastState.js";

export function useCasting() {
  const engine = useEngine();
  const [snapshot, setSnapshot] = useState<CastSessionSnapshot>(() =>
    engine.casting.getSnapshot()
  );
  const [incoming, setIncoming] = useState<IncomingCastRequest | null>(
    () => engine.casting.getSnapshot().pendingIncoming
  );
  const [remoteState, setRemoteState] = useState<RemotePlaybackSnapshot | null>(
    () => engine.casting.getSnapshot().remotePlayback
  );
  const [castError, setCastError] = useState<string | null>(null);
  const lastErrorRef = useRef<string | null>(null);

  useEffect(() => {
    setSnapshot(engine.casting.getSnapshot());
    const unsubs = [
      engine.casting.on("stateChange", (snap) => {
        setSnapshot(snap);
        setIncoming(snap.pendingIncoming);
        setRemoteState(snap.remotePlayback);
        if (snap.lastError && snap.lastError !== lastErrorRef.current) setCastError(snap.lastError);
        lastErrorRef.current = snap.lastError;
      }),
      engine.casting.on("incomingRequest", (req) => {
        setIncoming(req);
      }),
      engine.casting.on("remoteState", (rs) => {
        setRemoteState(rs);
      }),
      engine.casting.on("error", (err) => {
        setCastError(err.message);
      }),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [engine]);

  return {
    snapshot,
    incoming,
    remoteState,
    castError,
    clearCastError: () => setCastError(null),
    castMedia: (
      mediaId: string,
      opts?: { startPositionSec?: number; playbackRate?: number; intent?: "play" | "pause" | "view" }
    ) => engine.casting.castMedia(mediaId, opts),
    acceptIncoming: (castSessionId: string) =>
      engine.casting.acceptIncomingCast(castSessionId),
    declineIncoming: (castSessionId: string) =>
      engine.casting.declineIncomingCast(castSessionId),
    setAutoAccept: (enabled: boolean) =>
      engine.casting.setAutoAcceptForSession(enabled),
    remotePlay: () => engine.casting.remotePlay(),
    remotePause: () => engine.casting.remotePause(),
    remoteSeek: (posSec: number) => engine.casting.remoteSeek(posSec),
    remoteSetRate: (rate: number) => engine.casting.remoteSetPlaybackRate(rate),
    remoteSetVolume: (vol: number, muted: boolean) => {
      engine.casting.remoteSetVolume(vol);
      return engine.casting.remoteSetMuted(muted);
    },
    stopCasting: () => engine.casting.stopCasting(),
    cancelCast: () => engine.casting.cancelHandoff(),
    completeAutoplayGesture: () => engine.playback.playActive(),
  };
}
