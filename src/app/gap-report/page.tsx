"use client";

// ==============================================================================
// GapLens AI — Screen 5: Learning Gaps Report
// Warm editorial diagnostic report with honest confidence calibration denominators,
// "Not enough evidence yet" guards, Ebbinghaus retention simulator,
// sortable & expandable evidence ledger, mobile stacked cards, and 3D map link.
// ==============================================================================

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  GitBranch,
  MessageSquare,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { RadialProgress } from "@/components/radial-progress";
import { BlindSpotCard } from "@/components/blind-spot-card";
import { CitationBadge } from "@/components/citation-badge";
import { simulateForgettingCurve } from "@/lib/algorithms/forgetting-curve";
import { detectConfusionPairs } from "@/lib/algorithms/confusion-pairs";
import { readJsonResponse } from "@/lib/http";
import type { MasteryClassification } from "@/types/database";
import type { GapReportData } from "@/types/assessment";
import {
  Button,
  Card,
  EmptyState,
  PageHeader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui/design-system";
import { cn } from "@/lib/utils";

type Filter = "all" | MasteryClassification;
type SortKey = "mastery" | "weight" | "attempts" | "name";

const EVIDENCE_LABELS: Record<string, string> = {
  early_signal: "Early signal",
  developing_evidence: "Developing evidence",
  strong_evidence: "Strong evidence",
};

function statusLabel(cls: MasteryClassification): {
  text: string;
  variant: "success" | "warning" | "danger" | "neutral";
} {
  switch (cls) {
    case "strong":
      return { text: "Strong", variant: "success" };
    case "medium":
      return { text: "Developing", variant: "warning" };
    case "weak":
      return { text: "Needs work", variant: "danger" };
    default:
      return { text: "Not assessed", variant: "neutral" };
  }
}

export default function GapReportPage() {
  const { workspace, isDemo, gapReport: contextGapReport, openCopilot } = useWorkspace();
  const [filter, setFilter] = useState<Filter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("mastery");
  const [expandedTopicId, setExpandedTopicId] = useState<string | null>(null);
  const [serverGapReport, setServerGapReport] = useState<GapReportData | null>(null);
  const [timeMachineDays, setTimeMachineDays] = useState<number>(0);

  useEffect(() => {
    if (isDemo) return;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/gap-report?workspaceId=${encodeURIComponent(workspace.id)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return readJsonResponse<GapReportData>(res);
      })
      .then((data) => {
        if (!cancelled && data && data.readiness && Array.isArray(data.topics)) {
          setServerGapReport(data);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [workspace.id, isDemo]);

  const gapReport = isDemo || !serverGapReport ? contextGapReport : serverGapReport;

  const counts = useMemo(() => {
    const next = { weak: 0, medium: 0, strong: 0, unassessed: 0 };
    for (const t of gapReport.topics) {
      if (t.classification in next) next[t.classification] += 1;
    }
    return next;
  }, [gapReport.topics]);

  const calibration = useMemo(() => {
    if (gapReport.blindSpots?.calibration) {
      return gapReport.blindSpots.calibration;
    }
    return {
      totalAnswers: 0,
      highConfidenceAttempts: 0,
      highConfidenceTotal: 0,
      highConfidenceIncorrect: 0,
      highConfidenceErrorRate: 0,
      lowConfidenceAttempts: 0,
      lowConfidenceTotal: 0,
      lowConfidenceCorrect: 0,
      lowConfidenceCorrectRate: 0,
      alignedMasteryCount: 0,
      knownGapCount: 0,
      sampleSufficient: false,
      topicSampleCounts: [],
    };
  }, [gapReport]);

  const highConfTotal = calibration.highConfidenceTotal ?? calibration.highConfidenceAttempts ?? 0;
  const highConfWrong = calibration.highConfidenceIncorrect ?? 0;
  const lowConfTotal = calibration.lowConfidenceTotal ?? calibration.lowConfidenceAttempts ?? 0;
  const lowConfRight = calibration.lowConfidenceCorrect ?? 0;
  const alignedMastery = calibration.alignedMasteryCount ?? Math.max(0, highConfTotal - highConfWrong);
  const knownGaps = calibration.knownGapCount ?? Math.max(0, lowConfTotal - lowConfRight);
  const openMistakesCount = gapReport.blindSpots.items.length;
  const resolvedMistakesCount = Math.max(0, highConfWrong - openMistakesCount);

  const visibleTopics = useMemo(() => {
    const filtered =
      filter === "all"
        ? gapReport.topics
        : gapReport.topics.filter((t) => t.classification === filter);

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "weight":
          return (b.examWeight || 0) - (a.examWeight || 0);
        case "attempts":
          return (b.totalAttempts || 0) - (a.totalAttempts || 0);
        case "name":
          return a.topicTitle.localeCompare(b.topicTitle);
        case "mastery":
        default:
          return (a.masteryScore || 0) - (b.masteryScore || 0);
      }
    });
  }, [gapReport.topics, filter, sortBy]);

  const nextSteps =
    gapReport.urgentActions && gapReport.urgentActions.length > 0
      ? gapReport.urgentActions.slice(0, 2)
      : gapReport.blindSpots.items.slice(0, 2).map((b) => ({
          topicId: b.topicId,
          topicTitle: b.topicTitle,
          remedyAction: b.remedyAction,
          citation: b.citation,
        }));

  const downloadSurvivalMarkdown = () => {
    const weakTopics = gapReport.topics.filter(
      (t) => t.classification === "weak" || t.classification === "medium"
    );
    const blindSpots = gapReport.blindSpots?.items || [];
    const lines: string[] = [
      `# ${gapReport.workspaceTitle || "Course"} — Exam Study Sheet`,
      `Generated: ${new Date().toLocaleDateString()}`,
      `Preparation coverage: ${Math.round(gapReport.readiness?.readinessScore ?? 0)}%`,
      "",
      "## High-confidence mistakes (review first)",
      ...(blindSpots.length > 0
        ? blindSpots.map(
            (b) =>
              `### ${b.topicTitle}\n- **Question:** ${b.questionText}\n- **Your answer:** ${b.studentResponse}\n- **Reference answer:** ${b.correctAnswer}\n- **Source:** ${b.citation?.documentName || "Course notes"} (pp. ${b.citation?.pageStart || 1}-${b.citation?.pageEnd || 1})\n- **Quote:** > ${b.evidenceQuote || b.citation?.quote || ""}\n`
          )
        : ["- No high-confidence mistakes recorded yet."]),
      "",
      "## Topics needing review",
      ...(weakTopics.length > 0
        ? weakTopics.map(
            (t) =>
              `- **${t.topicTitle}** (${statusLabel(t.classification).text} · ${Math.round(t.masteryScore)}% mastery · ${Math.round((t.examWeight || 0) * 100)}% exam weight)`
          )
        : ["- All assessed topics are currently strong."]),
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gaplens-study-sheet.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadAnkiCsv = () => {
    const blindSpots = gapReport.blindSpots?.items || [];
    const rows = [
      ["Front", "Back", "Tags"],
      ...(blindSpots.length > 0
        ? blindSpots.map((b) => [
            b.questionText,
            `${b.correctAnswer} [Source: ${b.citation?.documentName || "Notes"} p.${b.citation?.pageStart || 1}]`,
            `gaplens blind_spot ${b.topicTitle.replace(/\s+/g, "_").toLowerCase()}`,
          ])
        : gapReport.topics
            .filter((t) => t.classification === "weak")
            .map((t) => [
              `Explain the core mechanism and edge cases of ${t.topicTitle}`,
              `Current mastery: ${Math.round(t.masteryScore)}% — Review ${t.unitModule || "course notes"}`,
              `gaplens needs_work`,
            ])),
    ];
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gaplens-anki-flashcards.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title="Your learning gaps"
          description="See which topics need attention, what your confidence ratings reveal, and which sources support each diagnosis."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={downloadSurvivalMarkdown}>
                <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Study sheet (.md)</span>
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={downloadAnkiCsv}>
                <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Anki deck (.csv)</span>
              </Button>
              <Link href="/materials#dependency-map">
                <Button variant="secondary" size="sm">
                  <GitBranch className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>3D topic map</span>
                </Button>
              </Link>
            </div>
          }
        />
      </div>

      {/* Empty State */}
      {gapReport.topics.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No diagnostic evidence yet"
          description="Upload your course syllabus in Course materials, extract topics, and complete a diagnostic check to populate your learning gap report."
          action={
            <Link href="/materials">
              <Button variant="primary">
                <span>Go to course materials</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
              </Button>
            </Link>
          }
        />
      ) : (
        <>
          {/* Section A: Preparation Summary & Confidence Calibration */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Summary (7 cols) */}
            <Card className="lg:col-span-7 flex flex-col justify-between gap-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-6">
                <div className="shrink-0 flex justify-center sm:justify-start">
                  <RadialProgress
                    value={gapReport.readiness.readinessScore}
                    size={128}
                    strokeWidth={9}
                    label="Coverage"
                  />
                </div>

                <div className="space-y-3 flex-1 min-w-0">
                  <div className="space-y-1">
                    <h2 className="text-base font-medium text-brandText-primary">
                      Preparation summary
                    </h2>
                    <p className="text-sm text-brandText-secondary leading-relaxed">
                      Derived from {gapReport.readiness.assessedTopicsCount} of{" "}
                      {gapReport.readiness.totalTopicsCount} topics assessed, weighted by exam importance. Reflects current evidence rather than a predicted exam score.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-brandBorder text-xs">
                    <div>
                      <p className="text-brandText-muted">Needs work</p>
                      <p className="text-lg font-medium text-status-danger tabular-nums mt-0.5">
                        {counts.weak}
                      </p>
                    </div>
                    <div>
                      <p className="text-brandText-muted">Developing</p>
                      <p className="text-lg font-medium text-status-warning tabular-nums mt-0.5">
                        {counts.medium}
                      </p>
                    </div>
                    <div>
                      <p className="text-brandText-muted">Strong</p>
                      <p className="text-lg font-medium text-status-success tabular-nums mt-0.5">
                        {counts.strong}
                      </p>
                    </div>
                    <div>
                      <p className="text-brandText-muted">Not assessed</p>
                      <p className="text-lg font-medium text-brandText-muted tabular-nums mt-0.5">
                        {counts.unassessed}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-brandBorder flex flex-wrap items-center justify-between gap-2 text-xs text-brandText-secondary tabular-nums">
                <span>Weighted mastery average: {gapReport.readiness.averageMastery.toFixed(1)}%</span>
                <span>
                  {calibration.sampleSufficient
                    ? `${calibration.totalAnswers} recorded answer${calibration.totalAnswers === 1 ? "" : "s"}`
                    : `Small sample (${calibration.totalAnswers} answer${calibration.totalAnswers === 1 ? "" : "s"})`}
                </span>
              </div>
            </Card>

            {/* Confidence Calibration 2x2 Matrix (5 cols) */}
            <Card className="lg:col-span-5 space-y-4">
              <div className="space-y-0.5 pb-3 border-b border-brandBorder">
                <h2 className="text-base font-medium text-brandText-primary">
                  Confidence calibration
                </h2>
                <p className="text-xs text-brandText-secondary tabular-nums">
                  Cumulative ledger across all {calibration.totalAnswers} recorded answer{calibration.totalAnswers === 1 ? "" : "s"}.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-control border border-[#E5D0C6] bg-warm-soft/60 p-3 space-y-1">
                  <p className="font-medium text-warm">High-confidence mistakes</p>
                  <p className="text-xl font-medium text-brandText-primary tabular-nums">
                    {highConfTotal > 0 ? `${Math.round(calibration.highConfidenceErrorRate * 100)}%` : "—"}
                  </p>
                  <p className="text-[11px] text-brandText-secondary tabular-nums">
                    {highConfTotal > 0
                      ? `${highConfWrong} of ${highConfTotal} high-conf. answers`
                      : "Not enough evidence yet"}
                  </p>
                  {highConfWrong > 0 && (
                    <p className="text-[11px] text-brandText-muted tabular-nums pt-0.5">
                      {openMistakesCount} currently open · {resolvedMistakesCount} resolved via retest
                    </p>
                  )}
                </div>

                <div className="rounded-control border border-brandBorder bg-accent-soft/60 p-3 space-y-1">
                  <p className="font-medium text-accent">Low-confidence correct</p>
                  <p className="text-xl font-medium text-brandText-primary tabular-nums">
                    {lowConfTotal > 0 ? `${Math.round(calibration.lowConfidenceCorrectRate * 100)}%` : "—"}
                  </p>
                  <p className="text-[11px] text-brandText-secondary tabular-nums">
                    {lowConfTotal > 0
                      ? `${lowConfRight} of ${lowConfTotal} low-conf. answers`
                      : "Not enough evidence yet"}
                  </p>
                </div>

                <div className="rounded-control border border-[#C3DCCF] bg-status-successSoft/50 p-3 space-y-0.5">
                  <p className="font-medium text-status-success">Aligned mastery</p>
                  <p className="text-base font-medium text-brandText-primary tabular-nums">
                    {alignedMastery}
                  </p>
                  <p className="text-[11px] text-brandText-secondary">High conf. · correct</p>
                </div>

                <div className="rounded-control border border-brandBorder bg-surface-subtle/70 p-3 space-y-0.5">
                  <p className="font-medium text-brandText-secondary">Known gaps</p>
                  <p className="text-base font-medium text-brandText-primary tabular-nums">
                    {knownGaps}
                  </p>
                  <p className="text-[11px] text-brandText-secondary">Low conf. · incorrect</p>
                </div>
              </div>
            </Card>
          </div>

          {/* Section B: Recommended Next Steps */}
          {nextSteps.length > 0 && (
            <div className="rounded-panel border border-[#E5D0C6] bg-warm-soft/40 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-warm shrink-0 mt-0.5" strokeWidth={1.75} />
                  <div>
                    <h2 className="text-sm font-medium text-brandText-primary">
                      Recommended next steps
                    </h2>
                    <p className="text-xs text-brandText-secondary mt-0.5">
                      Start with these cited gaps before moving to downstream topics.
                    </p>
                  </div>
                </div>
                <Link href="/planner" className="shrink-0">
                  <Button variant="secondary" size="sm">
                    <span>Open study plan</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                  </Button>
                </Link>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {nextSteps.map((action) => (
                  <div
                    key={`${action.topicId}-${action.remedyAction}`}
                    className="rounded-card bg-surface border border-brandBorder p-4 space-y-3"
                  >
                    <div>
                      <h3 className="text-sm font-medium text-brandText-primary">{action.topicTitle}</h3>
                      <p className="text-xs text-brandText-secondary mt-1 leading-relaxed">
                        {action.remedyAction}
                      </p>
                    </div>
                    <CitationBadge
                      documentName={action.citation.documentName}
                      pageStart={action.citation.pageStart}
                      pageEnd={action.citation.pageEnd}
                      sectionHeading={action.citation.sectionHeading}
                      quote={action.citation.quote}
                      isQuoteVerified={action.citation.isQuoteVerified}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section C: Open High-Confidence Mistakes */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3 pb-2 border-b border-brandBorder">
              <div className="space-y-0.5">
                <h2 className="text-base font-medium text-brandText-primary">
                  Open high-confidence mistakes ({openMistakesCount})
                </h2>
                <p className="text-xs text-brandText-secondary max-w-2xl leading-relaxed">
                  Unresolved misconceptions from your latest assessment per topic. Retesting a topic accurately clears it here while preserving your cumulative calibration history above.
                </p>
              </div>
              {resolvedMistakesCount > 0 && (
                <StatusBadge
                  variant="success"
                  label={`${resolvedMistakesCount} resolved on retest`}
                />
              )}
            </div>

            {gapReport.blindSpots.items.length === 0 ? (
              <Card className="p-6 text-center text-xs text-brandText-muted">
                No high-confidence mistakes recorded in the current assessment evidence.
              </Card>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {gapReport.blindSpots.items.map((item) => (
                  <BlindSpotCard
                    key={item.questionId}
                    topicTitle={item.topicTitle}
                    topicId={item.topicId}
                    confidence={item.confidence}
                    studentResponse={item.studentResponse}
                    correctAnswer={item.correctAnswer}
                    misconceptionRationale={item.evidenceQuote ?? undefined}
                    remedyAction={item.remedyAction}
                    citation={item.citation}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Section D: Forgetting Curve Simulator */}
          {(() => {
            const maxDays = Math.max(14, gapReport.daysRemaining || 14);
            const sim = simulateForgettingCurve(gapReport.topics, timeMachineDays);
            return (
              <Card className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-brandBorder">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-medium text-brandText-primary flex items-center gap-2">
                      <Activity className="h-4 w-4 text-accent" strokeWidth={1.6} />
                      <span>Retention projection</span>
                    </h2>
                    <p className="text-xs text-brandText-secondary">
                      Estimate how mastery decays over time without spaced review using an Ebbinghaus curve.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs tabular-nums shrink-0">
                    <span className="px-2.5 py-1 rounded-control bg-surface-subtle border border-brandBorder text-brandText-primary">
                      {timeMachineDays === 0 ? "Today" : `+${timeMachineDays} days`}
                    </span>
                    <StatusBadge variant="info" label={`Avg ${sim.projectedAverageMastery}%`} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="retention-days-slider" className="sr-only">
                    Days ahead to simulate retention decay
                  </label>
                  <input
                    id="retention-days-slider"
                    type="range"
                    min={0}
                    max={maxDays}
                    step={1}
                    value={Math.min(timeMachineDays, maxDays)}
                    onChange={(e) => setTimeMachineDays(Number(e.target.value))}
                    className="w-full accent-[#4C6477] cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-brandText-muted tabular-nums">
                    <span>Today</span>
                    <span>+{Math.round(maxDays / 2)} days</span>
                    <span>+{maxDays} days</span>
                  </div>
                </div>

                {timeMachineDays > 0 && sim.silentCliffTopics.length > 0 && (
                  <div className="rounded-control border border-[#E5D7B7] bg-status-warningSoft/60 p-3.5 text-xs space-y-2">
                    <p className="font-medium text-status-warning">
                      {sim.silentCliffTopics.length} topic{sim.silentCliffTopics.length === 1 ? "" : "s"} projected to fall below 55% by day +{timeMachineDays} without review
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {sim.silentCliffTopics.map((cliff) => (
                        <span
                          key={cliff.topicId}
                          className="rounded-control bg-surface border border-[#E5D7B7] px-2.5 py-1 text-brandText-primary tabular-nums"
                        >
                          {cliff.topicTitle}: {Math.round(cliff.currentMastery)}% to{" "}
                          <strong className="text-status-danger">{Math.round(cliff.projectedMastery)}%</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            );
          })()}

          {/* Section E: Related Concept Pairs */}
          {gapReport.topics.length >= 2 && (() => {
            const pairs = detectConfusionPairs(gapReport.topics, 2);
            if (pairs.length === 0) return null;
            return (
              <Card className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 pb-3 border-b border-brandBorder">
                  <h2 className="text-base font-medium text-brandText-primary">
                    Concepts easy to mix up
                  </h2>
                  <p className="text-xs text-brandText-muted">
                    Related topics in the same unit or with overlapping terms
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pairs.map((pair, idx) => (
                    <div
                      key={idx}
                      className="rounded-card border border-brandBorder bg-surface-subtle/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="font-medium text-brandText-primary">
                          {pair.topicA.topicTitle} and {pair.topicB.topicTitle}
                        </p>
                        <p className="text-brandText-secondary leading-relaxed">{pair.reason}</p>
                      </div>
                      <Link
                        href={`/diagnostic?mode=drill&topicId=${encodeURIComponent(pair.topicA.topicId)}`}
                        className="shrink-0"
                      >
                        <Button variant="secondary" size="sm">
                          Contrast drill
                        </Button>
                      </Link>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })()}

          {/* Section F: Sortable & Expandable Evidence Ledger */}
          <Card className="p-0 overflow-hidden">
            <div className="px-5 py-4 border-b border-brandBorder flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-medium text-brandText-primary">
                  Evidence ledger by topic
                </h2>
                <p className="text-xs text-brandText-secondary mt-0.5">
                  Select a row to inspect details, retest, or ask the study assistant.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Filter topics by status"
                  className="inline-flex flex-wrap items-center gap-1 bg-surface-subtle p-1 rounded-control border border-brandBorder"
                >
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "weak", label: "Needs work" },
                      { id: "medium", label: "Developing" },
                      { id: "strong", label: "Strong" },
                      { id: "unassessed", label: "Not assessed" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={filter === item.id}
                      onClick={() => setFilter(item.id)}
                      className={cn(
                        "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                        filter === item.id
                          ? "bg-surface text-brandText-primary shadow-subtle"
                          : "text-brandText-secondary hover:text-brandText-primary"
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <label htmlFor="ledger-sort" className="sr-only">
                  Sort topics
                </label>
                <select
                  id="ledger-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="h-8 rounded-control border border-brandBorder bg-surface px-2.5 text-xs text-brandText-primary focus:border-accent focus:outline-none"
                >
                  <option value="mastery">Sort: Lowest mastery</option>
                  <option value="weight">Sort: Highest exam weight</option>
                  <option value="attempts">Sort: Most attempts</option>
                  <option value="name">Sort: Topic name</option>
                </select>
              </div>
            </div>

            {visibleTopics.length === 0 ? (
              <p className="py-10 text-center text-xs text-brandText-muted">
                No topics match the selected status filter.
              </p>
            ) : (
              <ul className="divide-y divide-brandBorder">
                {visibleTopics.map((topic) => {
                  const status = statusLabel(topic.classification);
                  const isExpanded = expandedTopicId === topic.topicId;
                  const mastery = Math.round(topic.masteryScore);
                  const isAssessed = topic.totalAttempts > 0 && topic.classification !== "unassessed";

                  return (
                    <li key={topic.topicId} className="bg-surface">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedTopicId(isExpanded ? null : topic.topicId)}
                        className="w-full px-5 py-3.5 text-left hover:bg-surface-subtle/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-sm font-medium text-brandText-primary">
                            {topic.topicTitle}
                          </p>
                          <p className="text-xs text-brandText-muted">
                            {topic.unitModule || "Core module"} · {EVIDENCE_LABELS[topic.evidenceLevel] || "Early signal"}
                            {topic.blindSpotCount > 0 ? ` · ${topic.blindSpotCount} high-conf. mistake${topic.blindSpotCount === 1 ? "" : "s"}` : ""}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 sm:gap-5 shrink-0 text-xs tabular-nums">
                          <StatusBadge variant={status.variant} label={status.text} />
                          <span className="font-medium text-brandText-primary w-10 text-right">
                            {isAssessed ? `${mastery}%` : "—"}
                          </span>
                          <span className="text-brandText-secondary w-20 text-right hidden md:inline">
                            {topic.correctAttempts} / {topic.totalAttempts} right
                          </span>
                          <span className="text-brandText-secondary w-16 text-right hidden lg:inline">
                            {Math.round(topic.examWeight * 100)}% wt
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-5 pb-4 pt-2 bg-surface-subtle/40 border-t border-brandBorder/60 space-y-3 text-xs">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                            <div className="sm:col-span-2 space-y-1.5">
                              <div className="flex justify-between text-brandText-secondary">
                                <span>Mastery estimate</span>
                                <span className="font-medium text-brandText-primary tabular-nums">
                                  {isAssessed ? `${mastery}%` : "Not assessed yet"}
                                </span>
                              </div>
                              <ProgressBar
                                value={isAssessed ? mastery : 0}
                                label={`${topic.topicTitle} mastery`}
                                variant={
                                  topic.classification === "strong"
                                    ? "success"
                                    : topic.classification === "medium"
                                    ? "warning"
                                    : topic.classification === "weak"
                                    ? "danger"
                                    : "accent"
                                }
                              />
                            </div>
                            <div className="text-brandText-secondary tabular-nums space-y-0.5 sm:text-right">
                              <p>Attempts: {topic.correctAttempts} of {topic.totalAttempts} correct</p>
                              <p>Exam weight: {Math.round(topic.examWeight * 100)}% ({topic.examFrequency} past Qs)</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Link href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(topic.topicId)}`}>
                              <Button variant="primary" size="sm">Retest topic</Button>
                            </Link>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => openCopilot({ id: topic.topicId, title: topic.topicTitle })}
                            >
                              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                              <span>Ask assistant</span>
                            </Button>
                            <Link href="/materials#dependency-map">
                              <Button variant="quiet" size="sm">View in 3D map</Button>
                            </Link>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
