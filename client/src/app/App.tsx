import type { MediaItem } from "@filestream/protocol/media";
import React, { Suspense, useMemo } from "react";
import { AppShell } from "../components/layout/AppShell.js";
import { CastOverlay } from "../components/casting/CastOverlay.js";
import { getTheaterCastMode } from "../core/casting/CastState.js";
import { useCasting } from "../hooks/useCasting.js";
import { useConnectionState } from "../hooks/useConnectionState.js";
import { useMediaLibrary } from "../hooks/useMediaLibrary.js";
import { useReducedMotion } from "../hooks/useReducedMotion.js";
import { useTheme } from "../hooks/useTheme.js";
import { PairingScreen } from "../screens/PairingScreen.js";
import { useUIStore } from "../stores/useUIStore.js";
import { EngineProvider, useEngine } from "./providers/EngineProvider.js";

const LibraryScreen = React.lazy(() =>
  import("../screens/LibraryScreen.js").then((m) => ({ default: m.LibraryScreen }))
);
const TheaterScreen = React.lazy(() =>
  import("../screens/TheaterScreen.js").then((m) => ({ default: m.TheaterScreen }))
);
const SettingsDrawer = React.lazy(() =>
  import("../components/settings/SettingsDrawer.js").then((m) => ({
    default: m.SettingsDrawer,
  }))
);

const FileStreamWorkspace: React.FC = () => {
  useReducedMotion();
  useTheme();
  const engine = useEngine();
  React.useLayoutEffect(() => {
    engine.casting.setReceiverVideoMountRequired(true);
    return () => engine.casting.setReceiverVideoMountRequired(false);
  }, [engine]);

  const {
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
  } = useConnectionState();

  const isControlOpen = snapshot.controlChannelState === "open";
  const library = useMediaLibrary(isControlOpen);
  const { castMedia, snapshot: castSnapshot, stopCasting, cancelCast } = useCasting();
  const castMode = getTheaterCastMode(castSnapshot, isConnected && isControlOpen);
  const stopTheaterCast = () => {
    const current = engine.casting.getSnapshot();
    if (current.role === "controller" && ["requesting", "awaiting-approval", "preparing", "committing"].includes(current.state)) {
      cancelCast();
    } else {
      stopCasting();
    }
    if (current.role === "receiver") closeTheater();
  };

  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const theaterMediaId = useUIStore((s) => s.theaterMediaId);
  const theaterSource = useUIStore((s) => s.theaterSource);
  const closeTheater = useUIStore((s) => s.closeTheater);
  const deviceName = useUIStore((s) => s.deviceName);

  const receiverSessionId = castMode === "receiving" ? castSnapshot.castSessionId : null;
  const receiverItem = receiverSessionId ? castSnapshot.media : null;
  React.useEffect(() => {
    if (receiverSessionId) closeTheater();
  }, [receiverSessionId, closeTheater]);

  const selectedTheaterItem: MediaItem | null = useMemo(() => {
    if (!theaterMediaId) return null;
    if (theaterSource === "local") {
      return engine.localRegistry.getEntry(theaterMediaId)?.item ?? null;
    }
    return engine.remoteLibrary.getItem(theaterMediaId);
  }, [engine, theaterMediaId, theaterSource, library.localItems, library.remoteItems]);

  const theaterItem = receiverItem ?? selectedTheaterItem;
  const handleCastFromTheater = (item: MediaItem, currentTimeSec: number, playing: boolean, rate: number) => {
    if (getTheaterCastMode(engine.casting.getSnapshot(), isConnected && isControlOpen) !== "available") return;
    void castMedia(item.id, {
      startPositionSec: currentTimeSec,
      playbackRate: rate,
      intent: item.mimeType.startsWith("image/") ? "view" : playing ? "play" : "pause",
    }).catch(() => { /* Cast manager surfaces handoff errors. */ });
  };

  return (
    <AppShell
      phase={phase}
      isConnected={isConnected}
      remotePeerId={snapshot.remotePeerId}
      onOpenSettings={() => setSettingsOpen(true)}
      onDisconnect={() => void disconnect()}
    >
      {isConnected ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs font-mono-tech text-[#888888]">
              Loading library…
            </div>
          }
        >
          <LibraryScreen
            localItems={library.localItems}
            remoteItems={library.remoteItems}
            filteredLocal={library.filteredLocal}
            filteredRemote={library.filteredRemote}
            isControlOpen={isControlOpen}
            isRefreshingRemote={library.isRefreshingRemote}
            isIndexing={library.isIndexing}
            indexingError={library.indexingError}
            onRefreshRemote={library.refreshRemote}
            onAddFiles={library.addFiles}
            onAddDirectory={library.addDirectory}
            onCancelIndexing={library.cancelIndexing}
            onUnshare={library.unshare}
            onClearLocal={library.clearLocal}
            onOpenSettings={() => setSettingsOpen(true)}
            onDisconnect={() => void disconnect()}
          />
        </Suspense>
      ) : (
        <PairingScreen
          phase={phase}
          session={session}
          pendingGuest={pendingGuest}
          errorInfo={errorInfo}
          onCreateRoom={createRoom}
          onJoinWithPin={joinWithPin}
          onApproveGuest={approveGuest}
          onDeclineGuest={declineGuest}
          onRegeneratePin={regeneratePin}
          onClearError={clearError}
        />
      )}

      <>
        {theaterItem && (
          <Suspense fallback={null}>
            <TheaterScreen
              key={receiverSessionId ?? theaterItem.id}
              item={theaterItem}
              receiverSessionId={receiverSessionId}
              sourceLabel={receiverItem ? "Connected Device" : theaterSource === "local" ? deviceName : "Connected Device"}
              castMode={castMode}
              onStopCast={stopTheaterCast}
              onClose={() => {
                if (castMode === "receiving") stopTheaterCast();
                else closeTheater();
              }}
              onCast={handleCastFromTheater}
            />
          </Suspense>
        )}
      </>

      <CastOverlay />

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDrawer
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            phase={phase}
            remotePeerId={snapshot.remotePeerId}
            onDisconnect={() => void disconnect()}
          />
        </Suspense>
      )}
    </AppShell>
  );
};

export const App: React.FC = () => {
  return (
    <EngineProvider>
      <FileStreamWorkspace />
    </EngineProvider>
  );
};
