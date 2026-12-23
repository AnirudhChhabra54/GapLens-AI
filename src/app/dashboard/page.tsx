"use client";

// ==============================================================================
// GapLens AI — Screen 2: Course Overview Dashboard
// Warm editorial layout with mathematically consistent counts sourced from
// gapReport.topics, real exam date handling, and zero greeting slop.
// ==============================================================================

import React, { useMemo } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calendar,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  FolderGit2,
  Stethoscope,
  Target,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { RadialProgress } from "@/components/radial-progress";
import { Button, Card, EmptyState, PageHeader, ProgressBar } from "@/components/ui/design-system";
import { cn } from "@/lib/utils";
import { OnboardingChecklist } from "@/components/onboarding-checklist";
import { LearningTimeline } from "@/components/learning-timeline";
import { useStudyHubSnapshot } from "@/hooks/use-study-hub-snapshot";
import { buildJourney, buildLearningTimeline } from "@/lib/learning-journey";
import { openCourseSettings } from "@/lib/ui-events";

function resolveExamDatePill(examDate: string | null | undefined, isDemo: boolean): {
  label: string;
  isMuted: boolean;
} {
  if (!examDate) {
    return {
      label: isDemo ? "Sample course · 14-day window" : "Exam date not set",
      isMuted: !isDemo,
    };
  }
  const parsed = new Date(`${examDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return { label: "Exam date not set", isMuted: true };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((parsed.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return isDemo
      ? { label: "Sample course · 14-day window", isMuted: true }
      : { label: `Exam date passed (${examDate})`, isMuted: true };
  }
  const formatted = parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return {
    label: diffDays === 0 ? `Exam today (${formatted})` : `Exam ${formatted} · ${diffDays} days left`,
    isMuted: false,
  };
}

export default function DashboardPage() {
  const {
    workspace,
    gapReport,
    topics,
    revisionSchedule,
    completedTaskIds,
    toggleTaskCompletion,
    isDemo,
    profile,
    documents,
    storedAnswerHistory,
  } = useWorkspace();

  const studyHub = useStudyHubSnapshot(profile?.id, workspace?.id);
  const timeline = useMemo(
    () => buildLearningTimeline(gapReport.answerHistory, storedAnswerHistory),
    [gapReport.answerHistory, storedAnswerHistory]
  );
  const journey = useMemo(() => {
    const tasks = (revisionSchedule?.days ?? []).flatMap((d) => d.tasks ?? []);
    return buildJourney({
      examDate: workspace?.exam_date,
      documents: documents ?? [],
      topics,
      answerCount: timeline.totalAnswers,
      assessedTopicCount: timeline.topicsPractised,
      planTaskCount: tasks.length,
      completedTaskCount: tasks.filter((t) => t.status === "completed" || completedTaskIds.includes(t.id)).length,
      focusMinutes: studyHub.focusMinutes,
      cardsReviewed: studyHub.cardsReviewed,
    });
  }, [workspace?.exam_date, documents, topics, timeline, revisionSchedule, completedTaskIds, studyHub]);
  const setupIncomplete = journey.completed < journey.total && journey.next !== null;

  const readiness = gapReport.readiness;
  const examPill = resolveExamDatePill(workspace?.exam_date, isDemo);

  // Compute counts consistently from gapReport.topics (falling back to topics)
  const counts = useMemo(() => {
    const result = { strong: 0, medium: 0, weak: 0, unassessed: 0 };
    const source = gapReport.topics.length > 0 ? gapReport.topics : topics;
    for (const item of source) {
      const cls = (item as any).classification as keyof typeof result;
      if (cls && cls in result) {
        result[cls] += 1;
      } else {
        result.unassessed += 1;
      }
    }
    return result;
  }, [gapReport.topics, topics]);

  const totalTopicCount =
    readiness.totalTopicsCount || counts.strong + counts.medium + counts.weak + counts.unassessed;

  const totalRecordedAttempts = useMemo(() => {
    const source = gapReport.topics.length > 0 ? gapReport.topics : topics;
    return source.reduce((sum, item) => sum + ((item as any).totalAttempts ?? (item as any).total_attempts ?? 0), 0);
  }, [gapReport.topics, topics]);

  const priorityTopics = useMemo(() => {
    const source = gapReport.topics.length > 0 ? gapReport.topics : [];
    return source
      .filter((t) => t.classification === "weak" || t.classification === "medium")
      .sort((a, b) => a.masteryScore - b.masteryScore)
      .slice(0, 3);
  }, [gapReport.topics]);

  const primaryBlindSpot = gapReport.blindSpots?.items?.[0] ?? null;
  const day1Tasks = revisionSchedule?.days?.[0]?.tasks || [];

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title={workspace?.title || "Course overview"}
          description={
            isDemo
              ? "Sample course workspace using synthetic Operating Systems (CS-301) records and verified textbook excerpts."
              : "See your current preparation coverage, topics that need attention, and what to study next."
          }
          action={
            setupIncomplete && journey.next?.action === "settings" ? (
              <Button variant="primary" onClick={openCourseSettings}>
                <span>{journey.next.cta}</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            ) : (
              <Link href={setupIncomplete && journey.next ? journey.next.href : "/planner"}>
                <Button variant="primary" tabIndex={-1}>
                  <span>{setupIncomplete && journey.next ? journey.next.cta : "Continue studying"}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </Button>
              </Link>
            )
          }
        >
          <div className="flex flex-wrap items-center gap-3 text-xs text-brandText-secondary">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control border tabular-nums",
                examPill.isMuted
                  ? "bg-surface-subtle border-brandBorder text-brandText-muted"
                  : "bg-surface border-brandBorder text-brandText-secondary"
              )}
            >
              <Calendar className="h-3.5 w-3.5 text-brandText-muted" strokeWidth={1.6} />
              <span>{examPill.label}</span>
            </span>

            <span className="text-brandText-muted tabular-nums">
              {totalRecordedAttempts} recorded answer{totalRecordedAttempts === 1 ? "" : "s"}
            </span>
          </div>
        </PageHeader>
      </div>

      <OnboardingChecklist journey={journey} isSample={isDemo} />

      {/* Primary Asymmetric Overview: Coverage + Mastery vs Status Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Overview Card (7 cols) */}
        <Card className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-6">
            <div className="shrink-0 flex justify-center sm:justify-start">
              <RadialProgress
                value={readiness.readinessScore}
                size={136}
                strokeWidth={9}
                label="Coverage"
              />
            </div>

            <div className="space-y-3 flex-1 min-w-0">
              <div className="space-y-1">
                <h2 className="text-base font-medium text-brandText-primary">
                  Preparation coverage
                </h2>
                <p className="text-sm text-brandText-secondary leading-relaxed">
                  Combines how many syllabus topics you have tested with your weighted mastery score. This tracks evidence, not a guaranteed exam grade.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-2 border-t border-brandBorder">
                <div>
                  <p className="text-xs text-brandText-muted">Topics assessed</p>
                  <p className="text-lg font-medium text-brandText-primary tabular-nums mt-0.5">
                    {readiness.assessedTopicsCount} of {totalTopicCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-brandText-muted">Weighted mastery</p>
                  <p className="text-lg font-medium text-brandText-primary tabular-nums mt-0.5">
                    {readiness.assessedTopicsCount > 0 ? `${Math.round(readiness.averageMastery)}%` : "Not tested"}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-4 border-t border-brandBorder">
            <div className="flex items-center justify-between text-xs">
              <span className="text-brandText-secondary">Mastery compared to 45% initial prior</span>
              <span className="font-medium text-accent tabular-nums">
                {readiness.assessedTopicsCount > 0
                  ? `${Math.round(readiness.averageMastery - 45) >= 0 ? "+" : ""}${Math.round(readiness.averageMastery - 45)}% from prior`
                  : "Waiting for first diagnostic"}
              </span>
            </div>
            <ProgressBar
              value={readiness.assessedTopicsCount > 0 ? readiness.averageMastery : 0}
              label="Weighted mastery score"
              variant="accent"
            />
          </div>
        </Card>

        {/* Topic Status Distribution (5 cols) */}
        <Card className="lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-brandBorder">
            <h2 className="text-base font-medium text-brandText-primary">Topic status</h2>
            <Link
              href="/gap-report"
              className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1"
            >
              <span>Learning gaps</span>
              <ArrowRight className="h-3 w-3" strokeWidth={1.6} />
            </Link>
          </div>

          <div className="space-y-2.5 text-sm">
            {[
              { label: "Strong (80% and above)", count: counts.strong, dot: "bg-status-success", text: "text-brandText-primary" },
              { label: "Developing (55–79%)", count: counts.medium, dot: "bg-status-warning", text: "text-brandText-primary" },
              { label: "Needs work (below 55%)", count: counts.weak, dot: "bg-status-danger", text: "text-status-danger" },
              { label: "Not assessed yet", count: counts.unassessed, dot: "bg-brandText-muted", text: "text-brandText-muted" },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between py-1.5 border-b border-brandBorder/60 last:border-b-0"
              >
                <span className="inline-flex items-center gap-2 text-brandText-secondary">
                  <span className={cn("h-2 w-2 rounded-full shrink-0", row.dot)} aria-hidden="true" />
                  <span>{row.label}</span>
                </span>
                <span className={cn("font-medium tabular-nums text-sm", row.text)}>
                  {row.count}
                </span>
              </div>
            ))}
          </div>

          {priorityTopics.length > 0 ? (
            <div className="pt-3 border-t border-brandBorder space-y-1.5">
              <p className="text-xs text-brandText-muted">Lowest-mastery topics</p>
              <div className="space-y-1">
                {priorityTopics.map((t) => (
                  <Link
                    key={t.topicId}
                    href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(t.topicId)}`}
                    className="flex items-center justify-between gap-2 text-xs hover:text-accent transition-colors py-0.5"
                  >
                    <span className="truncate text-brandText-primary hover:text-accent">{t.topicTitle}</span>
                    <span className="tabular-nums text-brandText-muted shrink-0">
                      {Math.round(t.masteryScore)}%
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="pt-3 border-t border-brandBorder text-xs text-brandText-muted">
              Complete a diagnostic session to identify topics that need attention.
            </p>
          )}
        </Card>
      </div>

      <LearningTimeline timeline={timeline} isSample={isDemo} canStart={topics.length > 0} />

      {/* Restrained High-Confidence Mistake Callout */}
      {primaryBlindSpot && (
        <div className="rounded-panel border border-[#E5D0C6] bg-warm-soft/50 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-9 w-9 rounded-control bg-warm-soft text-warm flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="h-4 w-4" strokeWidth={1.6} />
            </div>
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-medium text-warm">
                High-confidence mistake to review first
              </p>
              <h3 className="text-sm font-medium text-brandText-primary">
                {primaryBlindSpot.topicTitle}
              </h3>
              <p className="text-xs sm:text-sm text-brandText-secondary leading-relaxed max-w-2xl">
                {primaryBlindSpot.remedyAction}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(primaryBlindSpot.topicId)}`}>
              <Button variant="primary" size="sm">Retest topic</Button>
            </Link>
            <Link href="/gap-report">
              <Button variant="secondary" size="sm">Inspect evidence</Button>
            </Link>
          </div>
        </div>
      )}

      {/* Today's Work + Quick Links */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-brandBorder">
            <div>
              <h2 className="text-base font-medium text-brandText-primary">Recommended for today</h2>
              <p className="text-xs text-brandText-secondary mt-0.5">
                Next tasks from your study plan, ordered by gap severity and prerequisite depth.
              </p>
            </div>

            <Link
              href="/planner"
              className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1 shrink-0"
            >
              <span>Full plan</span>
              <ArrowRight className="h-3 w-3" strokeWidth={1.6} />
            </Link>
          </div>

          {day1Tasks.length === 0 ? (
            <EmptyState
              icon={CalendarCheck2}
              title={topics.length === 0 ? "No study plan yet" : "No tasks scheduled for today"}
              description={
                topics.length === 0
                  ? "Upload a syllabus in Course materials to extract topics and generate your revision plan."
                  : "Open your study plan to adjust your daily time budget and schedule upcoming tasks."
              }
              action={
                <Link href={topics.length === 0 ? "/materials" : "/planner"}>
                  <Button variant="secondary" size="sm">
                    {topics.length === 0 ? "Go to course materials" : "Open study plan"}
                  </Button>
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-brandBorder">
              {day1Tasks.slice(0, 3).map((task) => {
                const isDone = task.status === "completed" || completedTaskIds.includes(task.id);
                return (
                  <li key={task.id} className="py-3.5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleTaskCompletion(task.id)}
                        aria-label={isDone ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
                        aria-pressed={isDone}
                        className={cn(
                          "mt-0.5 h-5 w-5 rounded border flex items-center justify-center shrink-0 transition-colors",
                          isDone
                            ? "bg-status-success border-status-success text-white"
                            : "border-brandBorder-strong bg-surface hover:border-accent"
                        )}
                      >
                        {isDone && <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.2} />}
                      </button>

                      <div className="space-y-1 min-w-0">
                        <p
                          className={cn(
                            "text-sm font-medium leading-snug",
                            isDone ? "text-brandText-muted line-through" : "text-brandText-primary"
                          )}
                        >
                          {task.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-brandText-muted">
                          <span className="capitalize">{task.taskType.replace(/_/g, " ")}</span>
                          <span>·</span>
                          <span className="tabular-nums">{task.allocatedMinutes} min</span>
                          {task.citationReference && (
                            <>
                              <span>·</span>
                              <span className="truncate">{task.citationReference}</span>
                            </>
                          )}
                          {isDone && (
                            <span className="text-status-success font-medium">Completed</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <Link href="/planner" className="shrink-0">
                      <Button variant="quiet" size="sm" className="text-accent">
                        Open
                      </Button>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-4 space-y-2">
          <h2 className="text-base font-medium text-brandText-primary pb-3 border-b border-brandBorder">
            Workspace areas
          </h2>
          <nav aria-label="Workspace shortcuts" className="divide-y divide-brandBorder">
            {[
              { href: "/study", title: "Study hub", sub: "Focus timer, due cards and next actions", icon: Target },
              { href: "/materials", title: "Course materials", sub: "Documents and 3D prerequisite map", icon: FolderGit2 },
              { href: "/diagnostic", title: "Diagnostic lab", sub: "Confidence-coupled questions", icon: Stethoscope },
              { href: "/gap-report", title: "Learning gaps", sub: "Calibration and source ledger", icon: BarChart3 },
              { href: "/planner", title: "Study plan", sub: "Time-bounded revision schedule", icon: CalendarCheck2 },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="py-3 flex items-center justify-between gap-3 group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-8 w-8 rounded-control bg-surface-subtle border border-brandBorder flex items-center justify-center text-brandText-secondary group-hover:text-accent shrink-0">
                      <Icon className="h-4 w-4" strokeWidth={1.6} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-brandText-primary group-hover:text-accent transition-colors">
                        {item.title}
                      </p>
                      <p className="text-xs text-brandText-muted truncate">{item.sub}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-brandText-muted group-hover:text-accent shrink-0" strokeWidth={1.6} />
                </Link>
              );
            })}
          </nav>
        </Card>
      </div>
    </div>
  );
}
