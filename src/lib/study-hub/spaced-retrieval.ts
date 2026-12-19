// ==============================================================================
// GapLens AI — Evidence-grounded spaced retrieval
// Cards are derived only from real workspace state: high-confidence mistakes
// with verified source excerpts, and syllabus learning objectives. Scheduling
// is a Leitner-style ladder with explicit calendar due dates.
// ==============================================================================

import type { GapReportData } from "@/types/assessment";
import type { TopicRow, MasteryClassification } from "@/types/database";

export type CardSource = "blind_spot" | "objective";
export type ReviewGrade = "again" | "hard" | "good" | "easy";

export interface RetrievalCard {
  id: string;
  source: CardSource;
  topicId: string;
  topicTitle: string;
  prompt: string;
  answer: string;
  answerLabel: string;
  citation: string | null;
  citationVerified: boolean;
  classification: MasteryClassification;
  mastery: number;
}

export interface CardReviewState {
  box: number;
  dueOn: string; // YYYY-MM-DD, local calendar
  lastReviewedOn: string | null;
  reviews: number;
  lapses: number;
}

/** Interval (days) for each Leitner box. Box 0 = relearning today. */
export const BOX_INTERVALS = [0, 1, 3, 7, 14, 30] as const;
export const MAX_BOX = BOX_INTERVALS.length - 1;

const HIDDEN_ANSWER = /hidden until/i;

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return toIsoDate(new Date(y, (m || 1) - 1, (d || 1) + days));
}

export function daysBetween(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

function slug(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/** Build the retrieval deck for a workspace from topics and the gap report. */
export function buildRetrievalDeck(topics: TopicRow[], gapReport: GapReportData | null | undefined): RetrievalCard[] {
  const masteryByTopic = new Map<string, { mastery: number; classification: MasteryClassification }>();
  for (const t of gapReport?.topics ?? []) {
    masteryByTopic.set(t.topicId, { mastery: t.masteryScore, classification: t.classification });
  }
  for (const t of topics) {
    if (!masteryByTopic.has(t.id)) {
      masteryByTopic.set(t.id, { mastery: t.current_mastery ?? 0, classification: t.classification ?? "unassessed" });
    }
  }

  const cards: RetrievalCard[] = [];
  const seen = new Set<string>();

  for (const item of gapReport?.blindSpots?.items ?? []) {
    const evidence = item.evidenceQuote?.trim();
    const answer = evidence || (!HIDDEN_ANSWER.test(item.correctAnswer) ? item.correctAnswer.trim() : "");
    if (!item.questionText?.trim() || !answer) continue;
    const id = `bs-${item.questionId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const m = masteryByTopic.get(item.topicId);
    const c = item.citation;
    const pages = c ? (c.pageStart === c.pageEnd ? `p. ${c.pageStart}` : `pp. ${c.pageStart}\u2013${c.pageEnd}`) : "";
    cards.push({
      id,
      source: "blind_spot",
      topicId: item.topicId,
      topicTitle: item.topicTitle,
      prompt: item.questionText.trim(),
      answer,
      answerLabel: evidence ? "Source excerpt" : "Correct answer",
      citation: c ? `${c.documentName}${pages ? ` \u00b7 ${pages}` : ""}` : null,
      citationVerified: Boolean(c?.isQuoteVerified && evidence),
      classification: m?.classification ?? "unassessed",
      mastery: m?.mastery ?? 0,
    });
  }

  for (const topic of topics) {
    const m = masteryByTopic.get(topic.id);
    for (const objective of topic.learning_objectives ?? []) {
      const text = objective?.trim();
      if (!text) continue;
      const id = `obj-${topic.id}-${slug(text)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      cards.push({
        id,
        source: "objective",
        topicId: topic.id,
        topicTitle: topic.title,
        prompt: `From memory: ${text.replace(/\.$/, "")}.`,
        answer: `Write or say your answer, then compare it with the ${topic.title} section of your course materials.`,
        answerLabel: "Self-check",
        citation: topic.unit_module ? `Syllabus objective \u00b7 ${topic.unit_module}` : "Syllabus objective",
        citationVerified: false,
        classification: m?.classification ?? "unassessed",
        mastery: m?.mastery ?? 0,
      });
    }
  }

  return cards;
}

/** Apply a self-graded review and return the next state. */
export function scheduleReview(
  previous: CardReviewState | undefined,
  grade: ReviewGrade,
  todayIso: string,
  examDate?: string | null
): CardReviewState {
  const box = previous?.box ?? 0;
  let nextBox: number;
  switch (grade) {
    case "again":
      nextBox = 0;
      break;
    case "hard":
      nextBox = Math.max(1, box);
      break;
    case "good":
      nextBox = Math.min(MAX_BOX, box + 1);
      break;
    case "easy":
      nextBox = Math.min(MAX_BOX, box + 2);
      break;
  }
  let dueOn = addDays(todayIso, BOX_INTERVALS[nextBox]);

  // Before an upcoming exam, never schedule a successful review past the eve of it.
  if (examDate && grade !== "again" && daysBetween(todayIso, examDate) >= 2) {
    const eve = addDays(examDate, -1);
    if (daysBetween(eve, dueOn) > 0) dueOn = eve;
  }

  return {
    box: nextBox,
    dueOn,
    lastReviewedOn: todayIso,
    reviews: (previous?.reviews ?? 0) + 1,
    lapses: (previous?.lapses ?? 0) + (grade === "again" && previous ? 1 : 0),
  };
}

export function isCardDue(state: CardReviewState | undefined, todayIso: string): boolean {
  if (!state) return true; // new cards are due immediately
  return daysBetween(state.dueOn, todayIso) >= 0;
}

const CLASS_ORDER: Record<MasteryClassification, number> = { weak: 0, medium: 1, unassessed: 2, strong: 3 };

/**
 * Due queue: scheduled reviews first, then new cards, then cards missed
 * earlier today (relearning). Within a group, high-confidence mistakes and
 * the weakest topics lead.
 */
export function buildDueQueue(
  deck: RetrievalCard[],
  states: Record<string, CardReviewState>,
  todayIso: string
): RetrievalCard[] {
  const group = (id: string) => {
    const s = states[id];
    if (!s) return 1;
    return s.lastReviewedOn === todayIso ? 2 : 0;
  };
  return deck
    .filter((card) => isCardDue(states[card.id], todayIso))
    .sort((a, b) => {
      const g = group(a.id) - group(b.id);
      if (g !== 0) return g;
      if (a.source !== b.source) return a.source === "blind_spot" ? -1 : 1;
      const cls = CLASS_ORDER[a.classification] - CLASS_ORDER[b.classification];
      if (cls !== 0) return cls;
      return a.mastery - b.mastery;
    });
}

export interface DeckProgress {
  total: number;
  dueToday: number;
  newCards: number;
  learning: number;
  mature: number;
  reviewedToday: number;
  nextDueOn: string | null;
}

export function summarizeDeck(
  deck: RetrievalCard[],
  states: Record<string, CardReviewState>,
  todayIso: string
): DeckProgress {
  let dueToday = 0;
  let newCards = 0;
  let learning = 0;
  let mature = 0;
  let reviewedToday = 0;
  let nextDueOn: string | null = null;
  for (const card of deck) {
    const s = states[card.id];
    if (!s) {
      newCards += 1;
      dueToday += 1;
      continue;
    }
    if (s.lastReviewedOn === todayIso) reviewedToday += 1;
    if (s.box >= 3) mature += 1;
    else learning += 1;
    if (isCardDue(s, todayIso)) dueToday += 1;
    else if (!nextDueOn || daysBetween(s.dueOn, nextDueOn) > 0) nextDueOn = s.dueOn;
  }
  return { total: deck.length, dueToday, newCards, learning, mature, reviewedToday, nextDueOn };
}
