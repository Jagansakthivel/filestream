import React, { useEffect, useRef } from "react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export const Button: React.FC<ButtonProps> = ({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...props
}) => {
  const base =
    "inline-flex items-center justify-center gap-2 font-medium transition-colors duration-150 select-none disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap";

  const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
    primary:
      "bg-[#FF5A1F] text-[#0E0E0E] font-semibold hover:bg-[#FF6F3B] active:bg-[#E04A14] border border-transparent",
    secondary:
      "bg-[#242424] text-[#EDEDED] border border-[#363636] hover:bg-[#2C2C2C] active:bg-[#1E1E1E]",
    ghost:
      "bg-transparent text-[#B3B3B3] border border-transparent hover:bg-[#1C1C1C] hover:text-[#EDEDED]",
    danger:
      "bg-[#242424] text-[#F87171] border border-[#363636] hover:bg-[#2F1B1B] hover:border-[#7F1D1D]",
  };

  const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
    sm: "h-8 px-2.5 text-xs rounded-[6px]",
    md: "h-9 px-3.5 text-sm rounded-[8px]",
    lg: "h-11 px-4 text-sm rounded-[10px]",
  };

  return (
    <button
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};

export const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 text-[11px] font-mono-tech text-[#B3B3B3] bg-[#0B0B0B] border border-[#262626] rounded-[4px] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
    {children}
  </kbd>
);

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export const Dialog: React.FC<DialogProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  maxWidthClass = "max-w-md",
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const frame = requestAnimationFrame(() => {
      const focusable = panelRef.current?.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      focusable?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fs-dialog-title"
      aria-describedby={description ? "fs-dialog-desc" : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`w-full ${maxWidthClass} bg-[#171717] border border-[#262626] rounded-[14px] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.75)]`}
      >
        <div className="mb-4">
          <h2 id="fs-dialog-title" className="text-base font-semibold text-[#EDEDED]">
            {title}
          </h2>
          {description && (
            <p id="fs-dialog-desc" className="mt-1 text-xs text-[#888888]">
              {description}
            </p>
          )}
        </div>
        {children}
      </div>
    </div>
  );
};
