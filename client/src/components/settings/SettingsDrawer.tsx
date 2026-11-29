import { ChevronDown, ChevronRight, X } from "lucide-react";
import React, { useEffect, useState } from "react";
import { useEngine } from "../../app/providers/EngineProvider.js";
import type { EngineDiagnosticsSnapshot } from "../../core/diagnostics/PerformanceMonitor.js";
import type { ConnectionPhase } from "../../hooks/useConnectionState.js";
import {
  type ReducedMotionPreference,
  useUIStore,
} from "../../stores/useUIStore.js";
import { formatBytes, formatRate } from "../../utils/format.js";
import { Button, Kbd } from "../ui/Primitives.js";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  phase: ConnectionPhase;
  remotePeerId: string | null;
  onDisconnect: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  onClose,
  phase,
  remotePeerId,
  onDisconnect,
}) => {
  const engine = useEngine();
  const deviceName = useUIStore((s) => s.deviceName);
  const setDeviceName = useUIStore((s) => s.setDeviceName);
  const reducedMotion = useUIStore((s) => s.reducedMotion);
  const setReducedMotion = useUIStore((s) => s.setReducedMotion);
  const diagnosticsExpanded = useUIStore((s) => s.diagnosticsExpanded);
  const setDiagnosticsExpanded = useUIStore((s) => s.setDiagnosticsExpanded);

  const [diag, setDiag] = useState<EngineDiagnosticsSnapshot | null>(null);

  useEffect(() => {
    if (!open || !diagnosticsExpanded) return;
    let cancelled = false;
    const poll = () => {
      void engine.getDiagnostics().then((snap) => {
        if (!cancelled) setDiag(snap);
      });
    };
    poll();
    const id = setInterval(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [open, diagnosticsExpanded, engine]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const progDiag = engine.playback.progressivePlayback.getDiagnostics();
  const seekDiag = engine.playback.progressivePlayback.getSeekDiagnostics();
  const castSnap = engine.casting.getSnapshot();

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Settings and diagnostics"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="settings-drawer"
    >
      <div className="w-full max-w-[380px] h-full bg-[#171717] border-l border-[#262626] flex flex-col overflow-hidden">
        <div className="h-14 px-5 border-b border-[#262626] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#EDEDED]">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            data-testid="btn-close-settings"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[#888888] hover:text-[#EDEDED] hover:bg-[#242424]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Device Name */}
          <section className="space-y-2">
            <label
              htmlFor="fs-device-name"
              className="block text-xs font-medium text-[#B3B3B3]"
            >
              Device name
            </label>
            <input
              id="fs-device-name"
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              maxLength={32}
              className="w-full h-9 px-3 rounded-[8px] bg-[#0B0B0B] border border-[#262626] text-sm text-[#EDEDED] focus:border-[#363636] focus:outline-none"
            />
          </section>

          {/* Connection Info */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[#B3B3B3]">Connection</div>
            <div className="p-3 rounded-[10px] bg-[#0B0B0B] border border-[#262626] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#888888]">Status</span>
                <span className="font-mono-tech text-[#EDEDED]">{phase}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#888888]">Peer ID</span>
                <span className="font-mono-tech text-[#EDEDED] tabular-nums">
                  {remotePeerId ?? "None"}
                </span>
              </div>
            </div>
            {phase !== "idle" && phase !== "disconnected" && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                className="w-full"
                onClick={() => {
                  onDisconnect();
                  onClose();
                }}
              >
                Disconnect session
              </Button>
            )}
          </section>

          {/* Reduced Motion */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[#B3B3B3]">Motion</div>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[10px] bg-[#0B0B0B] border border-[#262626]">
              {(["system", "on", "off"] as ReducedMotionPreference[]).map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setReducedMotion(pref)}
                  className={`h-7 rounded-[7px] text-xs font-medium capitalize transition-colors ${
                    reducedMotion === pref
                      ? "bg-[#242424] text-[#EDEDED] border border-[#363636]"
                      : "text-[#888888] hover:text-[#EDEDED]"
                  }`}
                >
                  {pref === "on" ? "Reduced" : pref === "off" ? "Full" : "System"}
                </button>
              ))}
            </div>
          </section>

          {/* Keyboard Shortcuts */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[#B3B3B3]">
              Theater shortcuts
            </div>
            <div className="p-3 rounded-[10px] bg-[#0B0B0B] border border-[#262626] space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#888888]">Play / Pause</span>
                <Kbd>Space</Kbd>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#888888]">Skip ±10s</span>
                <div className="flex gap-1">
                  <Kbd>←</Kbd>
                  <Kbd>→</Kbd>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#888888]">Fullscreen</span>
                <Kbd>F</Kbd>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#888888]">Mute</span>
                <Kbd>M</Kbd>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#888888]">Exit theater</span>
                <Kbd>Esc</Kbd>
              </div>
            </div>
          </section>

          {/* Optional Advanced Diagnostics */}
          <section className="space-y-2">
            <button
              type="button"
              onClick={() => setDiagnosticsExpanded(!diagnosticsExpanded)}
              data-testid="btn-toggle-diagnostics"
              className="w-full flex items-center justify-between text-xs font-medium text-[#B3B3B3] hover:text-[#EDEDED]"
            >
              <span>Advanced diagnostics</span>
              {diagnosticsExpanded ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>

            {diagnosticsExpanded && diag && (
              <div
                className="p-3 rounded-[10px] bg-[#0B0B0B] border border-[#262626] space-y-1.5 text-[11px] font-mono-tech tabular-nums"
                data-testid="diagnostics-panel"
              >
                <DiagRow label="ICE state" value={diag.iceState} />
                <DiagRow label="Candidate" value={diag.selectedCandidateType ?? "n/a"} />
                <DiagRow
                  label="Measured RTT"
                  value={diag.rttMs !== null ? `${diag.rttMs.toFixed(1)} ms` : "n/a"}
                />
                <DiagRow label="WebRTC state" value={diag.rtcState} />
                <DiagRow label="Throughput" value={formatRate(diag.throughputBytesPerSec ?? 0)} />
                <DiagRow label="Bytes recv" value={formatBytes(diag.bytesReceived)} />
                <DiagRow
                  label="Playback buffer"
                  value={`${progDiag.bufferAheadSec.toFixed(1)} s`}
                />
                <DiagRow
                  label="Seek latency"
                  value={
                    seekDiag.seekLatencyMs !== null
                      ? `${seekDiag.seekLatencyMs.toFixed(0)} ms`
                      : "n/a"
                  }
                />
                <DiagRow label="Casting state" value={`${castSnap.state} (${castSnap.role})`} />
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

const DiagRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-2">
    <span className="text-[#888888]">{label}</span>
    <span className="text-[#EDEDED]">{value}</span>
  </div>
);
