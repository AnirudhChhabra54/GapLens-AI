// ==============================================================================
// GapLens AI — Merge New Assessment Evidence Into the Gap Report
// Pure state transform used by the client workspace context so a submitted
// retest immediately updates mastery, readiness, open blind spots, AND the
// cumulative calibration ledger from one canonical deduplicated answer history.
// ==============================================================================

import type {
  AssessmentTopicResult,
  BlindSpotItem,
  GapReportData,
  RecordedAnswerEntry,
} from "@/types/assessment";
import { computeConfidenceMetrics, type EvaluatedAnswerInput } from "@/lib/algorithms/blind-spots";

const EMPTY_CITATION = {
  chunkId: "unavailable",
  documentId: "",
  documentName: "Recorded assessment",
  docType: "material" as const,
  pageStart: 1,
  pageEnd: 1,
  sectionHeading: null,
  quote: null,
  isQuoteVerified: false,
};

function mergeAnswerHistory(
  existing: RecordedAnswerEntry[],
  incoming: RecordedAnswerEntry[]
): RecordedAnswerEntry[] {
  const byId = new Map<string, RecordedAnswerEntry>();
  for (const entry of existing) {
    byId.set(entry.id, entry);
  }
  for (const entry of incoming) {
    byId.set(entry.id, entry);
  }
  return Array.from(byId.values()).sort((a, b) => a.answeredAt.localeCompare(b.answeredAt));
}

export function mergeAssessmentIntoGapReport(
  prevReport: GapReportData,
  results: AssessmentTopicResult[],
  newAnswers: RecordedAnswerEntry[] = []
): GapReportData {
  const resultMap = new Map(results.map((result) => [result.topicId, result]));

  const updatedTopics = prevReport.topics.map((topic) => {
    const result = resultMap.get(topic.topicId);
    if (!result) return topic;

    const currentBlindSpots = results.filter(
      (r) => r.topicId === topic.topicId && r.blindSpot
    ).length;

    return {
      ...topic,
      masteryScore: result.masteryScore,
      classification: result.classification,
      evidenceLevel: result.evidenceLevel ?? topic.evidenceLevel,
      totalAttempts: result.totalAttempts ?? topic.totalAttempts + 1,
      correctAttempts: result.correctAttempts ?? topic.correctAttempts,
      blindSpotCount: currentBlindSpots,
    };
  });

  const assessed = updatedTopics.filter((topic) => topic.totalAttempts > 0);
  const assessedTopicsCount = assessed.length;
  const totalTopicsCount = updatedTopics.length;
  const coveragePercentage =
    totalTopicsCount > 0
      ? Number(((assessedTopicsCount / totalTopicsCount) * 100).toFixed(1))
      : 0;

  let weightedMasterySum = 0;
  let totalAssessedWeight = 0;

  for (const topic of assessed) {
    const weight =
      topic.examWeight > 0
        ? topic.examWeight
        : assessedTopicsCount > 0
          ? 1.0 / assessedTopicsCount
          : 0;
    weightedMasterySum += topic.masteryScore * weight;
    totalAssessedWeight += weight;
  }

  const averageMastery =
    totalAssessedWeight > 0
      ? Number((weightedMasterySum / totalAssessedWeight).toFixed(1))
      : 0;
  const readinessScore = Number(((coveragePercentage / 100) * averageMastery).toFixed(1));
  const isDataSufficient = assessedTopicsCount >= 2;

  // Open high-confidence mistakes reflect the latest assessment per topic:
  // a corrected retest clears the topic's open misconception while the
  // cumulative answer history ledger below retains the historical record.
  const assessedTopicIds = new Set(results.map((result) => result.topicId));
  const retainedItems = prevReport.blindSpots.items.filter(
    (item) => !assessedTopicIds.has(item.topicId)
  );
  const addedItems = results
    .map((result) => result.blindSpot)
    .filter((item): item is BlindSpotItem => Boolean(item));
  const mergedItems = [...retainedItems, ...addedItems];

  const riskCounts = new Map<string, { topicTitle: string; blindSpotCount: number }>();
  for (const item of mergedItems) {
    const current = riskCounts.get(item.topicId);
    riskCounts.set(item.topicId, {
      topicTitle: item.topicTitle,
      blindSpotCount: (current?.blindSpotCount || 0) + 1,
    });
  }
  const highRiskTopics = Array.from(riskCounts.entries())
    .map(([topicId, value]) => ({ topicId, ...value }))
    .sort((a, b) => b.blindSpotCount - a.blindSpotCount);

  const urgentActions = mergedItems.slice(0, 5).map((item) => ({
    topicId: item.topicId,
    topicTitle: item.topicTitle,
    remedyAction: item.remedyAction,
    citation: item.citation,
  }));

  const mergedHistory = mergeAnswerHistory(prevReport.answerHistory || [], newAnswers);
  const nextCalibration =
    mergedHistory.length > 0
      ? computeConfidenceMetrics(
          mergedHistory.map(
            (entry): EvaluatedAnswerInput => ({
              topicId: entry.topicId,
              topicTitle: entry.topicTitle,
              questionId: entry.questionId,
              questionText: "Recorded attempt",
              studentResponse: "",
              correctAnswer: "",
              confidence: entry.confidence,
              score: entry.score,
              citation: EMPTY_CITATION,
            })
          )
        )
      : prevReport.blindSpots.calibration;

  return {
    ...prevReport,
    topics: updatedTopics,
    answerHistory: mergedHistory,
    readiness: {
      ...prevReport.readiness,
      readinessScore,
      assessedTopicsCount,
      totalTopicsCount,
      coveragePercentage,
      averageMastery,
      isDataSufficient,
      insufficiencyReason: isDataSufficient
        ? undefined
        : "Not enough assessment data. Complete diagnostic assessments on at least 2 topics to calibrate readiness.",
    },
    blindSpots: {
      ...prevReport.blindSpots,
      totalBlindSpots: mergedItems.length,
      highRiskTopics,
      items: mergedItems,
      calibration: nextCalibration,
    },
    urgentActions,
    generatedAt: new Date().toISOString(),
  };
}
