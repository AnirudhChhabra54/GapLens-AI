// ==============================================================================
// GapLens AI — First-run onboarding checklist + learning timeline (pure)
// Every step's completion and every timeline number is derived from data the
// workspace actually holds (documents, topics, recorded answers, plan tasks,
// Study Hub activity). Nothing is estimated or invented: when there is no
// evidence the UI shows an honest empty state instead.
// ==============================================================================

import type { DocumentRow, TopicRow } from "@/types/database";
import type { RecordedAnswerEntry } from "@/types/assessment";

export type JourneyStepId = "exam" | "syllabus" | "materials" | "topics" | "diagnostic" | "plan" | "practice";

export interface JourneyStep {
  id: JourneyStepId;
  title: string;
  /** What to do / why it matters (or what was found when done). */
  detail: string;
  done: boolean;
  /** Present when the step can't start yet; names the step to do first. */
  blockedBy?: JourneyStepId;
  /** Document in progress or failed, shown instead of a generic hint. */
  status?: { tone: "info" | "warning"; text: string };
  href: string;
  cta: string;
  /** "settings" opens the course settings dialog instead of navigating. */
  action?: "settings";
}

export interface JourneyInput {
  examDate: string | null | undefined;
  documents: Pick<DocumentRow, "doc_type" | "status" | "filename">[];
  topics: Pick<TopicRow, "id">[];
  answerCount: number;
  assessedTopicCount: number;
  planTaskCount: number;
  completedTaskCount: number;
  focusMinutes: number;
  cardsReviewed: number;
}

export interface Journey {
  steps: JourneyStep[];
  completed: number;
  total: number;
  /** First step that is not done and not blocked; null when everything is done. */
  next: JourneyStep | null;
}

const IN_PROGRESS = new Set(["uploaded", "extracting", "chunking", "embedding"]);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function docStatus(docs: JourneyInput["documents"]): JourneyStep["status"] {
  const failed = docs.find((d) => d.status === "failed" || d.status === "needs_ocr");
  if (failed) {
    return {
      tone: "warning",
      text:
        failed.status === "needs_ocr"
          ? `“${failed.filename}” looks scanned; upload a text-based PDF or notes.`
          : `“${failed.filename}” failed to process. Re-index or upload it again.`,
    };
  }
  const busy = docs.find((d) => IN_PROGRESS.has(d.status));
  return busy ? { tone: "info", text: `“${busy.filename}” is still processing.` } : undefined;
}

export function buildJourney(input: JourneyInput): Journey {
  const syllabi = input.documents.filter((d) => d.doc_type === "syllabus");
  const notes = input.documents.filter((d) => d.doc_type !== "syllabus");
  const indexed = (docs: JourneyInput["documents"]) => docs.filter((d) => d.status === "indexed").length;
  const anyIndexed = indexed(input.documents) > 0;
  const topicCount = input.topics.length;

  const steps: JourneyStep[] = [
    {
      id: "exam",
      title: "Set your exam date",
      detail: input.examDate
        ? `Exam on ${input.examDate}. Plans and card reviews are paced to it.`
        : "Plans and spaced reviews are paced to the days you have left.",
      done: !!input.examDate,
      href: "/dashboard",
      cta: "Open course settings",
      action: "settings",
    },
    {
      id: "syllabus",
      title: "Upload your syllabus",
      detail: syllabi.length
        ? `${plural(indexed(syllabi), "syllabus")} indexed.`
        : "GapLens builds your topic map from the official syllabus or course outline.",
      done: indexed(syllabi) > 0,
      status: indexed(syllabi) > 0 ? undefined : docStatus(syllabi),
      href: "/materials",
      cta: "Upload syllabus",
    },
    {
      id: "materials",
      title: "Add notes or past papers",
      detail: notes.length
        ? `${plural(indexed(notes), "document")} indexed for citations.`
        : "Your own notes and past papers become the sources behind every question and answer.",
      done: indexed(notes) > 0,
      status: indexed(notes) > 0 ? undefined : docStatus(notes),
      href: "/materials",
      cta: "Add materials",
    },
    {
      id: "topics",
      title: "Extract your topics",
      detail: topicCount ? `${plural(topicCount, "topic")} mapped.` : "Turn the syllabus into a topic and prerequisite map.",
      done: topicCount > 0,
      blockedBy: topicCount > 0 || anyIndexed ? undefined : "syllabus",
      href: "/materials",
      cta: "Extract topics",
    },
    {
      id: "diagnostic",
      title: "Take your first diagnostic",
      detail: input.answerCount
        ? `${plural(input.answerCount, "answer")} recorded across ${plural(input.assessedTopicCount, "topic")}.`
        : "A short, confidence-rated quiz finds gaps and confident mistakes.",
      done: input.answerCount > 0,
      blockedBy: input.answerCount > 0 || topicCount > 0 ? undefined : "topics",
      href: "/diagnostic",
      cta: "Start diagnostic",
    },
    {
      id: "plan",
      title: "Generate your study plan",
      detail: input.planTaskCount
        ? `${plural(input.planTaskCount, "task")} scheduled, ${input.completedTaskCount} done.`
        : "A day-by-day plan that fits your daily time budget, weakest topics first.",
      done: input.planTaskCount > 0,
      blockedBy: input.planTaskCount > 0 || topicCount > 0 ? undefined : "topics",
      href: "/planner",
      cta: "Build plan",
    },
    {
      id: "practice",
      title: "Finish a study session",
      detail:
        input.focusMinutes > 0 || input.cardsReviewed > 0 || input.completedTaskCount > 0
          ? [
              input.focusMinutes > 0 && `${plural(input.focusMinutes, "focused minute")}`,
              input.cardsReviewed > 0 && `${plural(input.cardsReviewed, "card review")}`,
              input.completedTaskCount > 0 && `${plural(input.completedTaskCount, "plan task")} completed`,
            ]
              .filter(Boolean)
              .join(" · ")
          : "Run a focus session, review due cards, or complete a plan task.",
      done: input.focusMinutes > 0 || input.cardsReviewed > 0 || input.completedTaskCount > 0,
      blockedBy: topicCount > 0 ? undefined : "topics",
      href: "/study",
      cta: "Open Study hub",
    },
  ];

  const completed = steps.filter((s) => s.done).length;
  return {
    steps,
    completed,
    total: steps.length,
    next: steps.find((s) => !s.done && !s.blockedBy) ?? null,
  };
}

// ------------------------------------------------------------------------------
// Learning timeline: one row per local calendar day with recorded answers.
// ------------------------------------------------------------------------------

export interface TimelineDay {
  day: string; // YYYY-MM-DD (local)
  answers: number;
  correct: number;
  /** 0–100, share of answers marked correct that day. */
  accuracy: number;
  /** High-confidence wrong answers (blind spots) that day. */
  confidentMistakes: number;
  topics: number;
  /** Topics answered for the first time on this day. */
  newTopics: number;
}

export interface LearningTimeline {
  days: TimelineDay[];
  totalAnswers: number;
  activeDays: number;
  topicsPractised: number;
  /**
   * Accuracy change from the first to the latest active day, only when both
   * days have at least MIN_ANSWERS_FOR_TREND answers; otherwise null.
   */
  trend: { from: TimelineDay; to: TimelineDay; delta: number } | null;
}

export const MIN_ANSWERS_FOR_TREND = 3;

function localDay(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Merges answer sources (deduplicated by id), groups by local day, oldest first. */
export function buildLearningTimeline(...sources: (RecordedAnswerEntry[] | undefined | null)[]): LearningTimeline {
  const byId = new Map<string, RecordedAnswerEntry>();
  for (const list of sources) for (const a of list ?? []) if (a && a.id && !byId.has(a.id)) byId.set(a.id, a);

  const groups = new Map<string, RecordedAnswerEntry[]>();
  for (const a of byId.values()) {
    const day = localDay(a.answeredAt);
    if (!day) continue; // never place an answer on an invented date
    groups.set(day, [...(groups.get(day) ?? []), a]);
  }

  const seen = new Set<string>();
  const days: TimelineDay[] = [...groups.keys()].sort().map((day) => {
    const list = groups.get(day)!;
    const correct = list.filter((a) => a.isCorrect).length;
    const topicIds = new Set(list.map((a) => a.topicId));
    let newTopics = 0;
    for (const t of topicIds) if (!seen.has(t)) newTopics++;
    topicIds.forEach((t) => seen.add(t));
    return {
      day,
      answers: list.length,
      correct,
      accuracy: Math.round((correct / list.length) * 100),
      confidentMistakes: list.filter((a) => a.isBlindSpot).length,
      topics: topicIds.size,
      newTopics,
    };
  });

  const eligible = days.filter((d) => d.answers >= MIN_ANSWERS_FOR_TREND);
  const trend =
    eligible.length >= 2
      ? { from: eligible[0], to: eligible[eligible.length - 1], delta: eligible[eligible.length - 1].accuracy - eligible[0].accuracy }
      : null;

  return {
    days,
    totalAnswers: days.reduce((s, d) => s + d.answers, 0),
    activeDays: days.length,
    topicsPractised: seen.size,
    trend,
  };
}
