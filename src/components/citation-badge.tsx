"use client";

// ==============================================================================
// GapLens AI — Verified Citation Badge & Source Excerpt Disclosure
// Signature element: 2px slate-blue left margin rule and tabular folio numbering.
// ==============================================================================

import React, { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

interface CitationBadgeProps {
  documentName?: string | null;
  pageStart?: number | null;
  pageEnd?: number | null;
  sectionHeading?: string | null;
  quote?: string | null;
  isQuoteVerified?: boolean;
  className?: string;
  defaultExpanded?: boolean;
}

export function CitationBadge({
  documentName = "Course notes",
  pageStart = 1,
  pageEnd,
  sectionHeading,
  quote,
  isQuoteVerified = true,
  className,
  defaultExpanded = false,
}: CitationBadgeProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const pageLabel =
    pageEnd && pageStart && pageEnd !== pageStart
      ? `pp. ${pageStart}–${pageEnd}`
      : `p. ${pageStart ?? 1}`;

  const cleanDocName = (documentName || "Course material").replace(/_/g, " ");

  return (
    <div
      className={cn(
        "rounded-control border border-brandBorder bg-surface p-3 text-xs",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <BookOpen className="h-3.5 w-3.5 text-accent shrink-0" strokeWidth={1.6} />
          <span
            className="font-medium text-brandText-primary truncate"
            title={documentName || "Course material"}
          >
            {cleanDocName}
          </span>
          <span className="font-mono text-[11px] text-brandText-secondary bg-surface-subtle border border-brandBorder px-1.5 py-0.5 rounded shrink-0 tabular-nums">
            {pageLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isQuoteVerified && (
            <span className="inline-flex items-center gap-1 text-[11px] text-status-success font-medium">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              <span className="hidden sm:inline">Verified</span>
            </span>
          )}

          {quote && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? "Hide source excerpt" : "Show source excerpt"}
              className="h-7 px-2 inline-flex items-center gap-1 rounded-control text-brandText-secondary hover:text-brandText-primary hover:bg-surface-subtle transition-colors"
            >
              <span className="text-[11px]">{expanded ? "Hide" : "Excerpt"}</span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.6} />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.6} />
              )}
            </button>
          )}
        </div>
      </div>

      {quote && expanded && (
        <div className="mt-2.5 pt-2.5 border-t border-brandBorder space-y-1.5">
          {sectionHeading && (
            <p className="text-xs text-brandText-muted">
              <span className="font-medium text-brandText-secondary">Source:</span>{" "}
              {documentName || "Course material"} · {sectionHeading}
            </p>
          )}
          <blockquote className="font-serif text-[13px] leading-relaxed text-brandText-primary bg-surface-subtle/60 px-3.5 py-2.5 rounded-r-control paper-rule-left">
            &ldquo;{quote}&rdquo;
          </blockquote>
        </div>
      )}
    </div>
  );
}
