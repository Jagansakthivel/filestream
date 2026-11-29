import { LogOut, Settings, Wifi, WifiOff } from "lucide-react";
import React from "react";
import { FileStreamMark } from "../../assets/FileStreamMark.js";
import type { ConnectionPhase } from "../../hooks/useConnectionState.js";
import { useUIStore } from "../../stores/useUIStore.js";

interface AppShellProps {
  phase: ConnectionPhase;
  isConnected: boolean;
  remotePeerId: string | null;
  onOpenSettings: () => void;
  onDisconnect: () => void;
  children: React.ReactNode;
}

function getStatusLabel(phase: ConnectionPhase): {
  text: string;
  tone: "connected" | "pending" | "error" | "idle";
} {
  switch (phase) {
    case "connected":
      return { text: "Direct P2P", tone: "connected" };
    case "creating-room":
      return { text: "Creating room", tone: "pending" };
    case "waiting-for-peer":
      return { text: "Waiting for peer", tone: "pending" };
    case "approval-required":
      return { text: "Approval required", tone: "pending" };
    case "joining":
    case "awaiting-approval":
      return { text: "Awaiting host", tone: "pending" };
    case "connecting":
      return { text: "Connecting", tone: "pending" };
    case "establishing-channel":
      return { text: "Securing channel", tone: "pending" };
    case "reconnecting":
      return { text: "Reconnecting", tone: "pending" };
    case "failed":
    case "expired":
      return { text: phase === "expired" ? "Room expired" : "Connection failed", tone: "error" };
    case "disconnected":
      return { text: "Disconnected", tone: "idle" };
    default:
      return { text: "Ready to pair", tone: "idle" };
  }
}

export const AppShell: React.FC<AppShellProps> = ({
  phase,
  isConnected,
  remotePeerId,
  onOpenSettings,
  onDisconnect,
  children,
}) => {
  const deviceName = useUIStore((s) => s.deviceName);
  const status = getStatusLabel(phase);

  const dotClass =
    status.tone === "connected"
      ? "bg-[#22C55E]"
      : status.tone === "pending"
      ? "bg-[#F59E0B]"
      : status.tone === "error"
      ? "bg-[#EF4444]"
      : "bg-[#5A5A5A]";

  return (
    <div className="min-h-dvh flex flex-col bg-[#0E0E0E] text-[#EDEDED] overflow-x-clip">
      <header className="sticky top-0 z-30 h-14 border-b border-[#262626] bg-[#0E0E0E]/95 backdrop-blur-md">
        <div className="h-full max-w-[1600px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Left: Brand Mark & Wordmark */}
          <div className="flex items-center gap-2.5 min-w-0">
            <FileStreamMark size={24} className="shrink-0" />
            <span className="text-[15px] font-semibold tracking-tight text-[#EDEDED]">
              FileStream
            </span>
            <span className="hidden md:inline-block text-xs text-[#5A5A5A] pl-1.5 border-l border-[#262626]">
              Local media. Direct connection.
            </span>
          </div>

          {/* Right: Live P2P Status, Device Info, Settings, Disconnect */}
          <div className="flex items-center gap-2">
            <div
              className="inline-flex items-center gap-2 h-8 px-2.5 rounded-[8px] bg-[#171717] border border-[#262626] text-xs"
              role="status"
              aria-live="polite"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
              {isConnected ? (
                <Wifi className="w-3.5 h-3.5 text-[#22C55E] hidden sm:block" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-[#888888] hidden sm:block" aria-hidden="true" />
              )}
              <span className="text-[#EDEDED] font-medium truncate max-w-[140px]">
                {status.text}
              </span>
              {isConnected && remotePeerId && (
                <span className="hidden lg:inline font-mono-tech text-[11px] text-[#888888] pl-1.5 border-l border-[#262626]">
                  {deviceName} ↔ Peer
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open settings"
              data-testid="btn-open-settings"
              className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] bg-[#171717] border border-[#262626] text-[#B3B3B3] hover:text-[#EDEDED] hover:border-[#363636] transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>

            {phase !== "idle" && phase !== "disconnected" && (
              <button
                type="button"
                onClick={onDisconnect}
                aria-label="Disconnect session"
                data-testid="btn-disconnect"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] bg-[#171717] border border-[#262626] text-xs font-medium text-[#B3B3B3] hover:text-[#F87171] hover:border-[#7F1D1D] transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Disconnect</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col min-h-0">{children}</main>

      <footer className="border-t border-[#262626]/60 py-3 px-4 sm:px-6 text-center sm:text-left">
        <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#5A5A5A]">
          <span>FileStream · Direct WebRTC peer-to-peer media</span>
          <span>Built by Jagan Sakthivel</span>
        </div>
      </footer>
    </div>
  );
};
