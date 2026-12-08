"use client";

// ==============================================================================
// GapLens AI — High-Confidence Mistake Card
// Calm, restrained diagnostic card showing what was answered vs. verified source.
// ==============================================================================

import React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { CitationBadge } from "@/components/citation-badge";
import { Button, StatusBadge } from "@/components/ui/design-system";
import { useWorkspace } from "@/components/workspace-context";

interface BlindSpotCardProps {
  topicTitle: string;
  topicId?: string;
  confidence?: "high" | "medium" | "low";
  studentResponse?: string | null;
  correctAnswer?: string | null;
  misconceptionRationale?: string | null;
  remedyAction?: string | null;
  citation?: {
    documentName?: string | null;
    pageStart?: number | null;
    pageEnd?: number | null;
    sectionHeading?: string | null;
    quote?: string | null;
    isQuoteVerified?: boolean;
  };
  className?: string;
}

export function BlindSpotCard({
  topicTitle,
  topicId,
  confidence = "high",
  studentResponse,
  correctAnswer,
  misconceptionRationale,
  remedyAction = "Review the cited source section and take a targeted retest.",
  citation,
  className,
}: BlindSpotCardProps) {
  const { openCopilot } = useWorkspace();
  const retestHref = topicId
    ? `/diagnostic?mode=retest&topicId=${encodeURIComponent(topicId)}`
    : "/diagnostic?mode=retest";

  const confidenceLabel =
    confidence === "high"
      ? "High confidence"
      : confidence === "medium"
      ? "Medium confidence"
      : "Low confidence";

  return (
    <article
      className={cn(
        "rounded-panel border border-[#E5D0C6] bg-surface p-5 space-y-4 shadow-subtle",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-control bg-warm-soft text-warm flex items-center justify-center shrink-0 mt-0.5">
            <AlertTriangle className="h-4 w-4" strokeWidth={1.6} />
          </div>
          <div className="min-w-0">
            <p className="text-xs text-warm font-medium">High-confidence mistake</p>
            <h4 className="text-sm font-medium text-brandText-primary mt-0.5 leading-snug">
              {topicTitle}
            </h4>
          </div>
        </div>

        <StatusBadge variant="warm" label={confidenceLabel} className="shrink-0" />
      </div>

      {studentResponse && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-control bg-status-dangerSoft/60 border border-[#E4C9C7] p-3 space-y-1">
            <p className="font-medium text-status-danger">Your answer</p>
            <p className="text-brandText-primary leading-relaxed">&ldquo;{studentResponse}&rdquo;</p>
          </div>

          {correctAnswer && (
            <div className="rounded-control bg-surface-subtle border border-brandBorder p-3 space-y-1">
              <p className="font-medium text-accent">Reference answer</p>
              <p className="text-brandText-primary leading-relaxed">{correctAnswer}</p>
            </div>
          )}
        </div>
      )}

      {misconceptionRationale && (
        <div className="text-xs leading-relaxed text-brandText-secondary bg-surface-subtle/60 border border-brandBorder rounded-control p-3 space-y-1">
          <p className="font-medium text-brandText-primary">Why this was flagged</p>
          <p>{misconceptionRationale}</p>
        </div>
      )}

      {citation && (citation.quote || citation.documentName) && (
        <CitationBadge
          documentName={citation.documentName}
          pageStart={citation.pageStart}
          pageEnd={citation.pageEnd}
          sectionHeading={citation.sectionHeading}
          quote={citation.quote}
          isQuoteVerified={citation.isQuoteVerified}
          defaultExpanded={false}
        />
      )}

      <div className="pt-3 border-t border-brandBorder flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-brandText-secondary leading-relaxed">{remedyAction}</p>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => openCopilot({ id: topicId, title: topicTitle })}
          >
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>Ask assistant</span>
          </Button>
          <Link href={retestHref}>
            <Button variant="secondary" size="sm">
              <span>Retest topic</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
            </Button>
          </Link>
        </div>
      </div>
    </article>
  );
}
