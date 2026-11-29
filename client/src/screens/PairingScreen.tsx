import React from "react";
import type { RoomSessionInfo } from "../core/connection/ConnectionState.js";
import type {
  ConnectionErrorInfo,
  ConnectionPhase,
  PendingGuestInfo,
} from "../hooks/useConnectionState.js";
import { useUIStore } from "../stores/useUIStore.js";
import { PairingHub } from "../components/pairing/PairingHub.js";

interface PairingScreenProps {
  phase: ConnectionPhase;
  session: RoomSessionInfo | null;
  pendingGuest: PendingGuestInfo | null;
  errorInfo: ConnectionErrorInfo | null;
  onCreateRoom: () => Promise<unknown>;
  onJoinWithPin: (pin: string) => Promise<unknown>;
  onApproveGuest: () => Promise<void>;
  onDeclineGuest: () => Promise<void>;
  onRegeneratePin: () => Promise<unknown>;
  onClearError: () => void;
}

export const PairingScreen: React.FC<PairingScreenProps> = (props) => {
  const joinModalOpen = useUIStore((s) => s.joinModalOpen);
  const setJoinModalOpen = useUIStore((s) => s.setJoinModalOpen);

  return (
    <div className="flex-1 flex items-center justify-center">
      <PairingHub
        {...props}
        joinModalOpen={joinModalOpen}
        onSetJoinModalOpen={setJoinModalOpen}
      />
    </div>
  );
};
