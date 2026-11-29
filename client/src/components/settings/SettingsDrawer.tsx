import {
  ChevronDown,
  ChevronRight,
  Laptop,
  LogOut,
  Monitor,
  Moon,
  Sun,
  Wrench,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import React, { useEffect, useState } from "react";
import { useEngine } from "../../app/providers/EngineProvider.js";
import type { ConnectionPhase } from "../../hooks/useConnectionState.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useTheme } from "../../hooks/useTheme.js";
import { useUIStore, type ThemePreference } from "../../stores/useUIStore.js";
import { Button } from "../ui/Primitives.js";
import { ToggleSwitch } from "../ui/UiverseControls.js";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  phase: ConnectionPhase;
  remotePeerId: string | null;
  onDisconnect: () => void;
}

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: React.ReactNode;
}> = [
  { value: "light", label: "Light", icon: <Sun className="w-3.5 h-3.5" /> },
  { value: "dark", label: "Dark", icon: <Moon className="w-3.5 h-3.5" /> },
  { value: "system", label: "System", icon: <Monitor className="w-3.5 h-3.5" /> },
];

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  onClose,
  phase,
  remotePeerId,
  onDisconnect,
}) => {
  const engine = useEngine();
  const reducedMotion = useReducedMotion();
  const { preference: themePref, setPreference: setThemePref } = useTheme();

  const deviceName = useUIStore((s) => s.deviceName);
  const setDeviceName = useUIStore((s) => s.setDeviceName);
  const reducedMotionPref = useUIStore((s) => s.reducedMotion);
  const setReducedMotion = useUIStore((s) => s.setReducedMotion);
  const diagnosticsExpanded = useUIStore((s) => s.diagnosticsExpanded);
  const setDiagnosticsExpanded = useUIStore((s) => s.setDiagnosticsExpanded);
  const serverUrl = useUIStore((s) => s.serverUrl);

  const [draftName, setDraftName] = useState(deviceName);

  useEffect(() => {
    setDraftName(deviceName);
  }, [deviceName, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const snap = engine.session.getSnapshot();

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          data-testid="settings-panel"
        >
          <motion.div
            initial={reducedMotion ? false : { scale: 0.97, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { scale: 0.97, opacity: 0, y: 8 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] max-h-[86vh] overflow-y-auto rounded-[20px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-popover)] p-6 space-y-5 theme-surface-transition"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold text-[var(--fs-text)]">
                Settings
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="w-8 h-8 rounded-[9px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Device Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="settings-device-name"
                className="text-xs font-medium text-[var(--fs-text-secondary)] flex items-center gap-1.5"
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>Device name</span>
              </label>
              <input
                id="settings-device-name"
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={() => setDeviceName(draftName)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setDeviceName(draftName);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className="w-full h-10 px-3 rounded-[10px] bg-[var(--fs-bg)] border border-[var(--fs-border)] text-[13px] text-[var(--fs-text)] focus:outline-none focus:border-[var(--fs-accent)]"
              />
            </div>

            {/* Appearance (Light / Dark / System) */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--fs-text-secondary)]">
                Appearance
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[12px] bg-[var(--fs-elevated)] border border-[var(--fs-border)]">
                {THEME_OPTIONS.map((opt) => {
                  const active = themePref === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setThemePref(opt.value)}
                      data-testid={`theme-option-${opt.value}`}
                      className={`flex items-center justify-center gap-1.5 h-8 rounded-[9px] text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--fs-surface)] text-[var(--fs-text)] shadow-sm border border-[var(--fs-border)]"
                          : "text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)]"
                      }`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Motion Preference */}
            <div className="border-t border-[var(--fs-border)]/70 pt-3">
              <ToggleSwitch
                checked={reducedMotionPref === "on"}
                onChange={(checked) => setReducedMotion(checked ? "on" : "system")}
                label="Reduce motion"
                description="Minimize interface transitions and animations"
                testId="toggle-reduced-motion"
              />
            </div>

            {/* Keyboard Shortcuts */}
            <div className="border-t border-[var(--fs-border)]/70 pt-4 space-y-2">
              <div className="text-xs font-medium text-[var(--fs-text-secondary)]">
                Keyboard shortcuts
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <ShortcutRow keys="Space" label="Play / Pause" />
                <ShortcutRow keys="← / →" label="Skip 10s" />
                <ShortcutRow keys="F" label="Fullscreen" />
                <ShortcutRow keys="M" label="Mute" />
                <ShortcutRow keys="Esc" label="Close viewer" />
              </div>
            </div>

            {/* Troubleshooting (Collapsed by default) */}
            <div className="border-t border-[var(--fs-border)]/70 pt-3">
              <button
                type="button"
                onClick={() => setDiagnosticsExpanded(!diagnosticsExpanded)}
                data-testid="btn-toggle-troubleshooting"
                className="w-full flex items-center justify-between py-1.5 text-xs font-medium text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Troubleshooting</span>
                </span>
                {diagnosticsExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </button>

              {diagnosticsExpanded && (
                <div
                  className="mt-2.5 p-3 rounded-[12px] bg-[var(--fs-bg)] border border-[var(--fs-border)] space-y-1.5 font-mono-tech text-[11px] text-[var(--fs-text-secondary)]"
                  data-testid="troubleshooting-details"
                >
                  <div className="flex justify-between gap-2">
                    <span>Phase</span>
                    <span className="text-[var(--fs-text)]">{phase}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>ICE / RTC</span>
                    <span className="text-[var(--fs-text)]">
                      {snap.iceState} / {snap.rtcState}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Channels</span>
                    <span className="text-[var(--fs-text)]">
                      {snap.controlChannelState} / {snap.mediaChannelState}
                    </span>
                  </div>
                  {remotePeerId && (
                    <div className="flex justify-between gap-2">
                      <span>Peer ID</span>
                      <span className="text-[var(--fs-text)] truncate max-w-[180px]">
                        {remotePeerId}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span>Signaling</span>
                    <span className="text-[var(--fs-text)] truncate max-w-[200px]">
                      {serverUrl}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Disconnect */}
            {remotePeerId && (
              <div className="border-t border-[var(--fs-border)]/70 pt-4">
                <Button
                  type="button"
                  variant="danger"
                  size="md"
                  onClick={() => {
                    onDisconnect();
                    onClose();
                  }}
                  data-testid="btn-settings-disconnect"
                  className="w-full"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Disconnect device</span>
                </Button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const ShortcutRow: React.FC<{ keys: string; label: string }> = ({ keys, label }) => (
  <div className="flex items-center justify-between gap-2 py-0.5">
    <span className="text-[var(--fs-text-secondary)]">{label}</span>
    <kbd className="px-1.5 py-0.5 rounded-[6px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] font-mono-tech text-[10px] text-[var(--fs-text)]">
      {keys}
    </kbd>
  </div>
);
