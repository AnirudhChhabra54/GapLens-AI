// ==============================================================================
// GapLens AI — Study hub regression tests
// Spaced retrieval scheduling, focus timer crediting, per-user/workspace
// storage scoping, defensive parsing, quote rotation and palette filtering.
// ==============================================================================

import { describe, expect, it } from "vitest";
import {
  addDays,
  buildDueQueue,
  buildRetrievalDeck,
  daysBetween,
  scheduleReview,
  summarizeDeck,
} from "@/lib/study-hub/spaced-retrieval";
import {
  createDefaultStudyHubState,
  focusMinutesOn,
  focusStreak,
  parseStudyHubState,
  pauseTimer,
  resetTimer,
  setPresets,
  startTimer,
  studyHubStorageKey,
  tickTimer,
} from "@/lib/study-hub/store";
import { LEARNING_THOUGHTS, pickDailyThought } from "@/lib/study-hub/thoughts";
import { filterCommands } from "@/lib/command-search";
import { CLIENT_DEMO_GAP_REPORT } from "@/lib/demo/client-gap-report";
import { DEMO_TOPICS } from "@/lib/demo/os-cs301-fixture";

const TODAY = "2026-12-21";

describe("Study hub", () => {
  describe("retrieval deck", () => {
    const deck = buildRetrievalDeck(DEMO_TOPICS, CLIENT_DEMO_GAP_REPORT);

    it("builds cards only from real objectives and evidence-backed mistakes", () => {
      expect(deck.length).toBeGreaterThan(0);
      const objectiveCount = DEMO_TOPICS.reduce((n, t) => n + (t.learning_objectives?.length ?? 0), 0);
      const blindSpotCards = deck.filter((c) => c.source === "blind_spot");
      expect(deck.filter((c) => c.source === "objective").length).toBe(objectiveCount);
      expect(blindSpotCards.length).toBe(CLIENT_DEMO_GAP_REPORT.blindSpots.items.length);
      for (const card of blindSpotCards) {
        // Never surface the redacted placeholder as an answer.
        expect(card.answer).not.toMatch(/hidden until/i);
        expect(card.citation).toMatch(/p{1,2}\. \d+/);
      }
      expect(new Set(deck.map((c) => c.id)).size).toBe(deck.length);
    });

    it("is empty when the workspace has no topics or evidence", () => {
      expect(buildRetrievalDeck([], null)).toEqual([]);
    });

    it("orders mistakes first and pushes cards missed today to the end", () => {
      const queue = buildDueQueue(deck, {}, TODAY);
      expect(queue[0].source).toBe("blind_spot");
      const missed = scheduleReview(undefined, "again", TODAY);
      const requeued = buildDueQueue(deck, { [queue[0].id]: missed }, TODAY);
      expect(requeued.length).toBe(queue.length);
      expect(requeued[requeued.length - 1].id).toBe(queue[0].id);
    });

    it("summarises due, learning and reviewed counts", () => {
      const first = deck[0];
      const states = { [first.id]: scheduleReview(undefined, "good", TODAY) };
      const summary = summarizeDeck(deck, states, TODAY);
      expect(summary.total).toBe(deck.length);
      expect(summary.dueToday).toBe(deck.length - 1);
      expect(summary.reviewedToday).toBe(1);
      expect(summary.nextDueOn).toBe(addDays(TODAY, 1));
    });
  });

  describe("scheduling", () => {
    it("walks the Leitner ladder with real calendar dates", () => {
      const s1 = scheduleReview(undefined, "good", TODAY);
      expect(s1).toMatchObject({ box: 1, dueOn: "2026-12-22", reviews: 1, lapses: 0 });
      const s2 = scheduleReview(s1, "good", "2026-12-22");
      expect(s2).toMatchObject({ box: 2, dueOn: "2026-12-25" });
      const s3 = scheduleReview(s2, "easy", "2026-12-25");
      expect(s3).toMatchObject({ box: 4, dueOn: "2027-01-08" });
      const lapse = scheduleReview(s3, "again", "2027-01-08");
      expect(lapse).toMatchObject({ box: 0, dueOn: "2027-01-08", lapses: 1 });
    });

    it("never schedules a passed review after the eve of an upcoming exam", () => {
      const s = scheduleReview({ box: 4, dueOn: TODAY, lastReviewedOn: null, reviews: 4, lapses: 0 }, "easy", TODAY, "2026-12-28");
      expect(s.dueOn).toBe("2026-12-27");
    });

    it("handles month and year boundaries", () => {
      expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
      expect(daysBetween("2026-12-31", "2027-01-30")).toBe(30);
    });
  });

  describe("focus timer", () => {
    const t0 = Date.UTC(2026, 11, 21, 9, 0, 0);

    it("credits only elapsed focus seconds on pause and keeps them after reset", () => {
      let s = startTimer(createDefaultStudyHubState(60), t0);
      s = pauseTimer(s, t0 + 10 * 60_000, TODAY);
      expect(focusMinutesOn(s, TODAY)).toBe(10);
      expect(s.timer.remainingSec).toBe(15 * 60);
      s = startTimer(s, t0 + 20 * 60_000);
      s = resetTimer(s, t0 + 25 * 60_000, TODAY);
      expect(focusMinutesOn(s, TODAY)).toBe(15);
      expect(s.timer).toMatchObject({ phase: "focus", remainingSec: 25 * 60, endsAt: null, creditedSec: 0 });
    });

    it("completes a focus phase into a paused break without double counting", () => {
      let s = startTimer(createDefaultStudyHubState(60), t0);
      s = pauseTimer(s, t0 + 5 * 60_000, TODAY);
      s = startTimer(s, t0 + 6 * 60_000);
      const done = tickTimer(s, t0 + 6 * 60_000 + 20 * 60_000, TODAY);
      expect(done.completed).toBe("focus");
      expect(focusMinutesOn(done.state, TODAY)).toBe(25);
      expect(done.state.timer).toMatchObject({ phase: "break", endsAt: null, remainingSec: 5 * 60 });
      // A finished break credits nothing.
      const brk = tickTimer(startTimer(done.state, t0 + 40 * 60_000), t0 + 46 * 60_000, TODAY);
      expect(brk.completed).toBe("break");
      expect(focusMinutesOn(brk.state, TODAY)).toBe(25);
    });

    it("does not resize a session already in progress when presets change", () => {
      const running = startTimer(createDefaultStudyHubState(60), t0);
      expect(setPresets(running, 50, 10).timer.durationSec).toBe(25 * 60);
      expect(setPresets(createDefaultStudyHubState(60), 50, 10).timer.durationSec).toBe(50 * 60);
    });

    it("counts a streak of days with at least one focused minute", () => {
      const s = { ...createDefaultStudyHubState(), focusLog: { "2026-12-19": 120, "2026-12-20": 900, "2026-12-21": 30 } };
      // Today has <1 minute so the streak counts back from yesterday.
      expect(focusStreak(s, TODAY, addDays)).toBe(2);
    });
  });

  describe("storage", () => {
    it("scopes state per user and per workspace", () => {
      expect(studyHubStorageKey("user-a", "ws-1")).not.toBe(studyHubStorageKey("user-b", "ws-1"));
      expect(studyHubStorageKey("user-a", "ws-1")).not.toBe(studyHubStorageKey("user-a", "ws-2"));
      expect(studyHubStorageKey(null, "ws-1")).toBeNull();
      expect(studyHubStorageKey("user-a", undefined)).toBeNull();
    });

    it("falls back to defaults for corrupt or hostile payloads", () => {
      expect(parseStudyHubState("{not json", 90).dailyFocusGoalMinutes).toBe(90);
      const parsed = parseStudyHubState(
        JSON.stringify({
          version: 1,
          focusLog: { "2026-12-21": 600, "../evil": 5, "2026-12-20": -10 },
          focusMinutesPreset: 9999,
          cards: { ok: { box: 99, dueOn: TODAY, reviews: 2 }, bad: { dueOn: "tomorrow" } },
          savedThoughtIds: ["tagore-gitanjali-35", 42],
          timer: { phase: "focus", durationSec: 1500, remainingSec: 99999, endsAt: "soon" },
        })
      );
      expect(parsed.focusLog).toEqual({ "2026-12-21": 600 });
      expect(parsed.focusMinutesPreset).toBe(90);
      expect(parsed.cards.ok.box).toBe(5);
      expect(parsed.cards.bad).toBeUndefined();
      expect(parsed.savedThoughtIds).toEqual(["tagore-gitanjali-35"]);
      expect(parsed.timer.remainingSec).toBe(1500);
      expect(parsed.timer.endsAt).toBeNull();
    });
  });

  describe("daily thoughts", () => {
    it("every thought links an https public-domain source and is labelled", () => {
      for (const t of LEARNING_THOUGHTS) {
        expect(t.sourceUrl).toMatch(/^https:\/\/(www\.gutenberg\.org|en\.wikisource\.org)\//);
        expect(["verbatim", "paraphrase"]).toContain(t.kind);
        expect(t.author.length).toBeGreaterThan(0);
      }
    });

    it("rotates daily, skips dismissed thoughts and returns null when all are hidden", () => {
      const d1 = new Date(2026, 11, 21);
      const d2 = new Date(2026, 11, 22);
      expect(pickDailyThought(d1)?.id).not.toBe(pickDailyThought(d2)?.id);
      const first = pickDailyThought(d1)!;
      expect(pickDailyThought(d1, [first.id])?.id).not.toBe(first.id);
      expect(pickDailyThought(d1, LEARNING_THOUGHTS.map((t) => t.id))).toBeNull();
    });
  });

  describe("command palette search", () => {
    const cmds = [
      { label: "Study hub", group: "Go to", keywords: "today" },
      { label: "Start a focus session", group: "Actions", keywords: "pomodoro timer" },
      { label: "Learning gaps", group: "Go to", keywords: "blind spots" },
    ];

    it("matches labels, keywords and multiple words", () => {
      expect(filterCommands(cmds, "pomodoro").map((c) => c.label)).toEqual(["Start a focus session"]);
      expect(filterCommands(cmds, "blind spots").map((c) => c.label)).toEqual(["Learning gaps"]);
      expect(filterCommands(cmds, "  ")).toHaveLength(3);
      expect(filterCommands(cmds, "zzz")).toHaveLength(0);
    });
  });
});
