import { describe, expect, it } from "vitest";
import { buildJourney, buildLearningTimeline, MIN_ANSWERS_FOR_TREND, type JourneyInput } from "@/lib/learning-journey";
import type { RecordedAnswerEntry } from "@/types/assessment";

const empty: JourneyInput = {
  examDate: null,
  documents: [],
  topics: [],
  answerCount: 0,
  assessedTopicCount: 0,
  planTaskCount: 0,
  completedTaskCount: 0,
  focusMinutes: 0,
  cardsReviewed: 0,
};
const state = (j: ReturnType<typeof buildJourney>) =>
  Object.fromEntries(j.steps.map((s) => [s.id, s.done ? "done" : s.blockedBy ? `blocked:${s.blockedBy}` : "todo"]));

describe("buildJourney", () => {
  it("a brand-new course: only uploads and the exam date are actionable", () => {
    const j = buildJourney(empty);
    expect(j.completed).toBe(0);
    expect(j.total).toBe(7);
    expect(state(j)).toEqual({
      exam: "todo",
      syllabus: "todo",
      materials: "todo",
      topics: "blocked:syllabus",
      diagnostic: "blocked:topics",
      plan: "blocked:topics",
      practice: "blocked:topics",
    });
    expect(j.next?.id).toBe("exam");
    expect(j.steps.find((s) => s.id === "exam")?.action).toBe("settings");
  });

  it("documents count only once indexed, and processing/failed states are surfaced", () => {
    const processing = buildJourney({ ...empty, examDate: "2027-01-20", documents: [{ doc_type: "syllabus", status: "embedding", filename: "os.pdf" }] });
    expect(state(processing).syllabus).toBe("todo");
    expect(processing.steps[1].status).toEqual({ tone: "info", text: "“os.pdf” is still processing." });
    expect(processing.next?.id).toBe("syllabus");

    const failed = buildJourney({ ...empty, documents: [{ doc_type: "material", status: "needs_ocr", filename: "scan.pdf" }] });
    expect(failed.steps.find((s) => s.id === "materials")?.status?.tone).toBe("warning");

    const indexed = buildJourney({ ...empty, documents: [{ doc_type: "material", status: "indexed", filename: "notes.md" }] });
    expect(state(indexed).materials).toBe("done");
    expect(state(indexed).topics).toBe("todo"); // any indexed document unlocks extraction
  });

  it("follows the real journey to completion", () => {
    const base = { ...empty, examDate: "2027-01-20", documents: [{ doc_type: "syllabus" as const, status: "indexed" as const, filename: "s.md" }], topics: [{ id: "t1" }] };
    expect(buildJourney(base).next?.id).toBe("materials");
    expect(state(buildJourney(base)).diagnostic).toBe("todo");
    const full = buildJourney({
      ...base,
      documents: [...base.documents, { doc_type: "past_paper", status: "indexed", filename: "p.pdf" }],
      answerCount: 6,
      assessedTopicCount: 2,
      planTaskCount: 5,
      completedTaskCount: 0,
      cardsReviewed: 3,
    });
    expect(full.completed).toBe(7);
    expect(full.next).toBeNull();
    expect(full.steps.find((s) => s.id === "practice")?.detail).toBe("3 card reviews");
    expect(full.steps.find((s) => s.id === "diagnostic")?.detail).toBe("6 answers recorded across 2 topics.");
  });
});

const answer = (id: string, day: string, ok: boolean, topicId = "t1", blind = false): RecordedAnswerEntry => ({
  id,
  topicId,
  topicTitle: topicId,
  questionId: `q-${id}`,
  confidence: blind ? "high" : "medium",
  score: ok ? 1 : 0,
  isCorrect: ok,
  isBlindSpot: blind,
  answeredAt: `${day}T10:00:00`,
});

describe("buildLearningTimeline", () => {
  it("is empty without answers and never invents dates", () => {
    expect(buildLearningTimeline([], undefined, null)).toMatchObject({ days: [], totalAnswers: 0, trend: null });
    const bad = buildLearningTimeline([{ ...answer("x", "2026-12-20", true), answeredAt: "not a date" }]);
    expect(bad.totalAnswers).toBe(0);
  });

  it("groups by local day, deduplicates across sources and counts first-seen topics", () => {
    const server = [answer("a", "2026-12-18", true), answer("b", "2026-12-18", false, "t2", true)];
    const local = [answer("a", "2026-12-18", true), answer("c", "2026-12-20", true, "t2")];
    const t = buildLearningTimeline(server, local);
    expect(t.totalAnswers).toBe(3);
    expect(t.days.map((d) => d.day)).toEqual(["2026-12-18", "2026-12-20"]);
    expect(t.days[0]).toMatchObject({ answers: 2, correct: 1, accuracy: 50, confidentMistakes: 1, topics: 2, newTopics: 2 });
    expect(t.days[1]).toMatchObject({ newTopics: 0, accuracy: 100 });
    expect(t.topicsPractised).toBe(2);
    expect(t.trend).toBeNull(); // neither day has enough answers
  });

  it(`reports a first-vs-latest trend only between days with ≥${MIN_ANSWERS_FOR_TREND} answers`, () => {
    const day1 = [answer("1", "2026-12-10", false), answer("2", "2026-12-10", false), answer("3", "2026-12-10", true)];
    const thin = [answer("4", "2026-12-12", true)];
    const day3 = [answer("5", "2026-12-15", true), answer("6", "2026-12-15", true), answer("7", "2026-12-15", true), answer("8", "2026-12-15", false)];
    const t = buildLearningTimeline([...day1, ...thin, ...day3]);
    expect(t.trend).toMatchObject({ from: { day: "2026-12-10", accuracy: 33 }, to: { day: "2026-12-15", accuracy: 75 }, delta: 42 });
  });
});
