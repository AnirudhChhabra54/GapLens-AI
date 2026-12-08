// ==============================================================================
// GapLens AI — Experience Upgrade Regression Tests
// Verifies:
// 1. Prerequisite DAG cycle detection (self-edge, transitive cycle, valid edge).
// 2. Confidence calibration denominator counts in computeConfidenceMetrics().
// 3. Mathematical consistency of CLIENT_DEMO_GAP_REPORT readiness summary.
// ==============================================================================

import { describe, expect, it } from "vitest";
import { POST as addPrerequisite } from "@/app/api/topics/prerequisites/route";
import { wouldCreateCycle } from "@/lib/algorithms/prerequisite-graph";
import { computeConfidenceMetrics, type EvaluatedAnswerInput } from "@/lib/algorithms/blind-spots";
import { CLIENT_DEMO_ANSWER_HISTORY, CLIENT_DEMO_GAP_REPORT } from "@/lib/demo/client-gap-report";
import { DEMO_REVISION_SCHEDULE, DEMO_TOPICS } from "@/lib/demo/os-cs301-fixture";
import { reconstructStateFromResults } from "@/components/workspace-context";
import type { AssessmentTopicResult, RecordedAnswerEntry } from "@/types/assessment";

const DEMO_WORKSPACE_ID = "10000000-0000-0000-0000-000000000001";

describe("Experience Upgrade Regressions", () => {
  describe("Prerequisite Cycle Detection", () => {
    it("detects direct self-dependencies", () => {
      expect(wouldCreateCycle([], "A", "A")).toBe(true);
    });

    it("detects transitive cycles (A -> B -> C, adding C -> A)", () => {
      const edges = [
        { prerequisite_topic_id: "A", topic_id: "B" },
        { prerequisite_topic_id: "B", topic_id: "C" },
      ];
      // Making C a prerequisite of A creates A -> B -> C -> A
      expect(wouldCreateCycle(edges, "A", "C")).toBe(true);
      // Direct reverse edge also creates a cycle
      expect(wouldCreateCycle(edges, "A", "B")).toBe(true);
      // Valid forward edge (A -> C) does not create a cycle
      expect(wouldCreateCycle(edges, "C", "A")).toBe(false);
    });

    it("POST /api/topics/prerequisites rejects cyclic links with HTTP 400", async () => {
      const req = new Request("http://localhost:3000/api/topics/prerequisites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: DEMO_WORKSPACE_ID,
          topicId: "topic-a",
          prerequisiteTopicId: "topic-c",
          existingEdges: [
            { prerequisite_topic_id: "topic-a", topic_id: "topic-b" },
            { prerequisite_topic_id: "topic-b", topic_id: "topic-c" },
          ],
        }),
      });
      const res = await addPrerequisite(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/circular dependency/i);
    });

    it("POST /api/topics/prerequisites accepts valid acyclic edges", async () => {
      const req = new Request("http://localhost:3000/api/topics/prerequisites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: DEMO_WORKSPACE_ID,
          topicId: "topic-c",
          prerequisiteTopicId: "topic-a",
          existingEdges: [{ prerequisite_topic_id: "topic-a", topic_id: "topic-b" }],
        }),
      });
      const res = await addPrerequisite(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.prerequisite.topic_id).toBe("topic-c");
      expect(data.prerequisite.prerequisite_topic_id).toBe("topic-a");
    });
  });

  describe("Confidence Calibration Denominators", () => {
    const baseCitation = {
      chunkId: "c1",
      documentId: "d1",
      documentName: "Core Notes",
      docType: "material" as const,
      pageStart: 1,
      pageEnd: 2,
      sectionHeading: null,
      quote: "Excerpt",
      isQuoteVerified: true,
    };

    it("computes accurate denominators and quadrant counts", () => {
      const answers: EvaluatedAnswerInput[] = [
        {
          topicId: "t1",
          topicTitle: "T1",
          questionId: "q1",
          questionText: "Q1",
          studentResponse: "A",
          correctAnswer: "B",
          confidence: "high",
          score: 0,
          citation: baseCitation,
        },
        {
          topicId: "t1",
          topicTitle: "T1",
          questionId: "q2",
          questionText: "Q2",
          studentResponse: "B",
          correctAnswer: "B",
          confidence: "high",
          score: 1,
          citation: baseCitation,
        },
        {
          topicId: "t2",
          topicTitle: "T2",
          questionId: "q3",
          questionText: "Q3",
          studentResponse: "C",
          correctAnswer: "C",
          confidence: "low",
          score: 1,
          citation: baseCitation,
        },
        {
          topicId: "t2",
          topicTitle: "T2",
          questionId: "q4",
          questionText: "Q4",
          studentResponse: "D",
          correctAnswer: "C",
          confidence: "low",
          score: 0,
          citation: baseCitation,
        },
      ];

      const metrics = computeConfidenceMetrics(answers);
      expect(metrics.totalAnswers).toBe(4);
      expect(metrics.highConfidenceTotal).toBe(2);
      expect(metrics.highConfidenceIncorrect).toBe(1);
      expect(metrics.highConfidenceErrorRate).toBe(0.5);
      expect(metrics.lowConfidenceTotal).toBe(2);
      expect(metrics.lowConfidenceCorrect).toBe(1);
      expect(metrics.lowConfidenceCorrectRate).toBe(0.5);
      expect(metrics.alignedMasteryCount).toBe(1);
      expect(metrics.knownGapCount).toBe(1);
      expect(metrics.sampleSufficient).toBe(true);
    });
  });

  describe("CLIENT_DEMO_GAP_REPORT Consistency", () => {
    it("readiness summary matches the 6 leaf topics mathematically", () => {
      const { topics, readiness } = CLIENT_DEMO_GAP_REPORT;
      expect(topics).toHaveLength(6);
      const assessed = topics.filter((t) => t.totalAttempts > 0);
      expect(readiness.totalTopicsCount).toBe(topics.length);
      expect(readiness.assessedTopicsCount).toBe(assessed.length);

      const expectedCoverage = Number(((assessed.length / topics.length) * 100).toFixed(1));
      expect(readiness.coveragePercentage).toBe(expectedCoverage);

      const totalWeight = assessed.reduce((s, t) => s + t.examWeight, 0);
      const weightedAvg =
        assessed.reduce((s, t) => s + t.masteryScore * t.examWeight, 0) / totalWeight;
      expect(readiness.averageMastery).toBeCloseTo(weightedAvg, 1);
      expect(readiness.readinessScore).toBeCloseTo(
        (expectedCoverage / 100) * weightedAvg,
        1
      );
    });

    it("baseline answerHistory, calibration ledger, and open mistakes match exactly", () => {
      const history = CLIENT_DEMO_GAP_REPORT.answerHistory || [];
      const calibration = CLIENT_DEMO_GAP_REPORT.blindSpots.calibration!;
      expect(history).toHaveLength(CLIENT_DEMO_ANSWER_HISTORY.length);
      expect(history).toHaveLength(3);
      expect(calibration.totalAnswers).toBe(3);
      expect(calibration.highConfidenceTotal).toBe(3);
      expect(calibration.highConfidenceIncorrect).toBe(2);
      expect(CLIENT_DEMO_GAP_REPORT.blindSpots.items).toHaveLength(2);
    });

    it("reconciles cumulative calibration ledger and open mistakes on submission and idempotent reload", () => {
      const newResults: AssessmentTopicResult[] = [
        {
          topicId: "40000000-0000-0000-0000-000000000005", // Peterson's: previously open blind spot -> fixed
          masteryScore: 68,
          classification: "medium",
          evidenceLevel: "strong_evidence",
          totalAttempts: 4,
          correctAttempts: 2,
          isBlindSpot: false,
        },
        {
          topicId: "40000000-0000-0000-0000-000000000002", // TLB: previously open blind spot -> fixed
          masteryScore: 70,
          classification: "medium",
          evidenceLevel: "strong_evidence",
          totalAttempts: 4,
          correctAttempts: 2,
          isBlindSpot: false,
        },
        {
          topicId: "40000000-0000-0000-0000-000000000006", // Banker's: new high-confidence mistake
          masteryScore: 45,
          classification: "weak",
          evidenceLevel: "strong_evidence",
          totalAttempts: 3,
          correctAttempts: 2,
          isBlindSpot: true,
          blindSpot: {
            topicId: "40000000-0000-0000-0000-000000000006",
            topicTitle: "Deadlock Avoidance & Banker's Algorithm",
            questionId: "80000000-0000-0000-0000-000000000003",
            questionText: "In Dijkstra's Banker's Algorithm, what defines a safe state?",
            studentResponse: "A",
            correctAnswer: "B",
            confidence: "high",
            evidenceQuote: "A state is safe if there exists a safe sequence.",
            citation: {
              chunkId: "30000000-0000-0000-0000-000000000003",
              documentId: "20000000-0000-0000-0000-000000000002",
              documentName: "Silberschatz_OS_Concepts_Core_Notes.pdf",
              docType: "material",
              pageStart: 29,
              pageEnd: 30,
              sectionHeading: "Deadlock Prevention & Banker's Algorithm",
              isQuoteVerified: true,
            },
            remedyAction: "Review safe sequence definition and retest.",
          },
        },
      ];

      const newAnswers: RecordedAnswerEntry[] = [
        {
          id: "quiz-2:q1:2026-12-20T10:00:00.000Z",
          topicId: "40000000-0000-0000-0000-000000000005",
          topicTitle: "Peterson's Algorithm & Modern Multicore Reordering",
          questionId: "80000000-0000-0000-0000-000000000001",
          confidence: "high",
          score: 1.0,
          isCorrect: true,
          isBlindSpot: false,
          answeredAt: "2026-12-20T10:00:00.000Z",
        },
        {
          id: "quiz-2:q2:2026-12-20T10:00:00.000Z",
          topicId: "40000000-0000-0000-0000-000000000002",
          topicTitle: "Multi-Level Paging & TLB Translation Misses",
          questionId: "80000000-0000-0000-0000-000000000002",
          confidence: "medium",
          score: 0.85,
          isCorrect: true,
          isBlindSpot: false,
          answeredAt: "2026-12-20T10:00:00.000Z",
        },
        {
          id: "quiz-2:q3:2026-12-20T10:00:00.000Z",
          topicId: "40000000-0000-0000-0000-000000000006",
          topicTitle: "Deadlock Avoidance & Banker's Algorithm",
          questionId: "80000000-0000-0000-0000-000000000003",
          confidence: "high",
          score: 0.0,
          isCorrect: false,
          isBlindSpot: true,
          answeredAt: "2026-12-20T10:00:00.000Z",
        },
      ];

      // Simulate submission
      const afterSubmit = reconstructStateFromResults({
        baseTopics: DEMO_TOPICS,
        baseGapReport: CLIENT_DEMO_GAP_REPORT,
        baseSchedule: DEMO_REVISION_SCHEDULE,
        results: newResults,
        completedTaskIds: [],
        answerHistory: newAnswers,
      });

      expect(afterSubmit.nextGapReport.answerHistory).toHaveLength(6);
      const submitCal = afterSubmit.nextGapReport.blindSpots.calibration!;
      expect(submitCal.totalAnswers).toBe(6);
      expect(submitCal.highConfidenceTotal).toBe(5);
      expect(submitCal.highConfidenceIncorrect).toBe(3);
      expect(submitCal.alignedMasteryCount).toBe(2);
      expect(afterSubmit.nextGapReport.blindSpots.items).toHaveLength(1);
      expect(afterSubmit.nextGapReport.blindSpots.items[0].topicId).toBe(
        "40000000-0000-0000-0000-000000000006"
      );
      const resolvedCount =
        submitCal.highConfidenceIncorrect - afterSubmit.nextGapReport.blindSpots.items.length;
      expect(resolvedCount).toBe(2);

      // Simulate hard reload via localStorage JSON round-trip (twice, checking idempotency)
      const serialized = JSON.stringify({
        results: newResults,
        answerHistory: newAnswers,
      });
      const parsed = JSON.parse(serialized);

      const replay1 = reconstructStateFromResults({
        baseTopics: DEMO_TOPICS,
        baseGapReport: CLIENT_DEMO_GAP_REPORT,
        baseSchedule: DEMO_REVISION_SCHEDULE,
        results: parsed.results,
        completedTaskIds: [],
        answerHistory: parsed.answerHistory,
      });
      const replay2 = reconstructStateFromResults({
        baseTopics: DEMO_TOPICS,
        baseGapReport: replay1.nextGapReport,
        baseSchedule: replay1.nextSchedule,
        results: parsed.results,
        completedTaskIds: [],
        answerHistory: parsed.answerHistory,
      });

      expect(replay1.nextGapReport.answerHistory).toHaveLength(6);
      expect(replay2.nextGapReport.answerHistory).toHaveLength(6);
      expect(replay2.nextGapReport.blindSpots.calibration?.highConfidenceTotal).toBe(5);
      expect(replay2.nextGapReport.blindSpots.calibration?.highConfidenceIncorrect).toBe(3);
      expect(replay2.nextGapReport.blindSpots.items).toHaveLength(1);
    });
  });
});
