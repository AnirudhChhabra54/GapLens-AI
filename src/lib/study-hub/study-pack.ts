// ==============================================================================
// GapLens AI — Personal Study Pack
// A printable / downloadable snapshot assembled only from real workspace state:
// due retrieval cards, unresolved gaps with citations, upcoming plan tasks and
// the last 7 days of focus. Sections are empty (never padded) when data is absent.
// ==============================================================================

import type { GapReportData } from "@/types/assessment";
import type { RevisionPlanOverview } from "@/types/planner";
import type { WorkspaceRow } from "@/types/database";
import { addDays, buildDueQueue, daysBetween, type CardReviewState, type RetrievalCard } from "./spaced-retrieval";

export const PACK_CARD_LIMIT = 30;
export const PACK_TASK_LIMIT = 10;
export const PACK_GAP_LIMIT = 12;

export interface StudyPackCard {
  topic: string;
  prompt: string;
  answer: string | null;
  answerLabel: string;
  citation: string | null;
  citationVerified: boolean;
  isNew: boolean;
}

export interface StudyPackGap {
  topicId: string;
  topic: string;
  kind: "blind_spot" | "low_mastery";
  mastery: number | null;
  detail: string;
  remedy: string | null;
  citation: string | null;
  evidence: string;
}

export interface StudyPackTask {
  id: string;
  day: number;
  date: string | null;
  title: string;
  topic: string;
  minutes: number;
  type: string;
  citation: string | null;
}

export interface StudyPack {
  courseTitle: string;
  generatedOn: string;
  isSample: boolean;
  examDate: string | null;
  daysToExam: number | null;
  includeAnswers: boolean;
  cards: StudyPackCard[];
  cardsTotalDue: number;
  gaps: StudyPackGap[];
  tasks: StudyPackTask[];
  focus: { days: Array<{ date: string; minutes: number }>; totalMinutes: number; goalMinutes: number; daysMetGoal: number };
}

export interface BuildStudyPackInput {
  workspace: Pick<WorkspaceRow, "title" | "exam_date"> | null | undefined;
  isSample: boolean;
  today: string;
  deck: RetrievalCard[];
  cardStates: Record<string, CardReviewState>;
  gapReport: GapReportData | null | undefined;
  schedule: RevisionPlanOverview | null | undefined;
  completedTaskIds: string[];
  focusLog: Record<string, number>;
  focusGoalMinutes: number;
  includeAnswers: boolean;
}

const EVIDENCE_LABEL: Record<string, string> = {
  early_signal: "early signal",
  developing_evidence: "developing evidence",
  strong_evidence: "strong evidence",
};

export function buildStudyPack(input: BuildStudyPackInput): StudyPack {
  const { today, gapReport } = input;
  const examDate = input.workspace?.exam_date ?? null;
  const daysToExam = examDate ? daysBetween(today, examDate) : null;

  const queue = buildDueQueue(input.deck, input.cardStates, today);
  const cards: StudyPackCard[] = queue.slice(0, PACK_CARD_LIMIT).map((c) => ({
    topic: c.topicTitle,
    prompt: c.prompt,
    answer: input.includeAnswers ? c.answer : null,
    answerLabel: c.answerLabel,
    citation: c.citation,
    citationVerified: c.citationVerified,
    isNew: !input.cardStates[c.id],
  }));

  const gaps: StudyPackGap[] = [];
  const blindTopicIds = new Set<string>();
  for (const item of gapReport?.blindSpots?.items ?? []) {
    const c = item.citation;
    blindTopicIds.add(item.topicId);
    gaps.push({
      topicId: item.topicId,
      topic: item.topicTitle,
      kind: "blind_spot",
      mastery: gapReport?.topics.find((t) => t.topicId === item.topicId)?.masteryScore ?? null,
      detail: item.questionText,
      remedy: item.remedyAction || null,
      citation: c
        ? `${c.documentName} \u00b7 ${c.pageStart === c.pageEnd ? `p. ${c.pageStart}` : `pp. ${c.pageStart}\u2013${c.pageEnd}`}${c.sectionHeading ? ` \u00b7 ${c.sectionHeading}` : ""}`
        : null,
      evidence: "Answered with high confidence but incorrectly",
    });
  }
  const lowTopics = [...(gapReport?.topics ?? [])]
    .filter((t) => (t.classification === "weak" || t.classification === "medium") && !blindTopicIds.has(t.topicId))
    .sort((a, b) => a.masteryScore - b.masteryScore);
  for (const t of lowTopics) {
    gaps.push({
      topicId: t.topicId,
      topic: t.topicTitle,
      kind: "low_mastery",
      mastery: t.masteryScore,
      detail: `${t.classification === "weak" ? "Needs work" : "Developing"} \u00b7 ${t.correctAttempts}/${t.totalAttempts} correct`,
      remedy: null,
      citation: t.unitModule ? `Syllabus \u00b7 ${t.unitModule}` : null,
      evidence: EVIDENCE_LABEL[t.evidenceLevel] ?? "evidence level unknown",
    });
  }

  const done = new Set(input.completedTaskIds);
  const tasks: StudyPackTask[] = [];
  for (const day of input.schedule?.days ?? []) {
    for (const task of day.tasks) {
      if (task.status === "completed" || task.status === "skipped" || done.has(task.id)) continue;
      tasks.push({
        id: task.id,
        day: day.dayNumber,
        date: day.date && daysBetween(today, day.date) >= 0 ? day.date : null,
        title: task.title,
        topic: task.topicTitle,
        minutes: task.allocatedMinutes,
        type: task.taskType.replace(/_/g, " "),
        citation: task.citationReference ?? null,
      });
    }
  }

  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, minutes: Math.floor((input.focusLog[date] ?? 0) / 60) };
  });

  return {
    courseTitle: input.workspace?.title?.trim() || "Untitled course",
    generatedOn: today,
    isSample: input.isSample,
    examDate,
    daysToExam,
    includeAnswers: input.includeAnswers,
    cards,
    cardsTotalDue: queue.length,
    gaps: gaps.slice(0, PACK_GAP_LIMIT),
    tasks: tasks.slice(0, PACK_TASK_LIMIT),
    focus: {
      days,
      totalMinutes: days.reduce((s, d) => s + d.minutes, 0),
      goalMinutes: input.focusGoalMinutes,
      daysMetGoal: days.filter((d) => d.minutes >= input.focusGoalMinutes).length,
    },
  };
}

const md = (s: string) => s.replace(/([\\`*_[\]#|<>])/g, "\\$1").replace(/\r?\n+/g, " ");

/** Plain Markdown export of the pack (UTF-8), suitable for download or notes apps. */
export function studyPackToMarkdown(pack: StudyPack): string {
  const out: string[] = [];
  out.push(`# Study pack \u2014 ${md(pack.courseTitle)}`, "");
  out.push(`Generated ${pack.generatedOn}${pack.isSample ? " \u00b7 Sample course data" : ""}`);
  if (pack.examDate) {
    out.push(
      pack.daysToExam !== null && pack.daysToExam >= 0
        ? `Exam ${pack.examDate} (${pack.daysToExam === 0 ? "today" : `${pack.daysToExam} days left`})`
        : `Exam date ${pack.examDate} has passed`
    );
  }
  out.push("");

  out.push(`## Retrieval cards due (${pack.cards.length}${pack.cardsTotalDue > pack.cards.length ? ` of ${pack.cardsTotalDue}` : ""})`, "");
  if (pack.cards.length === 0) out.push("_No cards are due today._", "");
  pack.cards.forEach((c, i) => {
    out.push(`${i + 1}. **${md(c.prompt)}**  `, `   _${md(c.topic)}${c.isNew ? " \u00b7 new" : ""}${c.citation ? ` \u00b7 ${md(c.citation)}` : ""}_`);
    if (c.answer) out.push(`   - ${c.answerLabel}: ${md(c.answer)}`);
    else out.push("   - Answer: ______________________________");
  });
  out.push("");

  out.push(`## Unresolved gaps (${pack.gaps.length})`, "");
  if (pack.gaps.length === 0) out.push("_No weak topics or confident mistakes recorded yet._", "");
  for (const g of pack.gaps) {
    out.push(
      `- **${md(g.topic)}**${g.mastery !== null ? ` \u2014 ${Math.round(g.mastery)}% mastery` : ""} (${g.kind === "blind_spot" ? "confident mistake" : md(g.evidence)})`,
      `  - ${md(g.detail)}`
    );
    if (g.remedy) out.push(`  - Next step: ${md(g.remedy)}`);
    if (g.citation) out.push(`  - Source: ${md(g.citation)}`);
  }
  out.push("");

  out.push(`## Next plan tasks (${pack.tasks.length})`, "");
  if (pack.tasks.length === 0) out.push("_No open tasks in your study plan._", "");
  for (const t of pack.tasks) {
    out.push(`- [ ] ${md(t.title)} \u2014 ${t.minutes} min, ${md(t.type)}${t.date ? ` (${t.date})` : ` (day ${t.day})`}${t.citation ? ` \u00b7 ${md(t.citation)}` : ""}`);
  }
  out.push("");

  out.push(`## Focus, last 7 days`, "");
  out.push(`${pack.focus.totalMinutes} min total \u00b7 goal ${pack.focus.goalMinutes} min/day met on ${pack.focus.daysMetGoal} of 7 days`, "");
  out.push("| Date | Minutes |", "| --- | ---: |");
  for (const d of pack.focus.days) out.push(`| ${d.date} | ${d.minutes} |`);
  out.push("");
  return out.join("\n");
}

export function studyPackFilename(pack: StudyPack): string {
  const slug = pack.courseTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "course";
  return `gaplens-study-pack-${slug}-${pack.generatedOn}.md`;
}
