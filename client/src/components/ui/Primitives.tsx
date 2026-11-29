import React from "react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export const Button: React.FC<ButtonProps> = ({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...rest
}) => {
  const base =
    "inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 select-none cursor-pointer disabled:opacity-45 disabled:pointer-events-none active:translate-y-[1px] rounded-[10px]";

  const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
    primary:
      "bg-[var(--fs-accent)] text-[var(--fs-accent-fg)] hover:bg-[var(--fs-accent-hover)] shadow-[0_1px_2px_rgba(0,0,0,0.12)]",
    secondary:
      "bg-[var(--fs-elevated)] text-[var(--fs-text)] border border-[var(--fs-border)] hover:bg-[var(--fs-surface)] shadow-[var(--fs-shadow-sm)]",
    ghost:
      "bg-transparent text-[var(--fs-text-secondary)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-elevated)]",
    danger:
      "bg-[var(--fs-danger-bg)] text-[var(--fs-danger)] border border-[var(--fs-danger-border)] hover:opacity-90",
  };

  const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
    sm: "h-8 px-3 text-xs",
    md: "h-10 px-4 text-[13px]",
    lg: "h-11 px-5 text-sm",
  };

  return (
    <button
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};
