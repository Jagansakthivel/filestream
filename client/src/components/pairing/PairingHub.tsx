import {
  AlertCircle,
  Check,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import QRCode from "qrcode";
import React, { useEffect, useRef, useState } from "react";
import { PairingDeviceArtwork } from "./PairingDeviceArtwork.js";
import { useUIStore } from "../../stores/useUIStore.js";
import type { RoomSessionInfo } from "../../core/connection/ConnectionState.js";
import type {
  ConnectionErrorInfo,
  ConnectionPhase,
  PendingGuestInfo,
} from "../../hooks/useConnectionState.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { Button } from "../ui/Primitives.js";
import {
  CopyCheckButton,
  LoadingPulse,
  PinKeycap,
} from "../ui/UiverseControls.js";

interface PairingHubProps {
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
  joinModalOpen: boolean;
  onSetJoinModalOpen: (open: boolean) => void;
}

export const PairingHub: React.FC<PairingHubProps> = ({
  phase,
  session,
  pendingGuest,
  errorInfo,
  onCreateRoom,
  onJoinWithPin,
  onApproveGuest,
  onDeclineGuest,
  onRegeneratePin,
  onClearError,
  joinModalOpen,
  onSetJoinModalOpen,
}) => {
  const reducedMotion = useReducedMotion();
  const openSettings = useUIStore((s) => s.setSettingsOpen);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pinDigits, setPinDigits] = useState<string[]>(["", "", "", ""]);
  const [joiningBusy, setJoiningBusy] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const pinInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoCreatedRef = useRef(typeof window !== "undefined" && new URLSearchParams(window.location.search).has("qr"));

  // Auto-create room on initial mount so QR & 4-digit code appear immediately
  useEffect(() => {
    if (autoCreatedRef.current) return;
    if (!session && phase === "idle" && !errorInfo) {
      autoCreatedRef.current = true;
      void onCreateRoom().catch(() => {
        // Error surfaced via errorInfo
      });
    }
  }, [session, phase, errorInfo, onCreateRoom]);

  // Generate QR code from the actual invitation token & origin
  useEffect(() => {
    if (!session?.qrToken || typeof window === "undefined") {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set("qr", session.qrToken);

    QRCode.toDataURL(url.toString(), {
      width: 400,
      margin: 4,
      errorCorrectionLevel: "M",
      color: {
        dark: "#111211",
        light: "#FFFFFF",
      },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [session?.qrToken]);

  useEffect(() => {
    if (joinModalOpen) {
      setPinDigits(["", "", "", ""]);
      setTimeout(() => pinInputRefs.current[0]?.focus(), 60);
    }
  }, [joinModalOpen]);

  const pinChars = session?.pin ? session.pin.split("").slice(0, 4) : ["—", "—", "—", "—"];

  const handlePinDigitChange = (idx: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = [...pinDigits];
      next[idx] = "";
      setPinDigits(next);
      return;
    }
    if (cleaned.length > 1) {
      const chars = cleaned.slice(0, 4).split("");
      const next = ["", "", "", ""];
      chars.forEach((c, i) => {
        next[i] = c;
      });
      setPinDigits(next);
      const focusIdx = Math.min(3, chars.length);
      pinInputRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...pinDigits];
    next[idx] = cleaned;
    setPinDigits(next);
    if (idx < 3) {
      pinInputRefs.current[idx + 1]?.focus();
    }
  };

  const handlePinKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !pinDigits[idx] && idx > 0) {
      pinInputRefs.current[idx - 1]?.focus();
    } else if (e.key === "Enter" && pinDigits.every((d) => d.length === 1)) {
      void submitPinJoin();
    }
  };

  const submitPinJoin = async () => {
    const code = pinDigits.join("");
    if (code.length !== 4 || joiningBusy) return;
    setJoiningBusy(true);
    try {
      await onJoinWithPin(code);
      onSetJoinModalOpen(false);
    } catch {
      // The connection hook exposes the failure through errorInfo.
    } finally {
      setJoiningBusy(false);
    }
  };

  const handleApprove = async () => {
    setApprovalBusy(true);
    try {
      await onApproveGuest();
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleDecline = async () => {
    setApprovalBusy(true);
    try {
      await onDeclineGuest();
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleRegenerate = async () => {
    if (regenBusy) return;
    setRegenBusy(true);
    try {
      await onRegeneratePin();
    } finally {
      setRegenBusy(false);
    }
  };

  const isConnectingFlow =
    phase === "creating-room" ||
    phase === "joining" ||
    phase === "awaiting-approval" ||
    phase === "connecting" ||
    phase === "establishing-channel" ||
    phase === "reconnecting";

  const statusText =
    phase === "creating-room"
      ? "Preparing your code..."
      : phase === "waiting-for-peer"
        ? "Waiting for another device..."
        : phase === "joining"
          ? "Checking code..."
          : phase === "awaiting-approval"
            ? "Waiting for approval on the other device..."
            : phase === "connecting" || phase === "establishing-channel"
              ? "Connecting devices..."
              : phase === "reconnecting"
                ? "Reconnecting..."
                : phase === "expired"
                  ? "This code expired"
                  : null;

  return (
    <div className="v6-pairing">
      <div className="v6-pair-grid">
        <motion.section initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="v6-pair-hero">
          <div>
            <h1>Connect your<br />devices.</h1>
            <p className="v6-hero-desktop">Open your photos and videos on another screen.</p>
            <p className="v6-hero-mobile">Photos and videos, on either screen.</p>
          </div>
          <div className="v6-pair-schematic" aria-hidden="true">
            <PairingDeviceArtwork />
          </div>
          <div className="v6-pair-instructions">
            <p>01&nbsp;&nbsp; Open FileStream on the other device.</p>
            <p>02&nbsp;&nbsp; Scan the code or enter the PIN.</p>
          </div>
        </motion.section>
        <motion.section initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="v6-pair-actions">
          {/* Error Banner */}
          {errorInfo && (
            <div
              role="alert"
              data-testid="pairing-error-banner"
              className="rounded-[14px] bg-[var(--fs-danger-bg)] border border-[var(--fs-danger-border)] p-4 flex items-start gap-3"
            >
              <AlertCircle className="w-4 h-4 text-[var(--fs-danger)] shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold text-[var(--fs-text)]">
                  {errorInfo.title}
                </div>
                <p className="text-xs text-[var(--fs-text-secondary)] mt-0.5 leading-relaxed">
                  {errorInfo.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClearError();
                  void onCreateRoom().catch(() => { /* Error shown through errorInfo. */ });
                }}
                className="text-xs font-medium text-[var(--fs-accent)] hover:underline shrink-0 cursor-pointer"
              >
                Try again
              </button>
            </div>
          )}

          {/* Connecting / Awaiting Approval Overlay State */}
          {isConnectingFlow ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10 space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[var(--fs-elevated)] border border-[var(--fs-border)] flex items-center justify-center">
                <LoadingPulse className="h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-xl font-semibold text-[var(--fs-text)]">
                  {statusText || "Connecting..."}
                </h2>
                <p className="text-xs text-[var(--fs-text-secondary)] max-w-[28ch] mx-auto">
                  Keep both devices open while they connect.
                </p>
              </div>
            </div>
          ) : phase === "expired" ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10 space-y-4">
              <h2 className="font-display text-xl font-semibold text-[var(--fs-text)]">
                This code expired
              </h2>
              <p className="text-xs text-[var(--fs-text-secondary)] max-w-[30ch]">
                Generate a fresh code to connect a new device.
              </p>
              <Button variant="primary" onClick={() => void onCreateRoom().catch(() => { /* Error shown through errorInfo. */ })}>
                <RefreshCw className="w-4 h-4" />
                <span>New code</span>
              </Button>
            </div>
          ) : (
            <>
              <div className="v6-pair-scan">
                <h2>Scan to connect</h2>
                <p>Open your camera and scan this code.</p>
                <div className="v6-qr-paper" data-testid="pairing-qr-box">
                  {qrDataUrl ? (
                    <img src={qrDataUrl} alt="Scan this QR code to connect your device" data-testid="pairing-qr-image" />
                  ) : (
                    <div className="v6-qr-loading" aria-label="Generating QR code"><LoadingPulse /></div>
                  )}
                </div>
              </div>
              <div className="v6-pair-code">
                <p className="v6-pin-label">Or use this code</p>
                <div className="v6-pin-display" data-testid="pairing-pin-display" aria-label={session?.pin ? `Connection code ${session.pin}` : "Generating code"}>
                  {pinChars.map((digit, i) => <PinKeycap key={i} digit={digit} index={i} />)}
                </div>
                {session?.pin && <CopyCheckButton value={session.pin} label="Copy PIN" copiedLabel="Copied" testId="btn-copy-pin" className="v6-copy-pin" />}
                <Button type="button" variant="secondary" size="lg" onClick={() => onSetJoinModalOpen(true)} data-testid="btn-open-join-pin" className="v6-join-pin">
                  <img className="v6-light-asset" src="/figma-v6/arrow-light.svg" alt="" />
                  <img className="v6-dark-asset" src="/figma-v6/arrow-dark.svg" alt="" />
                  <span>Join with a PIN</span>
                </Button>
                <button type="button" onClick={() => void handleRegenerate().catch(() => {})} disabled={!session || regenBusy} data-testid="btn-regenerate-pin" className="v6-new-pin">New PIN</button>
                <div className="v6-pair-status">
                  <span role="status">{statusText ?? "Waiting for another device…"}</span>
                  <button type="button" onClick={() => openSettings(true)} data-testid="btn-open-settings">Settings</button>
                </div>
              </div>
            </>
          )}
        </motion.section>
      </div>

      {/* Host Approval Modal */}
      <AnimatePresence>
        {phase === "approval-required" && pendingGuest && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Approve connecting device"
            data-testid="host-approval-dialog"
          >
            <motion.div
              initial={reducedMotion ? false : { scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={reducedMotion ? undefined : { scale: 0.96, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="w-full max-w-[380px] rounded-[20px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-popover)] p-6 space-y-5"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[var(--fs-hero)] border border-[var(--fs-border)] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-[var(--fs-accent)]" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-semibold text-[var(--fs-text)]">
                    Another device wants to connect
                  </h2>
                  <p className="text-[13px] text-[var(--fs-text-secondary)] leading-relaxed">
                    Allow this device to browse your shared photos and videos?
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={approvalBusy}
                  onClick={() => void handleDecline()}
                  data-testid="btn-decline-guest"
                >
                  Decline
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={approvalBusy}
                  onClick={() => void handleApprove()}
                  data-testid="btn-approve-guest"
                >
                  <Check className="w-4 h-4" />
                  <span>{approvalBusy ? "Connecting..." : "Allow"}</span>
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Join with a Code Modal */}
      <AnimatePresence>
        {joinModalOpen && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Enter 4-digit code"
            data-testid="join-pin-modal"
          >
            <motion.div
              initial={reducedMotion ? false : { scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={reducedMotion ? undefined : { scale: 0.96, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="w-full max-w-[380px] rounded-[20px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-popover)] p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--fs-text)]">
                    Enter 4-digit code
                  </h2>
                  <p className="text-xs text-[var(--fs-text-secondary)] mt-1">
                    Type the code shown on your other device.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSetJoinModalOpen(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-center gap-3 py-1">
                {pinDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      pinInputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={digit}
                    onChange={(e) => handlePinDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handlePinKeyDown(idx, e)}
                    aria-label={`Code digit ${idx + 1}`}
                    data-testid={`pin-input-${idx}`}
                    className="w-13 h-15 rounded-[12px] bg-[var(--fs-bg)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-keycap)] text-center font-mono-tech text-2xl font-semibold text-[var(--fs-text)] focus:outline-none focus:border-[var(--fs-accent)]"
                  />
                ))}
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => onSetJoinModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={!pinDigits.every((d) => d.length === 1) || joiningBusy}
                  onClick={() => void submitPinJoin()}
                  data-testid="btn-submit-pin"
                >
                  {joiningBusy ? "Connecting..." : "Connect"}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
