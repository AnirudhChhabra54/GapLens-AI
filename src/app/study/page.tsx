"use client";

// ==============================================================================
// GapLens AI — Study hub
// One place for today's next actions, focus sessions and spaced retrieval,
// built only from real workspace state (topics, gap report, plan, history).
// ==============================================================================

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  CheckCircle2,
  Flame,
  FolderGit2,
  Layers,
  Printer,
  Stethoscope,
  Target,
  Timer,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Card, InlineNotice, PageHeader, ProgressBar } from "@/components/ui/design-system";
import { FocusTimer } from "@/components/study-hub/focus-timer";
import { RetrievalDeck } from "@/components/study-hub/retrieval-deck";
import { DailyThought } from "@/components/study-hub/daily-thought";
import { SyncStatus } from "@/components/study-hub/sync-status";
import { useStudyHub } from "@/hooks/use-study-hub";
import { addDays, buildRetrievalDeck, summarizeDeck, toIsoDate, daysBetween } from "@/lib/study-hub/spaced-retrieval";
import { focusMinutesOn, focusStreak, toggleId } from "@/lib/study-hub/store";
import { cn } from "@/lib/utils";

interface NextAction {
  id: string;
  title: string;
  detail: string;
  href: string;
  cta: string;
  icon: typeof Target;
}

function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = new Date();
      if (toIsoDate(now) !== toIsoDate(today)) setToday(now);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [today]);
  return today;
}

export default function StudyHubPage() {
  const {
    profile,
    workspace,
    topics,
    gapReport,
    revisionSchedule,
    completedTaskIds,
    toggleTaskCompletion,
    storedAnswerHistory,
    isDemo,
    isLoggedIn,
  } = useWorkspace();

  const today = useToday();
  const todayIso = toIsoDate(today);
  const { state, update, ready, storageError, storageKey, sync } = useStudyHub(profile?.id, workspace?.id, workspace?.daily_study_minutes, {
    cloud: isLoggedIn && !isDemo,
  });

  const deck = useMemo(() => buildRetrievalDeck(topics, gapReport), [topics, gapReport]);
  const deckSummary = useMemo(() => summarizeDeck(deck, state.cards, todayIso), [deck, state.cards, todayIso]);

  const focusToday = focusMinutesOn(state, todayIso);
  const streak = focusStreak(state, todayIso, addDays);
  const week = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const day = addDays(todayIso, i - 6);
        const [y, m, d] = day.split("-").map(Number);
        return {
          day,
          label: new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "narrow" }),
          long: new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }),
          minutes: focusMinutesOn(state, day),
        };
      }),
    [state, todayIso]
  );
  const weekMax = Math.max(state.dailyFocusGoalMinutes, ...week.map((w) => w.minutes));
  const weekTotal = week.reduce((s, w) => s + w.minutes, 0);

  const planTasks = revisionSchedule?.days?.[0]?.tasks ?? [];
  const isDone = (t: (typeof planTasks)[number]) => t.status === "completed" || completedTaskIds.includes(t.id);
  const planDone = planTasks.filter(isDone).length;
  const nextTask = planTasks.find((t) => !isDone(t)) ?? null;

  const weakest = useMemo(
    () =>
      [...(gapReport?.topics ?? [])]
        .filter((t) => t.classification === "weak" || t.classification === "medium")
        .sort((a, b) => a.masteryScore - b.masteryScore)[0] ?? null,
    [gapReport]
  );
  const blindSpot = gapReport?.blindSpots?.items?.[0] ?? null;
  const focusTopic = nextTask?.topicTitle ?? weakest?.topicTitle ?? null;

  const examDate = workspace?.exam_date ?? null;
  const examDays = examDate ? daysBetween(todayIso, examDate) : null;
  const upcomingExam = examDays !== null && examDays >= 0 ? examDate : null;

  const actions = useMemo<NextAction[]>(() => {
    const list: NextAction[] = [];
    if (topics.length === 0) {
      list.push({
        id: "materials",
        title: "Add your course materials",
        detail: "Upload a syllabus or notes so GapLens can extract topics and build cards.",
        href: "/materials",
        cta: "Upload",
        icon: FolderGit2,
      });
    }
    if (deckSummary.dueToday > 0) {
      list.push({
        id: "review",
        title: `Review ${deckSummary.dueToday} retrieval card${deckSummary.dueToday === 1 ? "" : "s"}`,
        detail: deckSummary.newCards > 0 ? `${deckSummary.newCards} new from your syllabus and past mistakes` : "Scheduled reviews due today",
        href: "#review",
        cta: "Start",
        icon: Layers,
      });
    }
    if (blindSpot) {
      list.push({
        id: "blind-spot",
        title: `Retest: ${blindSpot.topicTitle}`,
        detail: "You answered this confidently but incorrectly — the highest-value fix.",
        href: `/diagnostic?mode=retest&topicId=${encodeURIComponent(blindSpot.topicId)}`,
        cta: "Retest",
        icon: Stethoscope,
      });
    } else if (topics.length > 0 && storedAnswerHistory.length === 0 && (gapReport?.readiness?.assessedTopicsCount ?? 0) === 0) {
      list.push({
        id: "diagnostic",
        title: "Take your first diagnostic",
        detail: "A short confidence-rated quiz shows where your real gaps are.",
        href: "/diagnostic",
        cta: "Begin",
        icon: Stethoscope,
      });
    }
    if (nextTask) {
      list.push({
        id: `task-${nextTask.id}`,
        title: nextTask.title,
        detail: `Next in your study plan · ${nextTask.allocatedMinutes} min`,
        href: "/planner",
        cta: "Open plan",
        icon: CalendarCheck2,
      });
    }
    if (focusToday < state.dailyFocusGoalMinutes) {
      list.push({
        id: "focus",
        title: `Focus ${state.dailyFocusGoalMinutes - focusToday} more minutes today`,
        detail: focusTopic ? `Suggested: ${focusTopic}` : "Use a timed session to protect deep work.",
        href: "#focus",
        cta: "Focus",
        icon: Timer,
      });
    }
    return list.slice(0, 4);
  }, [topics.length, deckSummary, blindSpot, storedAnswerHistory.length, gapReport, nextTask, focusToday, state.dailyFocusGoalMinutes, focusTopic]);

  const dateLabel = today.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title="Study hub"
          description="Today's next steps, focused study time and spaced retrieval — built from your own topics, mistakes and plan."
          action={
            <Link href="/study/pack">
              <Button variant="secondary">
                <Printer className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                Study pack
              </Button>
            </Link>
          }
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-brandText-secondary">
            <span className="tabular-nums">{dateLabel}</span>
            {upcomingExam && (
              <>
                <span className="text-brandBorder-strong" aria-hidden="true">·</span>
                <span className="tabular-nums">{examDays === 0 ? "Exam today" : `${examDays} day${examDays === 1 ? "" : "s"} to exam`}</span>
              </>
            )}
            <span className="text-brandBorder-strong hidden sm:inline" aria-hidden="true">·</span>
            <span className="basis-full sm:basis-auto">
              <SyncStatus sync={sync} isSample={isDemo} />
            </span>
          </div>
        </PageHeader>
      </div>

      {storageError && <InlineNotice variant="warning">{storageError}</InlineNotice>}

      <DailyThought
        today={today}
        savedIds={state.savedThoughtIds}
        dismissedIds={state.dismissedThoughtIds}
        onToggleSave={(id) => update((p) => ({ ...p, savedThoughtIds: toggleId(p.savedThoughtIds, id) }))}
        onDismiss={(id) => update((p) => ({ ...p, dismissedThoughtIds: [...new Set([...p.dismissedThoughtIds, id])] }))}
        onRestore={() => update((p) => ({ ...p, dismissedThoughtIds: [] }))}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Next actions */}
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-brandBorder">
            <div>
              <h2 className="text-base font-medium text-brandText-primary">Next actions</h2>
              <p className="text-xs text-brandText-secondary mt-0.5">Ordered by what will move your preparation most today.</p>
            </div>
          </div>
          {actions.length === 0 ? (
            <div className="py-6 text-center space-y-1" role="status">
              <CheckCircle2 className="h-6 w-6 mx-auto text-status-success" strokeWidth={1.6} aria-hidden="true" />
              <p className="text-sm font-medium text-brandText-primary">You&apos;ve done today&apos;s essentials</p>
              <p className="text-xs text-brandText-secondary">Extra practice in the Diagnostic lab will sharpen your evidence.</p>
            </div>
          ) : (
            <ol className="divide-y divide-brandBorder">
              {actions.map((a, i) => {
                const Icon = a.icon;
                const isAnchor = a.href.startsWith("#");
                const content = (
                  <>
                    <span className="flex items-start gap-3 min-w-0">
                      <span className="h-8 w-8 rounded-control bg-surface-subtle border border-brandBorder flex items-center justify-center text-brandText-secondary group-hover:text-accent shrink-0">
                        <Icon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="sr-only">Step {i + 1}: </span>
                        <span className="block text-sm font-medium text-brandText-primary group-hover:text-accent transition-colors leading-snug">
                          {a.title}
                        </span>
                        <span className="block text-xs text-brandText-muted mt-0.5">{a.detail}</span>
                      </span>
                    </span>
                    <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-accent">
                      {a.cta}
                      <ArrowRight className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                  </>
                );
                const cls = "group py-3 flex items-center justify-between gap-4 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
                return (
                  <li key={a.id}>
                    {isAnchor ? (
                      <a href={a.href} className={cls}>{content}</a>
                    ) : (
                      <Link href={a.href} className={cls}>{content}</Link>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {nextTask && (
            <div className="pt-3 border-t border-brandBorder flex items-center justify-between gap-3 text-xs">
              <span className="text-brandText-secondary tabular-nums">
                Today&apos;s plan: {planDone} of {planTasks.length} task{planTasks.length === 1 ? "" : "s"} done
              </span>
              <button
                type="button"
                onClick={() => toggleTaskCompletion(nextTask.id)}
                className="font-medium text-accent hover:underline"
              >
                Mark “{nextTask.title.length > 32 ? `${nextTask.title.slice(0, 32)}…` : nextTask.title}” done
              </button>
            </div>
          )}
        </Card>

        {/* Today's progress */}
        <Card className="lg:col-span-5 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-brandBorder">
            <h2 className="text-base font-medium text-brandText-primary">Today&apos;s progress</h2>
            {streak > 0 && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-warm tabular-nums">
                <Flame className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                {streak}-day focus streak
              </span>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-brandText-secondary">Focused time</span>
                <span className="font-medium text-brandText-primary tabular-nums">
                  {ready ? `${focusToday} / ${state.dailyFocusGoalMinutes} min` : "…"}
                </span>
              </div>
              <ProgressBar value={focusToday} max={state.dailyFocusGoalMinutes} label="Focused minutes toward today's goal" />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-brandText-secondary">Cards reviewed</span>
                <span className="font-medium text-brandText-primary tabular-nums">
                  {ready ? `${deckSummary.reviewedToday} / ${Math.min(state.dailyCardGoal, Math.max(deck.length, 1))}` : "…"}
                </span>
              </div>
              <ProgressBar
                value={deckSummary.reviewedToday}
                max={Math.min(state.dailyCardGoal, Math.max(deck.length, 1))}
                label="Cards reviewed toward today's goal"
                variant="warm"
              />
            </div>
            {planTasks.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-brandText-secondary">Plan tasks</span>
                  <span className="font-medium text-brandText-primary tabular-nums">{planDone} / {planTasks.length}</span>
                </div>
                <ProgressBar value={planDone} max={planTasks.length} label="Study plan tasks completed today" variant="success" />
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-brandBorder space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-brandText-muted">Last 7 days</span>
              <span className="text-brandText-secondary tabular-nums">{weekTotal} min focused</span>
            </div>
            <ul className="grid grid-cols-7 gap-1.5 items-end h-16" aria-label="Focused minutes over the last 7 days">
              {week.map((w) => (
                <li key={w.day} className="flex flex-col items-center gap-1 h-full justify-end">
                  <span className="sr-only">{w.long}: {w.minutes} minutes</span>
                  <span
                    aria-hidden="true"
                    className={cn("w-full rounded-sm", w.day === todayIso ? "bg-accent" : "bg-accent/35", w.minutes === 0 && "bg-surface-muted")}
                    style={{ height: `${Math.max(6, (w.minutes / Math.max(weekMax, 1)) * 100)}%` }}
                  />
                  <span aria-hidden="true" className="text-[10px] text-brandText-muted">{w.label}</span>
                </li>
              ))}
            </ul>
          </div>

          <details className="pt-3 border-t border-brandBorder group">
            <summary className="cursor-pointer text-xs font-medium text-accent list-none inline-flex items-center gap-1 [&::-webkit-details-marker]:hidden">
              <Target className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              Adjust daily goals
            </summary>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="text-xs text-brandText-secondary space-y-1">
                <span className="block">Focus minutes</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  step={5}
                  value={state.dailyFocusGoalMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 5 && v <= 600) update((p) => ({ ...p, dailyFocusGoalMinutes: Math.round(v) }));
                  }}
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none tabular-nums"
                />
              </label>
              <label className="text-xs text-brandText-secondary space-y-1">
                <span className="block">Cards per day</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={state.dailyCardGoal}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 1 && v <= 200) update((p) => ({ ...p, dailyCardGoal: Math.round(v) }));
                  }}
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none tabular-nums"
                />
              </label>
            </div>
          </details>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 space-y-4 scroll-mt-24" id="focus">
          <div className="pb-3 border-b border-brandBorder">
            <h2 className="text-base font-medium text-brandText-primary">Focus session</h2>
            <p className="text-xs text-brandText-secondary mt-0.5">
              Minutes count when you pause, reset or finish. The timer keeps running while GapLens is open on any page; time while it is closed isn&apos;t counted.
            </p>
          </div>
          <FocusTimer state={state} update={update} disabled={!ready} focusTopic={focusTopic} storageKey={storageKey} />
        </Card>

        <Card className="lg:col-span-7 space-y-4 scroll-mt-24" id="review">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-brandBorder">
            <div>
              <h2 className="text-base font-medium text-brandText-primary">Spaced retrieval</h2>
              <p className="text-xs text-brandText-secondary mt-0.5">
                Recall first, then check against your sources. Reviews space out as you remember{upcomingExam ? " and finish before your exam" : ""}.
              </p>
            </div>
            <dl className="flex gap-4 text-xs tabular-nums">
              {[
                ["Due", deckSummary.dueToday],
                ["Learning", deckSummary.learning],
                ["Secure", deckSummary.mature],
                ["Total", deckSummary.total],
              ].map(([k, v]) => (
                <div key={k as string} className="text-center">
                  <dt className="text-brandText-muted">{k}</dt>
                  <dd className="text-sm font-medium text-brandText-primary">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <RetrievalDeck deck={deck} state={state} update={update} today={todayIso} examDate={upcomingExam} disabled={!ready} />
          {deckSummary.dueToday === 0 && deckSummary.nextDueOn && (
            <p className="text-xs text-brandText-muted tabular-nums">
              Next review due {deckSummary.nextDueOn === addDays(todayIso, 1) ? "tomorrow" : deckSummary.nextDueOn}.
            </p>
          )}
        </Card>
      </div>

      <nav aria-label="Quick access" className="flex flex-wrap gap-2">
        {[
          { href: "/materials", label: "Course materials", icon: FolderGit2 },
          { href: "/diagnostic", label: "Diagnostic lab", icon: Stethoscope },
          { href: "/gap-report", label: "Learning gaps", icon: BarChart3 },
          { href: "/planner", label: "Study plan", icon: CalendarCheck2 },
        ].map((l) => (
          <Link key={l.href} href={l.href}>
            <Button variant="secondary" size="sm">
              <l.icon className="h-3.5 w-3.5 text-brandText-muted" strokeWidth={1.6} aria-hidden="true" />
              {l.label}
            </Button>
          </Link>
        ))}
        <span className="self-center text-xs text-brandText-muted ml-1 hidden sm:inline">
          Tip: press <kbd className="font-mono border border-brandBorder rounded px-1">⌘K</kbd> / <kbd className="font-mono border border-brandBorder rounded px-1">Ctrl K</kbd> to jump anywhere.
        </span>
      </nav>
    </div>
  );
}
