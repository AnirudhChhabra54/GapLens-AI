"use client";

import React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from "lucide-react";

// ==============================================================================
// GapLens AI — Warm Editorial Design System Primitives (GapLens-DESIGN.md)
// Palette: warm ivory canvas (#F7F5F0), surface (#FFFEFC), slate-blue (#4C6477),
// warm clay (#85553F), charcoal typography (#252A2E, #5E666A, #687176).
// ==============================================================================

/**
 * Flat geometric brand mark: a precision lens ring with an intentional diagnostic
 * gap arc and a calm focal dot in solid slate-blue. No gradients, glow, or sparkles.
 */
export function GapLensMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <circle cx="14" cy="14" r="10.5" stroke="#4C6477" strokeWidth="2.2" strokeDasharray="50 16" strokeDashoffset="-10" strokeLinecap="round" />
      <circle cx="14" cy="14" r="3" fill="#85553F" />
    </svg>
  );
}

// 1. Status Badges
export type StatusVariant = "neutral" | "success" | "warning" | "danger" | "info" | "warm";

export function StatusBadge({
  variant = "neutral",
  label,
  icon: Icon,
  className,
}: {
  variant?: StatusVariant;
  label: string;
  icon?: LucideIcon;
  className?: string;
}) {
  const styles: Record<StatusVariant, string> = {
    neutral: "bg-surface-subtle text-brandText-secondary border-brandBorder",
    success: "bg-status-successSoft text-status-success border-[#C3DCCF]",
    warning: "bg-status-warningSoft text-status-warning border-[#E5D7B7]",
    danger: "bg-status-dangerSoft text-status-danger border-[#E4C9C7]",
    info: "bg-accent-soft text-accent border-[#C8D6DE]",
    warm: "bg-warm-soft text-warm border-[#DEC8BD]",
  };

  const dotColors: Record<StatusVariant, string> = {
    neutral: "bg-brandText-muted",
    success: "bg-status-success",
    warning: "bg-status-warning",
    danger: "bg-status-danger",
    info: "bg-accent",
    warm: "bg-warm",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap",
        styles[variant],
        className
      )}
    >
      {Icon ? (
        <Icon className="h-3 w-3 shrink-0" strokeWidth={1.75} />
      ) : (
        <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", dotColors[variant])} aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

// 2. Page Header
export function PageHeader({
  title,
  description,
  breadcrumb,
  action,
  children,
  className,
}: {
  title: string;
  description?: string;
  breadcrumb?: { label: string; href?: string }[];
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      {breadcrumb && breadcrumb.length > 0 && (
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-brandText-muted">
          {breadcrumb.map((crumb, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <span className="text-brandBorder-strong">/</span>}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-brandText-primary transition-colors">
                  {crumb.label}
                </Link>
              ) : (
                <span className="text-brandText-secondary font-medium">{crumb.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}

      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-serif text-[28px] sm:text-[34px] font-medium tracking-[-0.02em] leading-[1.15] text-brandText-primary">
            {title}
          </h1>
          {description && (
            <p className="text-sm sm:text-[15px] text-brandText-secondary leading-relaxed max-w-2xl">
              {description}
            </p>
          )}
        </div>
        {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
      </div>

      {children && <div className="pt-2">{children}</div>}
    </div>
  );
}

// 3. Card Surface
export function Card({
  children,
  className,
  as: Component = "div",
  ...props
}: {
  children: React.ReactNode;
  className?: string;
  as?: React.ElementType;
  [key: string]: any;
}) {
  return (
    <Component
      className={cn(
        "rounded-panel border border-brandBorder bg-surface p-5 sm:p-6 shadow-subtle transition-[border-color,background-color] duration-150 ease-out",
        className
      )}
      {...props}
    >
      {children}
    </Component>
  );
}

// 4. Button Primitives
export function Button({
  children,
  variant = "primary",
  size = "md",
  className,
  disabled,
  ...props
}: {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "quiet" | "destructive" | "warm";
  size?: "sm" | "md" | "lg";
  className?: string;
  disabled?: boolean;
  [key: string]: any;
}) {
  const base =
    "inline-flex items-center justify-center font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none active:scale-[0.985] whitespace-nowrap";

  const sizes = {
    sm: "h-8 px-3 text-xs rounded-control gap-1.5",
    md: "h-9 px-4 text-sm rounded-control gap-2",
    lg: "h-11 px-5 text-sm rounded-card gap-2",
  };

  const variants = {
    primary: "bg-accent hover:bg-accent-hover text-white shadow-subtle",
    secondary: "bg-surface hover:bg-surface-subtle text-brandText-primary border border-brandBorder hover:border-brandBorder-strong",
    quiet: "bg-transparent hover:bg-surface-subtle text-brandText-secondary hover:text-brandText-primary",
    destructive: "bg-status-danger hover:bg-[#7A3E3B] text-white shadow-subtle",
    warm: "bg-warm hover:bg-warm-hover text-white shadow-subtle",
  };

  return (
    <button
      className={cn(base, sizes[size], variants[variant], className)}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
}

// 5. Inline Notice (for honest loading, warning, success, and error feedback)
export function InlineNotice({
  variant = "info",
  title,
  children,
  action,
  className,
}: {
  variant?: "info" | "success" | "warning" | "danger";
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: "bg-accent-soft border-[#C8D6DE] text-brandText-primary",
    success: "bg-status-successSoft border-[#C3DCCF] text-status-success",
    warning: "bg-status-warningSoft border-[#E5D7B7] text-status-warning",
    danger: "bg-status-dangerSoft border-[#E4C9C7] text-status-danger",
  };

  const iconMap = {
    info: Info,
    success: CheckCircle2,
    warning: AlertTriangle,
    danger: AlertCircle,
  };

  const Icon = iconMap[variant];

  return (
    <div
      role={variant === "danger" ? "alert" : "status"}
      aria-live={variant === "danger" ? "assertive" : "polite"}
      className={cn(
        "rounded-card border p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3",
        styles[variant],
        className
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.75} />
        <div className="space-y-0.5 min-w-0 leading-relaxed">
          {title && <p className="font-medium text-brandText-primary">{title}</p>}
          <div className={cn(title ? "text-brandText-secondary" : "")}>{children}</div>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// 6. Accessible Progress Bar
export function ProgressBar({
  value,
  max = 100,
  label,
  variant = "accent",
  className,
}: {
  value: number;
  max?: number;
  label: string;
  variant?: "accent" | "success" | "warning" | "danger" | "warm";
  className?: string;
}) {
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.max(0, Math.min(safeMax, Number.isFinite(value) ? value : 0));
  const percent = (clamped / safeMax) * 100;

  const barColors = {
    accent: "bg-accent",
    success: "bg-status-success",
    warning: "bg-status-warning",
    danger: "bg-status-danger",
    warm: "bg-warm",
  };

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={Math.round(safeMax)}
      className={cn("h-1.5 w-full rounded-full bg-surface-muted overflow-hidden", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[transform] duration-300 ease-out origin-left", barColors[variant])}
        style={{ transform: `scaleX(${percent / 100})` }}
      />
    </div>
  );
}

// 7. Empty State
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center p-8 sm:p-10 rounded-panel border border-dashed border-brandBorder-strong bg-surface-subtle/50",
        className
      )}
    >
      {Icon && (
        <div className="h-10 w-10 rounded-card bg-surface border border-brandBorder flex items-center justify-center text-brandText-muted mb-3">
          <Icon className="h-5 w-5" strokeWidth={1.5} />
        </div>
      )}
      <h3 className="text-sm font-medium text-brandText-primary">{title}</h3>
      <p className="mt-1 text-xs sm:text-sm text-brandText-secondary max-w-sm leading-relaxed mb-4">
        {description}
      </p>
      {action && <div>{action}</div>}
    </div>
  );
}
