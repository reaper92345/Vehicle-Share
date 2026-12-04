"use client";

import React from "react";
import { cn } from "../../lib/utils";

interface MagneticButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
  className?: string;
  distance?: number;
}

/**
 * Standard enterprise action button with responsive micro-feedback.
 * Free of cursor jitter or physics spring tracking.
 */
export function MagneticButton({
  children,
  className,
  distance,
  onClick,
  disabled,
  type = "button",
  ...props
}: MagneticButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative inline-flex items-center justify-center font-semibold transition-colors duration-150",
        "focus:outline-none focus:ring-2 focus:ring-brand-500/30",
        "disabled:opacity-50 disabled:pointer-events-none",
        "active:scale-[0.99]",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}
