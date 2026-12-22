"use client";

import React, { useMemo, useState } from "react";
import { Bookmark, BookmarkCheck, ExternalLink, EyeOff, Quote, RotateCcw } from "lucide-react";
import { LEARNING_THOUGHTS, pickDailyThought, type LearningThought } from "@/lib/study-hub/thoughts";
import { cn } from "@/lib/utils";

function ThoughtSource({ thought }: { thought: LearningThought }) {
  return (
    <p className="text-xs text-brandText-muted leading-relaxed">
      <span className="font-medium text-brandText-secondary">{thought.author}</span>
      {", "}
      <cite className="not-italic">{thought.work}</cite>
      {" \u00b7 "}
      {thought.detail}
      {" \u00b7 "}
      <a
        href={thought.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-0.5 text-accent hover:underline"
      >
        {thought.sourceLabel}
        <ExternalLink className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    </p>
  );
}

export function DailyThought({
  today,
  savedIds,
  dismissedIds,
  onToggleSave,
  onDismiss,
  onRestore,
}: {
  today: Date;
  savedIds: string[];
  dismissedIds: string[];
  onToggleSave: (id: string) => void;
  onDismiss: (id: string) => void;
  onRestore: () => void;
}) {
  const thought = useMemo(() => pickDailyThought(today, dismissedIds), [today, dismissedIds]);
  const saved = LEARNING_THOUGHTS.filter((t) => savedIds.includes(t.id));
  const [showSaved, setShowSaved] = useState(false);

  if (!thought) {
    return (
      <section aria-label="Daily learning thought" className="rounded-panel border border-brandBorder bg-surface-subtle/60 p-4 flex items-center justify-between gap-3">
        <p className="text-xs text-brandText-muted">Daily thoughts are hidden.</p>
        <button
          type="button"
          onClick={onRestore}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
        >
          <RotateCcw className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
          Show them again
        </button>
      </section>
    );
  }

  const isSaved = savedIds.includes(thought.id);

  return (
    <section
      aria-labelledby="daily-thought-heading"
      className="relative overflow-hidden rounded-panel border border-[#E5D0C6] bg-warm-soft/40 p-5 sm:p-6"
    >
      <h2 id="daily-thought-heading" className="sr-only">
        Daily learning thought
      </h2>
      <div className="flex items-start gap-3">
        <Quote className="h-5 w-5 shrink-0 text-warm mt-1" strokeWidth={1.5} aria-hidden="true" />
        <figure className="min-w-0 flex-1 space-y-2.5">
          <blockquote cite={thought.sourceUrl}>
            <p className="font-serif text-[17px] sm:text-lg leading-snug text-brandText-primary">
              {"\u201c"}
              {thought.text}
              {"\u201d"}
            </p>
          </blockquote>
          <figcaption>
            <ThoughtSource thought={thought} />
            <p className="mt-1 text-[11px] text-brandText-muted">
              {thought.kind === "verbatim"
                ? "Verbatim from the public-domain text linked."
                : "Paraphrase \u2014 not a direct quotation."}
            </p>
          </figcaption>
        </figure>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 pl-8">
        <button
          type="button"
          onClick={() => onToggleSave(thought.id)}
          aria-pressed={isSaved}
          className={cn(
            "inline-flex items-center gap-1.5 h-8 px-3 rounded-control border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
            isSaved
              ? "bg-surface border-brandBorder-strong text-warm"
              : "bg-surface/70 border-brandBorder text-brandText-secondary hover:text-brandText-primary"
          )}
        >
          {isSaved ? (
            <BookmarkCheck className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <Bookmark className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          )}
          {isSaved ? "Saved" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => onDismiss(thought.id)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control text-xs font-medium text-brandText-secondary hover:bg-surface/70 hover:text-brandText-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          Don&apos;t show this one
        </button>
        {saved.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSaved((v) => !v)}
            aria-expanded={showSaved}
            aria-controls="saved-thoughts"
            className="ml-auto text-xs font-medium text-accent hover:underline"
          >
            Saved thoughts ({saved.length})
          </button>
        )}
      </div>
      {showSaved && saved.length > 0 && (
        <ul id="saved-thoughts" className="mt-4 ml-8 space-y-3 border-t border-[#E5D0C6] pt-4">
          {saved.map((t) => (
            <li key={t.id} className="space-y-1">
              <p className="text-sm text-brandText-primary leading-snug">{"\u201c"}{t.text}{"\u201d"}</p>
              <ThoughtSource thought={t} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
