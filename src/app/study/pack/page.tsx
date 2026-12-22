"use client";

// ==============================================================================
// GapLens AI — Printable personal Study Pack
// Screen: preview with print / download controls. Print: clean single-column
// document (app chrome hidden via print: utilities in AppShell).
// ==============================================================================

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BadgeCheck, Download, Printer } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { Button, InlineNotice } from "@/components/ui/design-system";
import { useStudyHub } from "@/hooks/use-study-hub";
import { buildRetrievalDeck, toIsoDate } from "@/lib/study-hub/spaced-retrieval";
import { buildStudyPack, studyPackFilename, studyPackToMarkdown, type StudyPack } from "@/lib/study-hub/study-pack";
import { combinedFocusLog } from "@/lib/study-hub/store";

function formatDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}

function Section({ id, title, count, children }: { id: string; title: string; count?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="pt-6 first:pt-0 border-t border-brandBorder first:border-t-0 print:pt-4">
      <h2 id={id} className="flex items-baseline justify-between gap-3 text-base font-medium text-brandText-primary mb-3 print:text-[13pt]">
        <span>{title}</span>
        {count && <span className="text-xs font-normal text-brandText-muted tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-brandText-muted italic">{children}</p>
);

export default function StudyPackPage() {
  const { profile, workspace, topics, gapReport, revisionSchedule, completedTaskIds, isDemo, isLoggedIn } = useWorkspace();
  const [today] = useState(() => toIsoDate(new Date()));
  const [includeAnswers, setIncludeAnswers] = useState(false);
  const [notice, setNotice] = useState("");
  const { state, ready, storageError } = useStudyHub(profile?.id, workspace?.id, workspace?.daily_study_minutes, {
    cloud: isLoggedIn && !isDemo,
  });

  const deck = useMemo(() => buildRetrievalDeck(topics, gapReport), [topics, gapReport]);
  const pack: StudyPack = useMemo(
    () =>
      buildStudyPack({
        workspace,
        isSample: isDemo,
        today,
        deck,
        cardStates: state.cards,
        gapReport,
        schedule: revisionSchedule,
        completedTaskIds,
        focusLog: combinedFocusLog(state),
        focusGoalMinutes: state.dailyFocusGoalMinutes,
        includeAnswers,
      }),
    [workspace, isDemo, today, deck, state, gapReport, revisionSchedule, completedTaskIds, includeAnswers]
  );

  useEffect(() => {
    const previous = document.title;
    document.title = `Study pack \u2014 ${pack.courseTitle} \u2014 ${pack.generatedOn}`;
    return () => {
      document.title = previous;
    };
  }, [pack.courseTitle, pack.generatedOn]);

  const download = () => {
    const blob = new Blob([studyPackToMarkdown(pack)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = studyPackFilename(pack);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Downloaded ${a.download}`);
  };

  const isEmpty = pack.cards.length === 0 && pack.gaps.length === 0 && pack.tasks.length === 0 && pack.focus.totalMinutes === 0;
  const weekMax = Math.max(pack.focus.goalMinutes, ...pack.focus.days.map((d) => d.minutes), 1);

  return (
    <div className="max-w-3xl mx-auto space-y-6 print:max-w-none print:space-y-0">
      {/* Screen-only toolbar */}
      <div className="print:hidden space-y-4">
        <Link href="/study" className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          Back to Study hub
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-serif text-2xl sm:text-3xl text-brandText-primary">Study pack</h1>
            <p className="text-sm text-brandText-secondary max-w-xl">
              A printable snapshot of what to work on next, built from your due cards, recorded gaps, plan and focus log.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 h-9 px-3 rounded-control border border-brandBorder bg-surface text-sm text-brandText-primary cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent">
              <input
                type="checkbox"
                checked={includeAnswers}
                onChange={(e) => setIncludeAnswers(e.target.checked)}
                className="h-4 w-4 accent-[#4C6477]"
              />
              Include answers
            </label>
            <Button variant="secondary" onClick={download} disabled={!ready}>
              <Download className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              Download .md
            </Button>
            <Button variant="primary" onClick={() => window.print()} disabled={!ready}>
              <Printer className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              Print / Save PDF
            </Button>
          </div>
        </div>
        {storageError && <InlineNotice variant="warning">{storageError}</InlineNotice>}
        <p className="sr-only" role="status" aria-live="polite">{notice}</p>
      </div>

      {/* The document */}
      <article
        aria-label="Study pack preview"
        className="rounded-panel border border-brandBorder bg-surface p-5 sm:p-8 shadow-subtle space-y-6 print:border-0 print:shadow-none print:p-0 print:rounded-none print:text-[10.5pt] print:text-black"
      >
        <header className="space-y-1 pb-5 border-b border-brandBorder-strong">
          <p className="text-xs text-brandText-muted">GapLens AI · Study pack</p>
          <p className="font-serif text-xl sm:text-2xl text-brandText-primary leading-tight">{pack.courseTitle}</p>
          <p className="text-xs text-brandText-secondary tabular-nums">
            {formatDate(pack.generatedOn, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
            {pack.examDate &&
              (pack.daysToExam !== null && pack.daysToExam >= 0
                ? ` · Exam ${formatDate(pack.examDate)} (${pack.daysToExam === 0 ? "today" : `${pack.daysToExam} days left`})`
                : ` · Exam date ${pack.examDate} has passed`)}
            {pack.isSample && " · Sample course data"}
          </p>
        </header>

        {!ready ? (
          <p className="text-sm text-brandText-muted" role="status">Loading your saved progress…</p>
        ) : isEmpty ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm font-medium text-brandText-primary">Nothing to pack yet</p>
            <p className="text-sm text-brandText-secondary max-w-md mx-auto">
              Add course materials and take a diagnostic so GapLens can find your gaps, build retrieval cards and plan your revision.
            </p>
            <div className="flex justify-center gap-2 print:hidden">
              <Link href="/materials"><Button variant="secondary" size="sm">Add materials</Button></Link>
              <Link href="/diagnostic"><Button variant="secondary" size="sm">Take a diagnostic</Button></Link>
            </div>
          </div>
        ) : (
          <>
            <Section
              id="pack-cards"
              title="Retrieval cards due"
              count={pack.cardsTotalDue > pack.cards.length ? `first ${pack.cards.length} of ${pack.cardsTotalDue}` : `${pack.cards.length}`}
            >
              {pack.cards.length === 0 ? (
                <Empty>No cards are due today — reviews are up to date.</Empty>
              ) : (
                <ol className="space-y-3 list-decimal pl-5 marker:text-brandText-muted marker:text-xs">
                  {pack.cards.map((c, i) => (
                    <li key={i} className="break-inside-avoid pl-1">
                      <p className="text-sm font-medium text-brandText-primary leading-snug">{c.prompt}</p>
                      <p className="text-xs text-brandText-muted mt-0.5">
                        {c.topic}
                        {c.isNew && " · new"}
                        {c.citation && ` · ${c.citation}`}
                      </p>
                      {c.answer ? (
                        <p className="mt-1.5 text-sm text-brandText-secondary leading-relaxed border-l-2 border-brandBorder-strong pl-3">
                          <span className="text-xs font-medium text-brandText-muted">{c.answerLabel}: </span>
                          {c.answer}
                          {c.citationVerified && (
                            <BadgeCheck className="inline h-3.5 w-3.5 ml-1 text-status-success align-[-2px]" strokeWidth={1.6} aria-label="Quote verified against source" />
                          )}
                        </p>
                      ) : (
                        <div className="mt-2 h-10 border-b border-dashed border-brandBorder-strong" aria-hidden="true" />
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </Section>

            <Section id="pack-gaps" title="Unresolved gaps" count={`${pack.gaps.length}`}>
              {pack.gaps.length === 0 ? (
                <Empty>No weak topics or confident mistakes recorded yet.</Empty>
              ) : (
                <ul className="divide-y divide-brandBorder">
                  {pack.gaps.map((g) => (
                    <li key={`${g.kind}-${g.topicId}-${g.detail}`} className="py-2.5 first:pt-0 break-inside-avoid space-y-0.5">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                        <span className="font-medium text-brandText-primary">{g.topic}</span>
                        <span className="text-xs text-brandText-muted tabular-nums">
                          {g.mastery !== null && `${Math.round(g.mastery)}% mastery · `}
                          {g.kind === "blind_spot" ? "confident mistake" : g.evidence}
                        </span>
                      </p>
                      <p className="text-xs text-brandText-secondary leading-relaxed">{g.detail}</p>
                      {g.remedy && <p className="text-xs text-brandText-primary leading-relaxed">Next step: {g.remedy}</p>}
                      {g.citation && <p className="text-xs text-brandText-muted">Source: {g.citation}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section id="pack-tasks" title="Next plan tasks" count={`${pack.tasks.length}`}>
              {pack.tasks.length === 0 ? (
                <Empty>No open tasks in your study plan.</Empty>
              ) : (
                <ul className="space-y-2">
                  {pack.tasks.map((t) => (
                    <li key={t.id} className="flex items-start gap-2.5 break-inside-avoid">
                      <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-sm border border-brandBorder-strong" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-sm text-brandText-primary leading-snug">{t.title}</span>
                        <span className="block text-xs text-brandText-muted tabular-nums">
                          {t.date ? formatDate(t.date) : `Plan day ${t.day}`} · {t.minutes} min · {t.type}
                          {t.citation && ` · ${t.citation}`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section id="pack-focus" title="Focus, last 7 days" count={`${pack.focus.totalMinutes} min`}>
              <p className="text-xs text-brandText-secondary mb-3">
                Daily goal {pack.focus.goalMinutes} min, met on {pack.focus.daysMetGoal} of 7 days.
              </p>
              <table className="w-full text-xs tabular-nums">
                <caption className="sr-only">Focused minutes per day</caption>
                <thead>
                  <tr className="text-brandText-muted">
                    <th scope="col" className="text-left font-normal pb-1">Day</th>
                    <th scope="col" className="text-right font-normal pb-1 w-16">Minutes</th>
                    <th scope="col" className="pb-1 w-1/2"><span className="sr-only">Relative to goal</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pack.focus.days.map((d) => (
                    <tr key={d.date} className="border-t border-brandBorder/60">
                      <th scope="row" className="text-left font-normal py-1 text-brandText-secondary">{formatDate(d.date)}</th>
                      <td className="text-right py-1 text-brandText-primary">{d.minutes}</td>
                      <td className="py-1 pl-3" aria-hidden="true">
                        <div className="h-1.5 rounded-full bg-surface-muted print:border print:border-black/30">
                          <div className="h-full rounded-full bg-accent print:bg-black/60" style={{ width: `${(d.minutes / weekMax) * 100}%` }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          </>
        )}

        <footer className="pt-4 border-t border-brandBorder text-[11px] text-brandText-muted">
          Generated from your GapLens workspace. Mastery reflects recorded evidence, not a predicted grade.
        </footer>
      </article>
    </div>
  );
}
