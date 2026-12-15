"use client";

// ==============================================================================
// GapLens AI — Screen 6: Study Plan & Time Budget
// Compact summary row, dynamic relative dates (no stale seed dates),
// keyboard-friendly time budget slider + numeric input, expandable task rows,
// and unified Study Assistant trigger via WorkspaceContext.
// ==============================================================================

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Timer,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { computeExamRoiRankings } from "@/lib/algorithms/exam-roi";
import { readJsonResponse } from "@/lib/http";
import {
  Button,
  Card,
  EmptyState,
  InlineNotice,
  PageHeader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui/design-system";
import { cn } from "@/lib/utils";

const TASK_TYPE_LABELS: Record<string, string> = {
  read_source: "Read source",
  copilot_lesson: "Guided review",
  practice_drill: "Practice drill",
  retest: "Topic retest",
  spaced_review: "Spaced review",
};

const BUDGET_PRESETS = [
  { label: "15m", value: 15 },
  { label: "30m", value: 30 },
  { label: "45m", value: 45 },
  { label: "60m", value: 60 },
  { label: "90m", value: 90 },
  { label: "2h", value: 120 },
  { label: "4h", value: 240 },
];

function formatStudyDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  if (remainingMins === 0) return `${hours} hr${hours > 1 ? "s" : ""}`;
  return `${hours}h ${remainingMins}m`;
}

function getRelativeDayDisplay(dayNumber: number): { label: string; dateText: string } {
  const target = new Date();
  target.setDate(target.getDate() + (dayNumber - 1));
  const dateText = target.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const label = dayNumber === 1 ? "Today" : dayNumber === 2 ? "Tomorrow" : `Day ${dayNumber}`;
  return { label, dateText };
}

export default function PlannerPage() {
  const {
    workspace,
    topics,
    prerequisites,
    revisionSchedule,
    dailyMinutes,
    completedTaskIds,
    toggleTaskCompletion,
    setDailyMinutes,
    regenerateSchedule,
    setRevisionSchedule,
    openCopilot,
    isDemo,
  } = useWorkspace();

  const [customMinutesInput, setCustomMinutesInput] = useState(String(dailyMinutes));
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);

  useEffect(() => {
    setCustomMinutesInput(String(dailyMinutes));
  }, [dailyMinutes]);

  const plan = revisionSchedule;
  const totalTasks = plan.days.reduce((sum, d) => sum + d.tasks.length, 0);
  const effectiveCompleted = useMemo(() => {
    let count = 0;
    for (const day of plan.days) {
      for (const task of day.tasks) {
        if (task.status === "completed" || completedTaskIds.includes(task.id)) count += 1;
      }
    }
    return count;
  }, [plan, completedTaskIds]);

  const pendingCount = totalTasks - effectiveCompleted;
  const utilization =
    plan.totalAvailableMinutes > 0
      ? Math.min(100, Math.round((plan.totalAllocatedMinutes / plan.totalAvailableMinutes) * 100))
      : 0;

  const topRoi = useMemo(
    () => (topics.length > 0 ? computeExamRoiRankings(topics).slice(0, 3) : []),
    [topics]
  );

  const onBudgetChange = async (value: number) => {
    const clamped = Math.max(15, Math.min(1440, value));
    setDailyMinutes(clamped);
    setScheduleNotice(null);

    if (isDemo) {
      regenerateSchedule(clamped);
      return;
    }

    try {
      fetch(`/api/workspaces/${encodeURIComponent(workspace.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dailyStudyMinutes: clamped }),
      }).catch(() => undefined);

      const res = await fetch("/api/planner/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          dailyMinutes: clamped,
          daysRemaining: plan.totalDays || 7,
          examDate: plan.examDate || workspace.exam_date || null,
          topics,
          prerequisites,
        }),
      });
      const data = await readJsonResponse(res);
      const serverPlan = (data as any)?.plan || (Array.isArray((data as any)?.days) ? data : null);
      if (res.ok && serverPlan) {
        setRevisionSchedule(serverPlan);
      } else {
        regenerateSchedule(clamped);
        setScheduleNotice(
          "Updated schedule locally because the server planner was unavailable."
        );
      }
    } catch {
      regenerateSchedule(clamped);
      setScheduleNotice(
        "Updated schedule locally because the server planner could not be reached."
      );
    }
  };

  const weakTopics = topics.filter((t) => t.classification === "weak");

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title="Your study plan"
          description={
            isDemo
              ? "Sample schedule packed from OS CS-301 priorities so each day stays within your time budget."
              : "A realistic schedule built from your priorities and the time you have available each day."
          }
          action={
            <Button type="button" variant="primary" onClick={() => openCopilot()}>
              <MessageSquare className="h-4 w-4" strokeWidth={1.6} />
              <span>Ask study assistant</span>
            </Button>
          }
        />
      </div>

      {scheduleNotice && (
        <InlineNotice variant="warning">{scheduleNotice}</InlineNotice>
      )}

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Daily budget", value: formatStudyDuration(dailyMinutes), sub: `${dailyMinutes} min per day` },
          { label: "Time scheduled", value: formatStudyDuration(plan.totalAllocatedMinutes), sub: `${utilization}% of available` },
          { label: "Tasks remaining", value: String(pendingCount), sub: `${effectiveCompleted} completed` },
          { label: "Deferred tasks", value: String(plan.deferredTasksCount), sub: plan.deferredTasksCount > 0 ? "Increase budget to fit" : "Everything fits" },
        ].map((stat) => (
          <Card key={stat.label} className="p-4 space-y-1">
            <p className="text-xs text-brandText-muted">{stat.label}</p>
            <p className="text-2xl font-medium text-brandText-primary tabular-nums">
              {stat.value}
            </p>
            <p className="text-xs text-brandText-secondary tabular-nums">{stat.sub}</p>
          </Card>
        ))}
      </div>

      {/* Time Budget Control */}
      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-brandBorder">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-accent" strokeWidth={1.6} />
            <h2 className="text-base font-medium text-brandText-primary">
              Daily study time budget
            </h2>
          </div>
          <p className="text-xs text-brandText-secondary">
            Updating your budget repacks pending tasks so no day exceeds your limit.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="daily-budget-slider" className="sr-only">
            Daily study budget in minutes
          </label>
          <input
            id="daily-budget-slider"
            type="range"
            min={15}
            max={1440}
            step={15}
            value={dailyMinutes}
            onChange={(e) => onBudgetChange(Number(e.target.value))}
            className="w-full accent-[#4C6477] cursor-pointer"
          />
          <div className="flex justify-between text-xs text-brandText-muted tabular-nums">
            <span>15m</span>
            <span>2h</span>
            <span>6h</span>
            <span>12h</span>
            <span>24h</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick time presets">
            {BUDGET_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                aria-pressed={dailyMinutes === preset.value}
                onClick={() => onBudgetChange(preset.value)}
                className={cn(
                  "h-8 px-3 rounded-control text-xs font-medium tabular-nums transition-colors border",
                  dailyMinutes === preset.value
                    ? "bg-accent border-accent text-white"
                    : "bg-surface border-brandBorder text-brandText-secondary hover:bg-surface-subtle hover:text-brandText-primary"
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="custom-study-minutes" className="text-xs text-brandText-secondary">
              Custom minutes
            </label>
            <input
              id="custom-study-minutes"
              type="number"
              min={15}
              max={1440}
              step={5}
              value={customMinutesInput}
              onChange={(e) => {
                const str = e.target.value;
                setCustomMinutesInput(str);
                const val = Number(str);
                if (val >= 15 && val <= 1440) {
                  onBudgetChange(val);
                }
              }}
              onBlur={() => {
                const val = Number(customMinutesInput);
                const clamped = Math.max(15, Math.min(1440, Number.isNaN(val) || val <= 0 ? 60 : val));
                setCustomMinutesInput(String(clamped));
                if (clamped !== dailyMinutes) onBudgetChange(clamped);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const val = Number(customMinutesInput);
                  const clamped = Math.max(15, Math.min(1440, Number.isNaN(val) || val <= 0 ? 60 : val));
                  setCustomMinutesInput(String(clamped));
                  if (clamped !== dailyMinutes) onBudgetChange(clamped);
                }
              }}
              className="w-20 h-8 px-2.5 text-xs tabular-nums rounded-control border border-brandBorder bg-surface text-brandText-primary focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      </Card>

      {/* Deferred Tasks Warning */}
      {plan.deferredTasksCount > 0 && (
        <InlineNotice variant="warning">
          {plan.deferredTasksCount} task{plan.deferredTasksCount === 1 ? "" : "s"} did not fit within your {formatStudyDuration(dailyMinutes)} daily budget. Increase your daily time to schedule more work.
        </InlineNotice>
      )}

      {/* Day-by-Day Schedule */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-brandBorder">
          <div>
            <h2 className="text-base font-medium text-brandText-primary">Schedule by day</h2>
            <p className="text-xs text-brandText-secondary mt-0.5">
              Expand any task to view its description, source reference, or open it with the study assistant.
            </p>
          </div>
          {isDemo && (
            <StatusBadge variant="neutral" label="Sample schedule" />
          )}
        </div>

        {plan.days.length === 0 ? (
          <EmptyState
            icon={CalendarCheck2}
            title={topics.length > 0 ? "Ready to build your schedule" : "No revision tasks yet"}
            description={
              topics.length > 0
                ? `Generate a study plan from your ${topics.length} extracted topics fitted to ${dailyMinutes} minutes per day.`
                : "Upload a syllabus in Course materials to extract topics and generate your daily study plan."
            }
            action={
              topics.length > 0 ? (
                <Button variant="primary" onClick={() => onBudgetChange(dailyMinutes)}>
                  Generate study plan
                </Button>
              ) : (
                <Link href="/materials">
                  <Button variant="primary">Go to course materials</Button>
                </Link>
              )
            }
          />
        ) : (
          <div className="space-y-5">
            {plan.days.map((day) => {
              const done = day.tasks.filter(
                (t) => t.status === "completed" || completedTaskIds.includes(t.id)
              ).length;
              const { label: dayLabel, dateText } = getRelativeDayDisplay(day.dayNumber);

              return (
                <Card key={day.dayNumber} className="p-0 overflow-hidden">
                  <div className="px-5 py-3.5 bg-surface-subtle/70 border-b border-brandBorder space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="text-sm font-medium text-brandText-primary">{dayLabel}</span>
                        <span className="text-xs text-brandText-muted">{dateText}</span>
                        <span className="text-xs text-brandText-muted tabular-nums">
                          · {done} of {day.tasks.length} done
                        </span>
                      </div>
                      <span className="text-xs text-brandText-secondary tabular-nums">
                        {day.allocatedMinutes} / {day.availableMinutes} min
                      </span>
                    </div>
                    <ProgressBar
                      value={day.allocatedMinutes}
                      max={day.availableMinutes}
                      label={`${dayLabel} time allocation`}
                    />
                  </div>

                  {day.tasks.length === 0 ? (
                    <p className="p-6 text-center text-xs text-brandText-muted">
                      No tasks scheduled for {dayLabel.toLowerCase()}. Increase your daily budget to include more sessions.
                    </p>
                  ) : (
                    <ul className="divide-y divide-brandBorder">
                      {day.tasks.map((task) => {
                        const isDone =
                          task.status === "completed" || completedTaskIds.includes(task.id);
                        const isExpanded = expandedTaskId === task.id;
                        return (
                          <li key={task.id} className={cn(isDone && "bg-surface-subtle/30")}>
                            <div className="px-5 py-3.5 flex items-start gap-3">
                              <button
                                type="button"
                                onClick={() => toggleTaskCompletion(task.id)}
                                aria-label={
                                  isDone
                                    ? `Mark "${task.title}" incomplete`
                                    : `Mark "${task.title}" complete`
                                }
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

                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                                className="flex-1 min-w-0 flex items-start justify-between gap-3 text-left"
                              >
                                <div className="space-y-1 min-w-0">
                                  <p
                                    className={cn(
                                      "text-sm font-medium leading-snug",
                                      isDone ? "text-brandText-secondary line-through" : "text-brandText-primary"
                                    )}
                                  >
                                    {task.title}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-brandText-muted">
                                    <span>{TASK_TYPE_LABELS[task.taskType] || task.taskType.replace(/_/g, " ")}</span>
                                    <span>·</span>
                                    <span className="tabular-nums">{task.allocatedMinutes} min</span>
                                    {isDone && (
                                      <StatusBadge variant="success" label="Completed" />
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 pt-0.5">
                                  <span className="text-xs text-brandText-muted tabular-nums hidden sm:inline">
                                    Priority {Math.round(task.priorityScore)}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                                  ) : (
                                    <ChevronDown className="h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                                  )}
                                </div>
                              </button>
                            </div>

                            {isExpanded && (
                              <div className="pl-13 pr-5 pb-4 pt-1 ml-8 space-y-3 text-xs border-t border-brandBorder/50">
                                {task.description && (
                                  <p className="text-brandText-secondary leading-relaxed pt-2">
                                    {task.description}
                                  </p>
                                )}

                                {task.citationReference && (
                                  <p className="inline-flex items-center gap-1.5 text-brandText-secondary bg-surface-subtle border border-brandBorder px-2.5 py-1 rounded-control">
                                    <BookOpen className="h-3.5 w-3.5 text-accent shrink-0" strokeWidth={1.6} />
                                    <span>{task.citationReference}</span>
                                  </p>
                                )}

                                <div className="flex flex-wrap items-center gap-2">
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    onClick={() =>
                                      openCopilot({
                                        id: task.topicId,
                                        title: task.topicTitle,
                                      })
                                    }
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                                    <span>Ask study assistant</span>
                                  </Button>

                                  <Link
                                    href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(task.topicId)}`}
                                  >
                                    <Button variant="quiet" size="sm" className="text-accent">
                                      <span>Practice topic</span>
                                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                                    </Button>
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
              );
            })}
          </div>
        )}
      </section>

      {/* Compact High-Return Topics & Weak Topic Shortcuts */}
      {(topRoi.length > 0 || weakTopics.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {topRoi.length > 0 && (
            <Card className="space-y-3">
              <div className="pb-2 border-b border-brandBorder">
                <h3 className="text-sm font-medium text-brandText-primary">
                  Highest exam return per hour
                </h3>
                <p className="text-xs text-brandText-muted mt-0.5">
                  Estimated from exam weight and current mastery gap
                </p>
              </div>
              <ul className="divide-y divide-brandBorder text-xs">
                {topRoi.map((item) => (
                  <li key={item.topicId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-brandText-primary truncate">{item.topicTitle}</p>
                      <p className="text-brandText-muted tabular-nums">
                        {Math.round(item.currentMastery)}% mastery · ~{item.estimatedMinutes} min drill
                      </p>
                    </div>
                    <span className="text-accent font-medium tabular-nums shrink-0">
                      +{item.expectedMarksGainPerHour} marks/hr
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="space-y-3">
            <div className="pb-2 border-b border-brandBorder">
              <h3 className="text-sm font-medium text-brandText-primary">
                Quick retest links
              </h3>
              <p className="text-xs text-brandText-muted mt-0.5">
                Jump straight into a weak-topic check
              </p>
            </div>
            {weakTopics.length === 0 ? (
              <p className="text-xs text-brandText-muted py-3">
                No topics currently classified as needing work.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {weakTopics.map((t) => (
                  <Link
                    key={t.id}
                    href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(t.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-control border border-[#E5D0C6] bg-warm-soft/60 px-3 py-1.5 text-xs font-medium text-warm hover:bg-warm-soft transition-colors"
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                    <span>{t.title}</span>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
