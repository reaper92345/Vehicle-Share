"use client";

import React from "react";
import { cn } from "../../lib/utils";

interface TiltCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
}

/**
 * Clean industrial SaaS card container.
 * Retains subtle lift and crisp border-transition without disruptive 3D tilting.
 */
export function TiltCard({
  children,
  className,
  maxTilt,
  ...props
}: TiltCardProps) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-slate-200/80 bg-white transition-all duration-200 ease-out hover:border-slate-300 hover:shadow-md",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
