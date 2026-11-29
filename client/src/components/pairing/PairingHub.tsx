import {
  AlertCircle,
  Check,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import QRCode from "qrcode";
import React, { useEffect, useRef, useState } from "react";
import { FileStreamMark } from "../../assets/FileStreamMark.js";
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
import { DeviceBridgeIllustration } from "./DeviceBridgeIllustration.js";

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
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pinDigits, setPinDigits] = useState<string[]>(["", "", "", ""]);
  const [joiningBusy, setJoiningBusy] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const pinInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoCreatedRef = useRef(false);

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
      width: 200,
      margin: 1,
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
    <div className="flex-1 flex items-center justify-center px-4 py-6 sm:px-6 md:py-10">
      <div className="w-full max-w-[1040px] grid grid-cols-1 md:grid-cols-[1.08fr_0.92fr] gap-5 md:gap-7 items-stretch">
        {/* Left Hero Column (V6 Asymmetrical Editorial Composition) */}
        <motion.section
          initial={reducedMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24 }}
          className="rounded-[24px] bg-[var(--fs-hero)] border border-[var(--fs-border)]/80 p-6 sm:p-9 flex flex-col justify-between gap-6 theme-surface-transition"
        >
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--fs-surface)]/80 border border-[var(--fs-border)] text-xs font-medium text-[var(--fs-text-secondary)]">
              <FileStreamMark size={16} />
              <span>Private device link</span>
            </div>

            <div className="space-y-3">
              <h1 className="font-display text-[32px] sm:text-[42px] md:text-[44px] font-semibold leading-[1.08] text-[var(--fs-text)]">
                Connect your devices.
              </h1>
              <p className="text-[15px] sm:text-base leading-relaxed text-[var(--fs-text-secondary)] max-w-[38ch]">
                Browse photos and watch videos straight from your phone or computer — full quality, no cloud upload.
              </p>
            </div>
          </div>

          <div className="hidden md:flex items-center justify-center pt-2">
            <DeviceBridgeIllustration isConnected={phase === "connected"} />
          </div>
        </motion.section>

        {/* Right Pairing Action Column */}
        <motion.section
          initial={reducedMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.04 }}
          className="rounded-[24px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-card)] p-6 sm:p-8 flex flex-col justify-between gap-6 theme-surface-transition"
        >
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
              {/* QR Pairing */}
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="text-sm font-medium text-[var(--fs-text)]">
                  Scan to connect
                </div>

                <div
                  className="p-3 rounded-[18px] bg-white border border-[var(--fs-border)] shadow-[var(--fs-shadow-sm)]"
                  data-testid="pairing-qr-box"
                >
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Scan this QR code to connect your device"
                      className="w-[164px] h-[164px] sm:w-[176px] sm:h-[176px] block"
                    />
                  ) : (
                    <div className="w-[164px] h-[164px] sm:w-[176px] sm:h-[176px] flex items-center justify-center bg-[#F8F7F3] rounded-[10px]">
                      <LoadingPulse />
                    </div>
                  )}
                </div>
              </div>

              {/* Divider */}
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-[var(--fs-border)]" />
                <span className="text-xs text-[var(--fs-text-secondary)]">
                  Or use this code
                </span>
                <div className="flex-1 h-px bg-[var(--fs-border)]" />
              </div>

              {/* 4 Physical Keycaps + Copy + Regenerate */}
              <div className="flex flex-col items-center gap-3.5">
                <div
                  className="flex items-center justify-center gap-2.5 sm:gap-3"
                  data-testid="pairing-pin-display"
                  aria-label={session?.pin ? `Connection code ${session.pin}` : "Generating code"}
                >
                  {pinChars.map((digit, i) => (
                    <PinKeycap key={i} digit={digit} index={i} />
                  ))}
                </div>

                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {session?.pin && (
                    <CopyCheckButton
                      value={session.pin}
                      label="Copy code"
                      copiedLabel="Copied"
                      testId="btn-copy-pin"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRegenerate()}
                    disabled={!session || regenBusy}
                    data-testid="btn-regenerate-pin"
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] text-xs font-medium text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] active:translate-y-[1px] transition-all cursor-pointer disabled:opacity-45"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${regenBusy ? "animate-spin" : ""}`} />
                    <span>New code</span>
                  </button>
                </div>

                {statusText && (
                  <div className="flex items-center gap-2 text-xs text-[var(--fs-text-secondary)] pt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--fs-accent)] animate-pulse" />
                    <span>{statusText}</span>
                  </div>
                )}
              </div>

              {/* Join with a PIN button */}
              <div className="pt-2 border-t border-[var(--fs-border)]/70">
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => onSetJoinModalOpen(true)}
                  data-testid="btn-open-join-pin"
                  className="w-full"
                >
                  <KeyRound className="w-4 h-4 text-[var(--fs-accent)]" />
                  <span>Join with a code</span>
                </Button>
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
