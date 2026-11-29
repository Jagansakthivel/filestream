import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserCheck,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import React, { useEffect, useRef, useState } from "react";
import type { RoomSessionInfo } from "../../core/connection/ConnectionState.js";
import type {
  ConnectionErrorInfo,
  ConnectionPhase,
  PendingGuestInfo,
} from "../../hooks/useConnectionState.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { formatCountdown } from "../../utils/format.js";
import { Button, Dialog } from "../ui/Primitives.js";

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
  const [copiedPin, setCopiedPin] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isRegenerating, setIsRegenerating] = useState(false);

  // PIN entry state (4 individual digits)
  const [pinDigits, setPinDigits] = useState<string[]>(["", "", "", ""]);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isSubmittingPin, setIsSubmittingPin] = useState(false);
  const digitRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoCreatedRef = useRef(false);

  // Auto-create host room on initial idle load if not joining via QR
  useEffect(() => {
    if (autoCreatedRef.current) return;
    if (phase === "idle" && !session && !joinModalOpen) {
      const hasQr =
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).has("qr");
      if (!hasQr) {
        autoCreatedRef.current = true;
        void onCreateRoom().catch(() => {
          // error surfaced via errorInfo
        });
      }
    }
  }, [phase, session, joinModalOpen, onCreateRoom]);

  // Generate real QR code from qrToken + production-compatible origin (never host credentials!)
  useEffect(() => {
    if (!session?.qrToken || typeof window === "undefined") {
      setQrDataUrl(null);
      return;
    }
    const inviteUrl = `${window.location.origin}/?qr=${encodeURIComponent(session.qrToken)}`;
    let cancelled = false;
    QRCode.toDataURL(inviteUrl, {
      width: 196,
      margin: 1,
      color: {
        dark: "#EDEDED",
        light: "#0E0E0E",
      },
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [session?.qrToken]);

  // Countdown tick for PIN expiry
  useEffect(() => {
    if (!session?.pinExpiresAt) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [session?.pinExpiresAt]);

  const handleCopyPin = async () => {
    if (!session?.pin) return;
    try {
      await navigator.clipboard.writeText(session.pin);
      setCopiedPin(true);
      setTimeout(() => setCopiedPin(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRegenerate = async () => {
    setIsRegenerating(true);
    try {
      await onRegeneratePin();
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleDigitChange = (idx: number, val: string) => {
    const cleaned = val.replace(/\D/g, "");
    if (!cleaned) {
      const next = [...pinDigits];
      next[idx] = "";
      setPinDigits(next);
      return;
    }

    if (cleaned.length > 1) {
      // Handle paste of 4 digits
      const chars = cleaned.slice(0, 4).split("");
      const next = ["", "", "", ""];
      chars.forEach((c, i) => {
        next[i] = c;
      });
      setPinDigits(next);
      const focusIdx = Math.min(chars.length, 3);
      digitRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...pinDigits];
    next[idx] = cleaned;
    setPinDigits(next);
    setJoinError(null);
    if (idx < 3) {
      digitRefs.current[idx + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !pinDigits[idx] && idx > 0) {
      digitRefs.current[idx - 1]?.focus();
    }
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const pin = pinDigits.join("");
    if (pin.length !== 4) {
      setJoinError("Enter all 4 digits of the room PIN.");
      return;
    }
    setIsSubmittingPin(true);
    setJoinError(null);
    try {
      await onJoinWithPin(pin);
      onSetJoinModalOpen(false);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Failed to join room");
    } finally {
      setIsSubmittingPin(false);
    }
  };

  const pinChars = session?.pin ? session.pin.split("") : ["–", "–", "–", "–"];
  const isPinExpired =
    Boolean(session?.pinExpiresAt) && (session?.pinExpiresAt ?? 0) <= nowMs;
  const countdownText = formatCountdown(session?.pinExpiresAt, nowMs);

  const isEstablishing =
    phase === "connecting" || phase === "establishing-channel" || phase === "reconnecting";

  return (
    <div className="w-full max-w-[440px] mx-auto px-4 py-6 sm:py-10 flex flex-col items-center">
      {/* Main Tactile Pairing Card */}
      <motion.section
        initial={reducedMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        aria-label="Device pairing"
        className="w-full bg-[#171717] border border-[#262626] rounded-[14px] p-5 sm:p-6 shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[#EDEDED]">
              Connect devices
            </h1>
            <p className="mt-1 text-xs text-[#888888]">
              Scan QR or enter the 4-digit room PIN on your other device.
            </p>
          </div>
          {session?.role === "host" && (
            <span className="shrink-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-[6px] bg-[#242424] border border-[#363636] text-[11px] font-mono-tech text-[#B3B3B3]">
              HOST
            </span>
          )}
        </div>

        {/* Error Alert */}
        {errorInfo && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[10px] bg-[#241616] border border-[#7F1D1D] flex items-start gap-2.5 text-xs"
          >
            <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-[#FCA5A5]">{errorInfo.title}</div>
              <div className="mt-0.5 text-[#D1D5DB] leading-relaxed">{errorInfo.message}</div>
            </div>
            <button
              type="button"
              onClick={onClearError}
              aria-label="Dismiss error"
              className="text-[#9CA3AF] hover:text-[#EDEDED]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Guest Awaiting Approval State */}
        {phase === "awaiting-approval" || phase === "joining" ? (
          <div className="mt-6 py-8 px-4 rounded-[10px] bg-[#0B0B0B] border border-[#262626] text-center">
            <Smartphone className="w-7 h-7 text-[#FF5A1F] mx-auto mb-3" />
            <div className="text-sm font-medium text-[#EDEDED]">
              {phase === "joining" ? "Joining room…" : "Waiting for host approval"}
            </div>
            <p className="mt-1.5 text-xs text-[#888888]">
              Accept the connection prompt on the host device to open the direct P2P channel.
            </p>
          </div>
        ) : isEstablishing ? (
          <div className="mt-6 py-8 px-4 rounded-[10px] bg-[#0B0B0B] border border-[#262626] text-center">
            <ShieldCheck className="w-7 h-7 text-[#22C55E] mx-auto mb-3" />
            <div className="text-sm font-medium text-[#EDEDED]">
              {phase === "establishing-channel"
                ? "Establishing secure P2P channel…"
                : phase === "reconnecting"
                ? "Reconnecting signaling…"
                : "Connecting to peer…"}
            </div>
            <p className="mt-1.5 text-xs font-mono-tech text-[#888888]">
              ICE negotiation &amp; WebRTC DataChannel handshake
            </p>
          </div>
        ) : phase === "connected" ? (
          <div className="mt-6 py-8 px-4 rounded-[10px] bg-[#0B0B0B] border border-[#22C55E]/40 text-center">
            <div className="w-9 h-9 rounded-full bg-[#22C55E]/15 text-[#22C55E] flex items-center justify-center mx-auto mb-3">
              <Check className="w-5 h-5" />
            </div>
            <div className="text-sm font-medium text-[#EDEDED]">Devices paired</div>
            <p className="mt-1 text-xs text-[#888888]">
              Direct WebRTC DataChannels are open.
            </p>
          </div>
        ) : (
          <>
            {/* QR Code with Neutral Scanner Brackets */}
            <div className="mt-5 flex flex-col items-center">
              <div className="relative p-3.5 bg-[#0E0E0E] border border-[#262626] rounded-[12px]">
                {/* Neutral corner scanner brackets */}
                <span className="absolute top-1.5 left-1.5 w-3 h-3 border-t-2 border-l-2 border-[#5A5A5A] rounded-tl-[2px]" aria-hidden="true" />
                <span className="absolute top-1.5 right-1.5 w-3 h-3 border-t-2 border-r-2 border-[#5A5A5A] rounded-tr-[2px]" aria-hidden="true" />
                <span className="absolute bottom-1.5 left-1.5 w-3 h-3 border-b-2 border-l-2 border-[#5A5A5A] rounded-bl-[2px]" aria-hidden="true" />
                <span className="absolute bottom-1.5 right-1.5 w-3 h-3 border-b-2 border-r-2 border-[#5A5A5A] rounded-br-[2px]" aria-hidden="true" />

                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR code to pair another device with this FileStream room"
                    width={176}
                    height={176}
                    className="block rounded-[6px]"
                    data-testid="pairing-qr-image"
                  />
                ) : (
                  <div className="w-[176px] h-[176px] flex items-center justify-center text-xs font-mono-tech text-[#888888]">
                    {phase === "creating-room" ? "Creating room…" : "QR unavailable"}
                  </div>
                )}
              </div>
            </div>

            {/* 12px divider clearance */}
            <div className="my-3 flex items-center gap-3">
              <div className="h-px flex-1 bg-[#262626]" />
              <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#5A5A5A]">
                Room PIN
              </span>
              <div className="h-px flex-1 bg-[#262626]" />
            </div>

            {/* Four 56px Recessed Room PIN Keycaps */}
            <div
              className="flex items-center justify-center gap-2.5"
              aria-label={session?.pin ? `Room PIN ${session.pin.split("").join(" ")}` : "Room PIN"}
              data-testid="pairing-pin-display"
            >
              {pinChars.map((digit, index) => (
                <div
                  key={index}
                  className="w-[56px] h-[56px] fs-keycap rounded-[10px] flex items-center justify-center overflow-hidden"
                >
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={`${index}-${digit}`}
                      initial={reducedMotion ? false : { y: 8, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={reducedMotion ? undefined : { y: -8, opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      className="font-mono-tech text-[24px] font-semibold text-[#EDEDED] tabular-nums"
                    >
                      {digit}
                    </motion.span>
                  </AnimatePresence>
                </div>
              ))}
            </div>

            {/* PIN Actions & Expiry Countdown */}
            <div className="mt-3.5 flex items-center justify-between gap-2 text-xs">
              <div className="font-mono-tech tabular-nums text-[#888888]">
                {session?.pinExpiresAt ? (
                  <span className={isPinExpired ? "text-[#F87171]" : ""}>
                    {isPinExpired ? "PIN expired" : `Expires in ${countdownText}`}
                  </span>
                ) : (
                  <span>Generating…</span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCopyPin}
                  disabled={!session?.pin}
                  data-testid="btn-copy-pin"
                  aria-label="Copy room PIN"
                >
                  {copiedPin ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      <span className="text-[#22C55E]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleRegenerate}
                  disabled={!session?.pin || isRegenerating}
                  data-testid="btn-regenerate-pin"
                  aria-label="Regenerate room PIN"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? "animate-spin" : ""}`} />
                  <span>New PIN</span>
                </Button>
              </div>
            </div>

            {/* Primary Secondary Action: Dark Elevated Join with a PIN */}
            <div className="mt-4 pt-4 border-t border-[#262626] flex flex-col gap-2">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="w-full"
                onClick={() => {
                  setPinDigits(["", "", "", ""]);
                  setJoinError(null);
                  onSetJoinModalOpen(true);
                }}
                data-testid="btn-open-join-pin"
              >
                <KeyRound className="w-4 h-4 text-[#EDEDED]" />
                <span>Join with a PIN</span>
              </Button>

              {(phase === "expired" || phase === "failed" || phase === "disconnected") && (
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={() => void onCreateRoom()}
                  data-testid="btn-create-new-room"
                >
                  Create new room
                </Button>
              )}
            </div>
          </>
        )}

        {/* Useful Local Connection Information */}
        <div className="mt-4 pt-3 border-t border-[#262626]/70 flex items-center justify-between text-[11px] font-mono-tech text-[#888888]">
          <span>Signaling: {typeof window !== "undefined" ? window.location.host : "local"}</span>
          <span>WebRTC DataChannel</span>
        </div>
      </motion.section>

      {/* Host Approval Dialog */}
      <Dialog
        open={Boolean(pendingGuest)}
        onClose={() => void onDeclineGuest()}
        title="Device wants to connect"
        description="Approve only if you initiated this pairing from your other device."
      >
        {pendingGuest && (
          <div className="space-y-4">
            <div className="p-3 rounded-[10px] bg-[#0B0B0B] border border-[#262626] flex items-center gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-[#242424] border border-[#363636] flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4 text-[#FF5A1F]" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#EDEDED] truncate">
                  Peer {pendingGuest.peerId.slice(0, 12)}
                </div>
                <div className="text-xs font-mono-tech text-[#888888]">
                  Method: {pendingGuest.joinMethod === "qr" ? "QR invitation" : "4-digit PIN"}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => void onDeclineGuest()}
                data-testid="btn-decline-guest"
              >
                Decline
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void onApproveGuest()}
                data-testid="btn-approve-guest"
              >
                Approve device
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Join with a PIN Dialog */}
      <Dialog
        open={joinModalOpen}
        onClose={() => onSetJoinModalOpen(false)}
        title="Join with a PIN"
        description="Enter the 4-digit room PIN shown on the host device."
      >
        <form onSubmit={submitPin} className="space-y-4">
          <div className="flex items-center justify-center gap-3">
            {pinDigits.map((digit, idx) => (
              <input
                key={idx}
                ref={(el) => {
                  digitRefs.current[idx] = el;
                }}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                value={digit}
                onChange={(e) => handleDigitChange(idx, e.target.value)}
                onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                aria-label={`PIN digit ${idx + 1}`}
                data-testid={`join-pin-digit-${idx}`}
                className="w-[56px] h-[56px] fs-keycap rounded-[10px] text-center font-mono-tech text-[24px] font-semibold text-[#EDEDED] tabular-nums focus:border-[#FF5A1F] focus:outline-none"
              />
            ))}
          </div>

          {joinError && (
            <div role="alert" className="text-xs text-[#F87171] text-center">
              {joinError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onSetJoinModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isSubmittingPin}
              data-testid="btn-submit-join-pin"
            >
              {isSubmittingPin ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
};
