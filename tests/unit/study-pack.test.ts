// ==============================================================================
// GapLens AI — Study pack + focus timer edge-case tests
// ==============================================================================

import { describe, expect, it } from "vitest";
import { buildRetrievalDeck, scheduleReview } from "@/lib/study-hub/spaced-retrieval";
import {
  buildStudyPack,
  PACK_CARD_LIMIT,
  studyPackFilename,
  studyPackToMarkdown,
  type BuildStudyPackInput,
} from "@/lib/study-hub/study-pack";
import {
  createDefaultStudyHubState,
  creditCutoff,
  FOCUS_COMPLETION_GRACE_MS,
  FOCUS_HEARTBEAT_MS,
  focusHeartbeatKey,
  focusMinutesOn,
  parseStudyHubState,
  pauseTimer,
  startTimer,
  studyHubStorageKey,
  tickTimer,
} from "@/lib/study-hub/store";
import { CLIENT_DEMO_GAP_REPORT } from "@/lib/demo/client-gap-report";
import { DEMO_REVISION_SCHEDULE, DEMO_TOPICS } from "@/lib/demo/os-cs301-fixture";
import type { GapReportData } from "@/types/assessment";

const TODAY = "2026-12-21";
const deck = buildRetrievalDeck(DEMO_TOPICS, CLIENT_DEMO_GAP_REPORT);

function input(overrides: Partial<BuildStudyPackInput> = {}): BuildStudyPackInput {
  return {
    workspace: { title: "Operating Systems (CS-301)", exam_date: "2027-01-10" },
    isSample: true,
    today: TODAY,
    deck,
    cardStates: {},
    gapReport: CLIENT_DEMO_GAP_REPORT,
    schedule: DEMO_REVISION_SCHEDULE,
    completedTaskIds: [],
    focusLog: { "2026-12-21": 1500, "2026-12-20": 3600, "2026-12-01": 9999 },
    focusGoalMinutes: 60,
    includeAnswers: false,
    ...overrides,
  };
}

describe("Study pack", () => {
  it("assembles due cards, gaps with citations, open tasks and the last 7 days of focus", () => {
    const pack = buildStudyPack(input());
    expect(pack.courseTitle).toBe("Operating Systems (CS-301)");
    expect(pack.daysToExam).toBe(20);
    expect(pack.cards.length).toBe(Math.min(deck.length, PACK_CARD_LIMIT));
    expect(pack.cardsTotalDue).toBe(deck.length);
    expect(pack.cards.every((c) => c.answer === null)).toBe(true);

    const blind = pack.gaps.filter((g) => g.kind === "blind_spot");
    expect(blind.length).toBe(CLIENT_DEMO_GAP_REPORT.blindSpots.items.length);
    expect(blind[0].citation).toMatch(/Silberschatz_OS_Concepts_Core_Notes\.pdf · pp?\. \d+/);
    // A topic listed as a confident mistake is not repeated as a low-mastery gap.
    const blindIds = new Set(blind.map((g) => g.topicId));
    expect(pack.gaps.filter((g) => g.kind === "low_mastery").some((g) => blindIds.has(g.topicId))).toBe(false);

    expect(pack.focus.days).toHaveLength(7);
    expect(pack.focus.days[6]).toEqual({ date: TODAY, minutes: 25 });
    expect(pack.focus.totalMinutes).toBe(85); // 2026-12-01 is outside the window
    expect(pack.focus.daysMetGoal).toBe(1);
  });

  it("includes answers only when asked and excludes reviewed / completed items", () => {
    const first = buildStudyPack(input()).cards[0];
    const reviewedId = deck.find((c) => c.prompt === first.prompt)!.id;
    const allTaskIds = DEMO_REVISION_SCHEDULE.days.flatMap((d) => d.tasks.map((t) => t.id));
    const pack = buildStudyPack(
      input({
        includeAnswers: true,
        cardStates: { [reviewedId]: scheduleReview(undefined, "good", TODAY) },
        completedTaskIds: allTaskIds,
      })
    );
    expect(pack.cards.every((c) => typeof c.answer === "string" && c.answer.length > 0)).toBe(true);
    expect(pack.cards.some((c) => c.prompt === first.prompt)).toBe(false);
    expect(pack.tasks).toHaveLength(0);
  });

  it("produces honest empty sections for a brand-new workspace", () => {
    const emptyReport = {
      ...CLIENT_DEMO_GAP_REPORT,
      topics: [],
      blindSpots: { totalBlindSpots: 0, highRiskTopics: [], items: [] },
    } as GapReportData;
    const pack = buildStudyPack(
      input({ workspace: { title: "  ", exam_date: null }, isSample: false, deck: [], gapReport: emptyReport, schedule: null, focusLog: {} })
    );
    expect(pack).toMatchObject({ courseTitle: "Untitled course", examDate: null, daysToExam: null, cards: [], gaps: [], tasks: [] });
    expect(pack.focus.totalMinutes).toBe(0);
    const text = studyPackToMarkdown(pack);
    expect(text).toContain("_No cards are due today._");
    expect(text).toContain("_No open tasks in your study plan._");
    expect(text).not.toContain("Sample course");
  });

  it("exports escaped Markdown with blank answer lines and a safe filename", () => {
    const pack = buildStudyPack(input({ workspace: { title: "OS | *Exam* <prep>", exam_date: "2026-12-01" } }));
    const text = studyPackToMarkdown(pack);
    expect(text.startsWith("# Study pack — OS \\| \\*Exam\\* \\<prep\\>")).toBe(true);
    expect(text).toContain("Exam date 2026-12-01 has passed");
    expect(text).toContain("Answer: ______");
    expect(text).toContain("| 2026-12-21 | 25 |");
    expect(studyPackFilename(pack)).toBe("gaplens-study-pack-os-exam-prep-2026-12-21.md");
  });
});

describe("Focus timer — closed-tab credit", () => {
  const t0 = Date.UTC(2026, 11, 21, 9, 0, 0);
  const running = () => startTimer(createDefaultStudyHubState(60), t0); // 25-minute focus, ends t0+25m
  const endsAt = t0 + 25 * 60_000;

  it("credits the full phase when completion is observed promptly", () => {
    const r = tickTimer(running(), endsAt + 30_000, TODAY, t0);
    expect(r.completed).toBe("focus");
    expect(r.unattendedSec).toBe(0);
    expect(focusMinutesOn(r.state, TODAY)).toBe(25);
  });

  it("credits only up to the last heartbeat when the tab was closed", () => {
    const lastSeen = t0 + 10 * 60_000; // closed 10 minutes in
    const r = tickTimer(running(), endsAt + 8 * 3600_000, TODAY, lastSeen);
    expect(r.completed).toBe("focus");
    // 10 min observed + one heartbeat interval of slack, never the whole 25.
    expect(r.state.focusLog[TODAY]).toBe(10 * 60 + FOCUS_HEARTBEAT_MS / 1000);
    expect(r.unattendedSec).toBe(25 * 60 - (10 * 60 + FOCUS_HEARTBEAT_MS / 1000));
    expect(r.state.timer).toMatchObject({ phase: "break", endsAt: null });
  });

  it("keeps earlier credited time and never goes negative with a stale heartbeat", () => {
    let s = pauseTimer(running(), t0 + 5 * 60_000, TODAY); // 5 min credited
    s = startTimer(s, t0 + 6 * 60_000);
    const r = tickTimer(s, t0 + 10 * 3600_000, TODAY, t0 - 86_400_000);
    expect(focusMinutesOn(r.state, TODAY)).toBe(5);
  });

  it("falls back to the phase end when no heartbeat exists (older saved state)", () => {
    const r = tickTimer(running(), endsAt + 3600_000, TODAY, null);
    expect(focusMinutesOn(r.state, TODAY)).toBe(25);
  });

  it("treats completions inside the grace window as attended", () => {
    const timer = running().timer;
    expect(creditCutoff(timer, endsAt + FOCUS_COMPLETION_GRACE_MS, t0)).toBe(endsAt);
    expect(creditCutoff(timer, endsAt + FOCUS_COMPLETION_GRACE_MS + 1, t0)).toBe(t0 + FOCUS_HEARTBEAT_MS);
  });

  it("stores the heartbeat beside, not inside, the persisted hub state", () => {
    const key = studyHubStorageKey("u", "w")!;
    expect(focusHeartbeatKey(key)).toBe(`${key}:seen`);
    // Saved state written before this change still parses unchanged.
    const legacy = JSON.stringify({ ...createDefaultStudyHubState(45), focusLog: { [TODAY]: 600 } });
    expect(parseStudyHubState(legacy).focusLog).toEqual({ [TODAY]: 600 });
    expect(parseStudyHubState(legacy).dailyFocusGoalMinutes).toBe(45);
  });
});
