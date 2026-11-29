import { LogOut, Settings } from "lucide-react";
import React from "react";
import { FileStreamMark } from "../../assets/FileStreamMark.js";
import type { ConnectionPhase } from "../../hooks/useConnectionState.js";
import { useUIStore } from "../../stores/useUIStore.js";
import { ThemeSwitch, Tooltip } from "../ui/UiverseControls.js";

interface AppShellProps {
  phase: ConnectionPhase;
  isConnected: boolean;
  remotePeerId: string | null;
  onOpenSettings: () => void;
  onDisconnect: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  isConnected,
  onOpenSettings,
  onDisconnect,
  children,
}) => {
  const announcement = useUIStore((s) => s.announcement);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--fs-bg)] text-[var(--fs-text)] theme-surface-transition">
      {/* Screen-reader live region */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Compact Top Header (hidden on desktop when Library sidebar is active) */}
      <header
        className={`sticky top-0 z-30 h-14 px-4 sm:px-6 flex items-center justify-between gap-3 bg-[var(--fs-bg)]/90 backdrop-blur-md border-b border-[var(--fs-border)]/70 ${
          isConnected ? "md:hidden" : ""
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FileStreamMark size={22} />
          <span className="font-display text-[15px] font-semibold tracking-tight text-[var(--fs-text)]">
            FileStream
          </span>
          {isConnected && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--fs-elevated)] text-[11px] font-medium text-[var(--fs-text-secondary)]"
              data-testid="connection-status-pill"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--fs-connected)]" />
              <span>Connected</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ThemeSwitch />

          {isConnected && (
            <Tooltip label="Disconnect">
              <button
                type="button"
                onClick={onDisconnect}
                aria-label="Disconnect"
                data-testid="btn-disconnect"
                className="inline-flex items-center justify-center w-9 h-9 rounded-[10px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] text-[var(--fs-text-secondary)] hover:text-[var(--fs-danger)] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </Tooltip>
          )}

          <Tooltip label="Settings">
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              data-testid="btn-open-settings"
              className="inline-flex items-center justify-center w-9 h-9 rounded-[10px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0">{children}</main>

      {/* Discreet Footer Credit on Pairing / Mobile */}
      {!isConnected && (
        <footer className="py-3 px-6 flex items-center justify-center text-[11px] text-[var(--fs-text-secondary)]">
          <span>Built by Jagan Sakthivel</span>
        </footer>
      )}
    </div>
  );
};
