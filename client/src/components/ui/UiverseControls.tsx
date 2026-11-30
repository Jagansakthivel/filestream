import { Check, Copy, Moon, Search, Sun, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import React, { useEffect, useState } from "react";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useTheme } from "../../hooks/useTheme.js";

/**
 * Uiverse-inspired Sun/Moon tactile theme switch (MIT).
 * Adapted to FileStream V6 semantic tokens & reduced-motion support.
 */
export const ThemeSwitch: React.FC<{ className?: string; figmaV6?: boolean }> = ({ className = "", figmaV6 = false }) => {
  const { resolved, toggleTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const isDark = resolved === "dark";
  if (figmaV6) return (
    <button type="button" onClick={toggleTheme} role="switch" aria-checked={isDark}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} data-testid="theme-switch"
      className={`v6-theme-switch ${className}`}>
      <span className="v6-theme-thumb" aria-hidden="true" />
      <img className="v6-theme-sun v6-light-asset" src="/figma-v6/sun-light.svg" alt="" />
      <img className="v6-theme-moon v6-light-asset" src="/figma-v6/moon-light.svg" alt="" />
      <img className="v6-theme-sun v6-dark-asset" src="/figma-v6/sun-dark.svg" alt="" />
      <img className="v6-theme-moon v6-dark-asset" src="/figma-v6/moon-dark.svg" alt="" />
    </button>
  );

  return (
    <button
      type="button"
      onClick={toggleTheme}
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      data-testid="theme-switch"
      className={`relative inline-flex items-center w-[54px] h-[30px] p-[3px] rounded-full bg-[var(--fs-elevated)] border border-[var(--fs-border)] transition-colors duration-200 cursor-pointer shrink-0 ${className}`}
    >
      <span className="sr-only">
        {isDark ? "Dark mode enabled" : "Light mode enabled"}
      </span>
      <motion.span
        layout
        transition={
          reducedMotion
            ? { duration: 0.01 }
            : { type: "spring", stiffness: 460, damping: 32 }
        }
        className={`flex items-center justify-center w-[22px] h-[22px] rounded-full bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-sm)] text-[var(--fs-text)] ${
          isDark ? "translate-x-[24px]" : "translate-x-0"
        }`}
      >
        <AnimatePresence mode="wait" initial={false}>
          {isDark ? (
            <motion.span
              key="moon"
              initial={reducedMotion ? false : { rotate: -45, opacity: 0, scale: 0.7 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={reducedMotion ? undefined : { rotate: 45, opacity: 0, scale: 0.7 }}
              transition={{ duration: 0.14 }}
              className="flex items-center justify-center"
            >
              <Moon className="w-3.5 h-3.5 text-[var(--fs-accent)]" />
            </motion.span>
          ) : (
            <motion.span
              key="sun"
              initial={reducedMotion ? false : { rotate: 45, opacity: 0, scale: 0.7 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={reducedMotion ? undefined : { rotate: -45, opacity: 0, scale: 0.7 }}
              transition={{ duration: 0.14 }}
              className="flex items-center justify-center"
            >
              <Sun className="w-3.5 h-3.5 text-[var(--fs-accent)]" />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.span>
    </button>
  );
};

/**
 * Uiverse-inspired Copy-to-Check tactile button (MIT).
 */
export const CopyCheckButton: React.FC<{
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  testId?: string;
}> = ({
  value,
  label = "Copy code",
  copiedLabel = "Copied",
  className = "",
  testId = "btn-copy-pin",
}) => {
  const [copied, setCopied] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // ignore
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      data-testid={testId}
      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] bg-[var(--fs-elevated)] border border-[var(--fs-border)] text-xs font-medium text-[var(--fs-text)] hover:bg-[var(--fs-surface)] active:translate-y-[1px] transition-all cursor-pointer ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="check"
            initial={reducedMotion ? false : { scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={reducedMotion ? undefined : { scale: 0.6, opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="flex items-center text-[var(--fs-connected)]"
          >
            <Check className="w-3.5 h-3.5" />
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={reducedMotion ? false : { scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={reducedMotion ? undefined : { scale: 0.8, opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="flex items-center text-[var(--fs-text-secondary)]"
          >
            <Copy className="w-3.5 h-3.5" />
          </motion.span>
        )}
      </AnimatePresence>
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
};

/**
 * Uiverse-inspired physical keycap digit display (MIT).
 */
export const PinKeycap: React.FC<{ digit: string; index: number }> = ({
  digit,
  index,
}) => {
  const reducedMotion = useReducedMotion();
  return (
    <motion.div
      key={`${index}-${digit}`}
      initial={reducedMotion ? false : { y: -3, opacity: 0.5 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.15, delay: index * 0.025 }}
      className="w-12 h-14 sm:w-14 sm:h-[60px] rounded-[12px] bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-[var(--fs-shadow-keycap)] flex items-center justify-center font-mono-tech text-2xl font-semibold text-[var(--fs-text)] select-all"
    >
      {digit}
    </motion.div>
  );
};

/**
 * Uiverse-inspired Search Field with smooth focus and clear button (MIT).
 */
export const SearchField: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  testId?: string;
}> = ({
  value,
  onChange,
  placeholder = "Search photos and videos",
  className = "",
  testId = "search-input",
}) => {
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="w-4 h-4 text-[var(--fs-text-secondary)] absolute left-3 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid={testId}
        className="w-full h-10 pl-9 pr-9 rounded-[11px] bg-[var(--fs-surface)] border border-[var(--fs-border)] text-[13px] text-[var(--fs-text)] placeholder:text-[var(--fs-text-secondary)] focus:outline-none focus:border-[var(--fs-accent)] transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 w-5 h-5 rounded-full bg-[var(--fs-elevated)] flex items-center justify-center text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

/**
 * Uiverse-inspired minimal 3-bar audio/media loading pulse (MIT).
 */
export const LoadingPulse: React.FC<{ className?: string }> = ({
  className = "",
}) => (
  <div
    className={`inline-flex items-center gap-[3px] h-4 ${className}`}
    aria-hidden="true"
  >
    <span
      className="w-[3px] h-full rounded-full bg-[var(--fs-accent)] fs-loader-bar"
      style={{ animationDelay: "0ms" }}
    />
    <span
      className="w-[3px] h-full rounded-full bg-[var(--fs-accent)] fs-loader-bar"
      style={{ animationDelay: "150ms" }}
    />
    <span
      className="w-[3px] h-full rounded-full bg-[var(--fs-accent)] fs-loader-bar"
      style={{ animationDelay: "300ms" }}
    />
  </div>
);

/**
 * Uiverse-inspired tactile toggle switch for Settings (MIT).
 */
export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  testId?: string;
}> = ({ checked, onChange, label, description, testId }) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-4 py-2 text-left cursor-pointer group"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-[var(--fs-text)]">{label}</div>
        {description && (
          <div className="text-xs text-[var(--fs-text-secondary)] mt-0.5">
            {description}
          </div>
        )}
      </div>
      <span
        className={`relative inline-flex w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 border ${
          checked
            ? "bg-[var(--fs-accent)] border-[var(--fs-accent)]"
            : "bg-[var(--fs-elevated)] border-[var(--fs-border)]"
        }`}
      >
        <span
          className={`w-[18px] h-[18px] rounded-full bg-white shadow-sm transition-transform duration-150 ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
};

/**
 * Clean tooltip wrapper for icon actions.
 */
export const Tooltip: React.FC<{
  label: string;
  children: React.ReactNode;
}> = ({ label, children }) => (
  <span className="relative group inline-flex">
    {children}
    <span
      role="tooltip"
      className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-1 rounded-[6px] bg-[var(--fs-text)] text-[var(--fs-bg)] text-[11px] font-medium shadow-md z-30"
    >
      {label}
    </span>
  </span>
);
