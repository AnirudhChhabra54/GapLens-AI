"use client";

// ==============================================================================
// GapLens AI — Accessible Radial Progress Ring
// Flat semantic colors, tabular-nums, and clear ARIA text alternative.
// ==============================================================================

import React from "react";
import { cn } from "@/lib/utils";

interface RadialProgressProps {
  value: number; // 0 to 100
  size?: number;
  strokeWidth?: number;
  label?: string;
  sublabel?: string;
  className?: string;
  status?: "weak" | "medium" | "strong" | "default";
}

export function RadialProgress({
  value,
  size = 132,
  strokeWidth = 9,
  label,
  sublabel,
  className,
  status = "default",
}: RadialProgressProps) {
  const clampedValue = Math.max(0, Math.min(100, Number.isNaN(value) ? 0 : value));
  const roundedValue = Math.round(clampedValue);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

  let strokeColor = "#4C6477";
  if (status === "weak" || (status === "default" && clampedValue < 55)) {
    strokeColor = "#8E4E4A";
  } else if (status === "medium" || (status === "default" && clampedValue < 80)) {
    strokeColor = "#8B5E1A";
  } else if (status === "strong" || (status === "default" && clampedValue >= 80)) {
    strokeColor = "#356A57";
  }

  return (
    <div
      className={cn("relative flex flex-col items-center justify-center", className)}
      role="img"
      aria-label={`${roundedValue}% ${label || "progress"}${sublabel ? `, ${sublabel}` : ""}`}
    >
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke="#EAE6DE"
            strokeWidth={strokeWidth}
            className="fill-none"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="fill-none transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-3xl font-medium tracking-tight text-brandText-primary tabular-nums leading-none">
            {roundedValue}%
          </span>
          {label && (
            <span className="text-xs text-brandText-muted mt-1">{label}</span>
          )}
          {sublabel && (
            <span className="text-[11px] text-brandText-secondary tabular-nums">{sublabel}</span>
          )}
        </div>
      </div>
    </div>
  );
}
