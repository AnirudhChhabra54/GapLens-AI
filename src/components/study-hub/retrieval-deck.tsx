"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BadgeCheck, CheckCircle2, Layers, Stethoscope } from "lucide-react";
import { Button, EmptyState, StatusBadge } from "@/components/ui/design-system";
import {
  BOX_INTERVALS,
  buildDueQueue,
  daysBetween,
  scheduleReview,
  type RetrievalCard,
  type ReviewGrade,
} from "@/lib/study-hub/spaced-retrieval";
import type { StudyHubState } from "@/lib/study-hub/store";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { cn } from "@/lib/utils";

const GRADES: Array<{ grade: ReviewGrade; label: string; key: string; hint: string }> = [
  { grade: "again", label: "Missed it", key: "1", hint: "Again today" },
  { grade: "hard", label: "Hard", key: "2", hint: "" },
  { grade: "good", label: "Got it", key: "3", hint: "" },
  { grade: "easy", label: "Easy", key: "4", hint: "" },
];

function formatDue(dueOn: string, today: string): string {
  const diff = daysBetween(today, dueOn);
  if (diff <= 0) return "today";
  if (diff === 1) return "tomorrow";
  const [y, m, d] = dueOn.split("-").map(Number);
  return `${new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" })} (${diff}d)`;
}

const CLASS_BADGE: Record<RetrievalCard["classification"], { label: string; variant: "danger" | "warning" | "success" | "neutral" }> = {
  weak: { label: "Needs work", variant: "danger" },
  medium: { label: "Developing", variant: "warning" },
  strong: { label: "Strong", variant: "success" },
  unassessed: { label: "Not assessed", variant: "neutral" },
};

export function RetrievalDeck({
  deck,
  state,
  update,
  today,
  examDate,
  disabled,
}: {
  deck: RetrievalCard[];
  state: StudyHubState;
  update: (fn: (prev: StudyHubState) => StudyHubState) => void;
  today: string;
  examDate: string | null;
  disabled?: boolean;
}) {
  const queue = useMemo(() => buildDueQueue(deck, state.cards, today), [deck, state.cards, today]);
  const card = queue[0] ?? null;
  const [revealed, setRevealed] = useState(false);
  const [lastResult, setLastResult] = useState<string>("");
  const reduced = useReducedMotion();
  const regionRef = useRef<HTMLDivElement>(null);

  const pendingFocus = useRef<"grades" | "reveal" | null>(null);

  useEffect(() => setRevealed(false), [card?.id]);

  // Keep keyboard users inside the deck when controls swap out under focus.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const root = regionRef.current;
    if (!root) return;
    const el =
      target === "grades"
        ? root.querySelector<HTMLElement>("[data-grade]")
        : root.querySelector<HTMLElement>("[data-reveal]") ?? root.querySelector<HTMLElement>("[data-deck-done]");
    (el ?? root).focus({ preventScroll: true });
  });

  const reveal = () => {
    pendingFocus.current = "grades";
    setRevealed(true);
  };

  const grade = (g: ReviewGrade) => {
    if (!card || disabled) return;
    const next = scheduleReview(state.cards[card.id], g, today, examDate);
    update((prev) => ({ ...prev, cards: { ...prev.cards, [card.id]: scheduleReview(prev.cards[card.id], g, today, examDate) } }));
    setLastResult(`Scheduled “${card.topicTitle}” card for ${formatDue(next.dueOn, today)}.`);
    pendingFocus.current = "reveal";
    setRevealed(false);
  };

  // Keyboard: Space/Enter reveals, 1–4 grade. Only while focus is inside the deck.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!card || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, a")) return;
    if (!revealed && (e.key === " " || e.key === "Enter") && target.tagName !== "BUTTON") {
      e.preventDefault();
      reveal();
      return;
    }
    if (revealed) {
      const match = GRADES.find((x) => x.key === e.key);
      if (match) {
        e.preventDefault();
        grade(match.grade);
      }
    }
  };

  if (deck.length === 0) {
    return (
      <EmptyState
        icon={Layers}
        title="No retrieval cards yet"
        description="Cards are built from your syllabus learning objectives and high-confidence mistakes. Upload course materials or take a diagnostic to create them."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/materials"><Button variant="secondary" size="sm">Add materials</Button></Link>
            <Link href="/diagnostic"><Button variant="secondary" size="sm">Take a diagnostic</Button></Link>
          </div>
        }
      />
    );
  }

  if (!card) {
    return (
      <div ref={regionRef} data-deck-done tabIndex={-1} className="rounded-card border border-[#C3DCCF] bg-status-successSoft/60 p-6 text-center space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" role="status">
        <CheckCircle2 className="h-6 w-6 mx-auto text-status-success" strokeWidth={1.6} aria-hidden="true" />
        <p className="text-sm font-medium text-brandText-primary">All caught up for today</p>
        <p className="text-xs text-brandText-secondary">{lastResult || "Come back when the next cards are due."}</p>
      </div>
    );
  }

  const badge = CLASS_BADGE[card.classification];
  const prev = state.cards[card.id];

  return (
    <div ref={regionRef} role="region" tabIndex={-1} aria-label="Retrieval practice card" onKeyDown={onKeyDown} className="space-y-4 focus:outline-none">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-medium text-brandText-secondary truncate max-w-[16rem]">{card.topicTitle}</span>
          <StatusBadge variant={badge.variant} label={badge.label} />
          {card.source === "blind_spot" && <StatusBadge variant="warm" label="From a confident mistake" />}
        </div>
        <span className="text-brandText-muted tabular-nums">{queue.length} due</span>
      </div>

      <div
        key={card.id}
        className={cn(
          "rounded-card border border-brandBorder bg-surface-subtle/50 p-5 sm:p-6 min-h-[168px] flex flex-col gap-4",
          !reduced && "animate-card-in"
        )}
      >
        <p className="text-base sm:text-lg leading-snug text-brandText-primary font-medium">{card.prompt}</p>

        {revealed ? (
          <div className="border-t border-brandBorder pt-4 space-y-2" id={`answer-${card.id}`}>
            <p className="text-xs font-medium text-brandText-muted">{card.answerLabel}</p>
            <p className="text-sm text-brandText-primary leading-relaxed">{card.answer}</p>
            {card.citation && (
              <p className="text-xs text-brandText-muted inline-flex items-center gap-1.5">
                {card.citationVerified && <BadgeCheck className="h-3.5 w-3.5 text-status-success" strokeWidth={1.6} aria-hidden="true" />}
                <span>
                  {card.citation}
                  {card.citationVerified ? " \u00b7 quote verified against source" : ""}
                </span>
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-brandText-muted mt-auto">
            Answer in your head or on paper first, then reveal.
          </p>
        )}
      </div>

      {revealed ? (
        <div role="group" aria-label="How well did you recall it?" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {GRADES.map((g) => {
            const preview = scheduleReview(prev, g.grade, today, examDate);
            return (
              <button
                key={g.grade}
                type="button"
                data-grade={g.grade}
                onClick={() => grade(g.grade)}
                disabled={disabled}
                aria-keyshortcuts={g.key}
                className={cn(
                  "rounded-control border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50",
                  g.grade === "again"
                    ? "border-[#E4C9C7] bg-status-dangerSoft/60 hover:bg-status-dangerSoft"
                    : g.grade === "good"
                      ? "border-[#C8D6DE] bg-accent-soft hover:border-accent"
                      : "border-brandBorder bg-surface hover:border-brandBorder-strong"
                )}
              >
                <span className="flex items-center justify-between text-sm font-medium text-brandText-primary">
                  {g.label}
                  <kbd className="text-[10px] font-mono text-brandText-muted border border-brandBorder rounded px-1">{g.key}</kbd>
                </span>
                <span className="block text-[11px] text-brandText-muted tabular-nums">
                  {g.hint || `Next: ${formatDue(preview.dueOn, today)}`}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button data-reveal="true" variant="primary" onClick={reveal} disabled={disabled} aria-controls={`answer-${card.id}`}>
            Show answer
          </Button>
          <p className="text-[11px] text-brandText-muted">
            Keys: <kbd className="font-mono">Space</kbd> reveal, <kbd className="font-mono">1</kbd>–<kbd className="font-mono">4</kbd> grade
          </p>
        </div>
      )}

      {prev && (
        <p className="text-[11px] text-brandText-muted tabular-nums">
          Reviewed {prev.reviews}× · interval {BOX_INTERVALS[prev.box]}d{prev.lapses ? ` · missed ${prev.lapses}×` : ""}
        </p>
      )}
      <p className="sr-only" role="status" aria-live="polite">{lastResult}</p>
      {card.source === "blind_spot" && (
        <Link href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(card.topicId)}`} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
          <Stethoscope className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          Retest this topic with fresh questions
        </Link>
      )}
    </div>
  );
}
