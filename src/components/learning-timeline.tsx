"use client";

// Learning timeline built only from recorded answers (each with its real
// answered_at time). No projections, no smoothing: days without answers are
// simply absent, and the first-vs-latest comparison only appears when both
// days have enough answers to mean something.

import React from "react";
import Link from "next/link";
import { History } from "lucide-react";
import { Button, Card, EmptyState } from "@/components/ui/design-system";
import { MIN_ANSWERS_FOR_TREND, type LearningTimeline as Timeline } from "@/lib/learning-journey";
import { cn } from "@/lib/utils";

const MAX_DAYS_SHOWN = 10;

function formatDay(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function LearningTimeline({ timeline, isSample, canStart }: { timeline: Timeline; isSample: boolean; canStart: boolean }) {
  const recent = timeline.days.slice(-MAX_DAYS_SHOWN).reverse();

  return (
    <Card as="section" aria-labelledby="timeline-heading" className="space-y-4" data-timeline>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3 border-b border-brandBorder">
        <div className="space-y-0.5">
          <h2 id="timeline-heading" className="text-base font-medium text-brandText-primary">
            Learning timeline
          </h2>
          <p className="text-xs text-brandText-secondary">
            {isSample ? "Sample course answers, " : "Your recorded answers, "}grouped by the day you gave them.
          </p>
        </div>
        {timeline.totalAnswers > 0 && (
          <dl className="flex gap-5 text-xs">
            {[
              ["Answers", timeline.totalAnswers],
              ["Active days", timeline.activeDays],
              ["Topics practised", timeline.topicsPractised],
            ].map(([label, value]) => (
              <div key={label as string}>
                <dt className="text-brandText-muted">{label}</dt>
                <dd className="text-sm font-medium text-brandText-primary tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {timeline.totalAnswers === 0 ? (
        <EmptyState
          icon={History}
          title="Your timeline starts with your first answers"
          description={
            canStart
              ? "Take a short diagnostic. Each answer is recorded with its date, so you can see accuracy change over the days you study."
              : "Extract topics from your syllabus first; then a diagnostic records your first answers here."
          }
          action={
            <Link href={canStart ? "/diagnostic" : "/materials"}>
              <Button variant="secondary" size="sm" tabIndex={-1}>
                {canStart ? "Start diagnostic" : "Go to course materials"}
              </Button>
            </Link>
          }
        />
      ) : (
        <>
          <p className="text-sm text-brandText-secondary" data-timeline-trend>
            {timeline.trend
              ? `Accuracy went from ${timeline.trend.from.accuracy}% on ${formatDay(timeline.trend.from.day)} to ${timeline.trend.to.accuracy}% on ${formatDay(timeline.trend.to.day)} (${timeline.trend.delta >= 0 ? "+" : ""}${timeline.trend.delta} points).`
              : `A first-to-latest comparison appears once two separate days each have at least ${MIN_ANSWERS_FOR_TREND} answers.`}
          </p>
          <ol className="space-y-2.5" aria-label="Accuracy by study day, newest first">
            {recent.map((d) => (
              <li key={d.day} className="grid grid-cols-[6.5rem_1fr] sm:grid-cols-[8rem_1fr_auto] items-center gap-x-3 gap-y-1 text-xs">
                <span className="text-brandText-secondary tabular-nums">{formatDay(d.day)}</span>
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2 flex-1 rounded-full bg-surface-muted overflow-hidden"
                    role="img"
                    aria-label={`${d.accuracy}% correct: ${d.correct} of ${d.answers} answers`}
                  >
                    <span
                      className={cn("block h-full rounded-full", d.accuracy >= 80 ? "bg-status-success" : d.accuracy >= 55 ? "bg-status-warning" : "bg-status-danger")}
                      style={{ width: `${Math.max(d.accuracy, 2)}%` }}
                    />
                  </span>
                  <span className="w-10 text-right font-medium text-brandText-primary tabular-nums">{d.accuracy}%</span>
                </span>
                <span className="col-span-2 sm:col-span-1 text-brandText-muted tabular-nums">
                  {d.correct}/{d.answers} correct
                  {d.newTopics > 0 && ` · ${d.newTopics} new topic${d.newTopics === 1 ? "" : "s"}`}
                  {d.confidentMistakes > 0 && (
                    <span className="text-warm"> · {d.confidentMistakes} confident mistake{d.confidentMistakes === 1 ? "" : "s"}</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
          {timeline.days.length > MAX_DAYS_SHOWN && (
            <p className="text-xs text-brandText-muted">Showing the latest {MAX_DAYS_SHOWN} of {timeline.days.length} study days.</p>
          )}
        </>
      )}
    </Card>
  );
}
