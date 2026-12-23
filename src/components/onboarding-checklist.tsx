"use client";

// Course setup checklist. Each step's state comes from buildJourney(), i.e.
// from documents, topics, answers, plan tasks and Study Hub activity the
// workspace actually has; it disappears once every step is done.

import React from "react";
import Link from "next/link";
import { ArrowRight, Check, Lock } from "lucide-react";
import { Button, Card, ProgressBar } from "@/components/ui/design-system";
import type { Journey, JourneyStep } from "@/lib/learning-journey";
import { openCourseSettings } from "@/lib/ui-events";
import { cn } from "@/lib/utils";

function StepAction({ step, primary }: { step: JourneyStep; primary: boolean }) {
  const label = (
    <>
      <span>{step.cta}</span>
      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
    </>
  );
  if (step.action === "settings") {
    return (
      <Button variant={primary ? "primary" : "secondary"} size="sm" onClick={openCourseSettings} data-journey-action={step.id}>
        {label}
      </Button>
    );
  }
  return (
    <Link href={step.href} data-journey-action={step.id}>
      <Button variant={primary ? "primary" : "secondary"} size="sm" tabIndex={-1}>
        {label}
      </Button>
    </Link>
  );
}

export function OnboardingChecklist({ journey, isSample }: { journey: Journey; isSample: boolean }) {
  if (journey.completed === journey.total) return null;
  const titleFor = (id: string) => journey.steps.find((s) => s.id === id)?.title ?? "the previous step";

  return (
    <Card as="section" aria-labelledby="journey-heading" className="space-y-5" data-onboarding>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 id="journey-heading" className="text-base font-medium text-brandText-primary">
            {isSample ? "How a course gets set up" : "Get your course ready"}
          </h2>
          <p className="text-sm text-brandText-secondary">
            {journey.next
              ? `Next: ${journey.next.title.toLowerCase()}. Each step unlocks the one after it.`
              : "Finish the step in progress to unlock the rest."}
          </p>
        </div>
        <div className="sm:w-56 shrink-0 space-y-1">
          <p className="text-xs text-brandText-muted tabular-nums sm:text-right">
            {journey.completed} of {journey.total} done
          </p>
          <ProgressBar value={journey.completed} max={journey.total} label="Course setup progress" variant="success" />
        </div>
      </div>

      <ol className="divide-y divide-brandBorder border-t border-brandBorder">
        {journey.steps.map((step, index) => {
          const isNext = journey.next?.id === step.id;
          const blocked = !step.done && !!step.blockedBy;
          return (
            <li
              key={step.id}
              className={cn("py-3.5 flex flex-col sm:flex-row sm:items-center gap-3", isNext && "sm:-mx-2 sm:px-2 rounded-control bg-accent-soft/40")}
              aria-current={isNext ? "step" : undefined}
              data-step={step.id}
              data-step-state={step.done ? "done" : blocked ? "blocked" : "todo"}
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <span
                  className={cn(
                    "mt-0.5 h-6 w-6 rounded-full border flex items-center justify-center shrink-0 text-xs tabular-nums",
                    step.done
                      ? "bg-status-success border-status-success text-white"
                      : blocked
                        ? "border-brandBorder bg-surface-subtle text-brandText-muted"
                        : "border-accent text-accent bg-surface"
                  )}
                  aria-hidden="true"
                >
                  {step.done ? <Check className="h-3.5 w-3.5" strokeWidth={2.4} /> : blocked ? <Lock className="h-3 w-3" strokeWidth={2} /> : index + 1}
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className={cn("text-sm font-medium", step.done ? "text-brandText-secondary" : "text-brandText-primary")}>
                    <span className="sr-only">{step.done ? "Done: " : blocked ? "Locked: " : isNext ? "Next step: " : "To do: "}</span>
                    {step.title}
                  </p>
                  <p className="text-xs text-brandText-muted leading-relaxed">
                    {blocked ? `Available after “${titleFor(step.blockedBy!)}”.` : step.detail}
                  </p>
                  {step.status && !step.done && (
                    <p className={cn("text-xs leading-relaxed", step.status.tone === "warning" ? "text-status-warning" : "text-accent")} role="status">
                      {step.status.text}
                    </p>
                  )}
                </div>
              </div>
              {!step.done && !blocked && (
                <div className="sm:shrink-0 pl-9 sm:pl-0">
                  <StepAction step={step} primary={isNext} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
