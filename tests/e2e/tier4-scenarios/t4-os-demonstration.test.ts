// ==============================================================================
// Tier 4: Real-World Application Scenarios — OS CS-301 Judge Demonstration
// Verifies instant 1-click judge access (demo@gapfinder.ai), loading 10 OS topics,
// historical quiz attempts, hero gap report, and priority revision tasks with zero latency.
// ==============================================================================

import { describe, it, expect, beforeEach } from "vitest";
import { InMemorySupabaseMock } from "../helpers/mock-adapters";
import {
  getDemoProfile,
  getDemoWorkspace,
  getDemoDocuments,
  getDemoTopics,
  getDemoPrerequisites,
  getDemoChunks,
  getDemoQuestions,
  getDemoAnswers,
  getDemoGapReport,
  getWeakTopic,
  getBlindSpotTopic,
} from "../helpers/fixture-loader";
import { assert768dEmbedding, assertDailyBudget } from "../helpers/assertion-helpers";

describe("Tier 4: Scenario 2 — OS CS-301 Pre-Seeded Judge Demonstration", () => {
  let db: InMemorySupabaseMock;

  beforeEach(() => {
    db = new InMemorySupabaseMock();
  });

  it("should instantly load the pre-seeded OS CS-301 demo experience with complete data consistency", async () => {
    // Timed region: only the demo load path (fixture loaders + plan query).
    // Validation runs afterwards so assertion-framework overhead (e.g. ~30k
    // per-element vector checks) is not mistaken for startup latency.
    const startTime = performance.now();
    const profile = getDemoProfile();
    const workspace = getDemoWorkspace();
    const documents = getDemoDocuments();
    const topics = getDemoTopics();
    const chunks = getDemoChunks();
    const questions = getDemoQuestions();
    const answers = getDemoAnswers();
    const gapReport = getDemoGapReport();
    const { data: activeTasks } = await db.from("revision_tasks").select("*").eq("day_number", 1);
    const loadMs = performance.now() - startTime;

    // Instant execution invariant (< 500ms) for the load path.
    expect(loadMs).toBeLessThan(500);

    // 1. One-click judge auth
    expect(profile.email).toBe("demo@gapfinder.ai");
    expect(profile.full_name).toContain("Alex Chen");

    // 2. Fetch workspace
    expect(workspace.title).toBe("Operating Systems (CS-301)");
    expect(workspace.daily_study_minutes).toBe(60);

    // 3. Fetch documents
    expect(documents.length).toBeGreaterThanOrEqual(2);
    expect(documents.every((d) => d.status === "indexed")).toBe(true);

    // 4. Fetch 10 OS topics
    expect(topics.length).toBe(10);
    const weakTopics = topics.filter((t) => t.classification === "weak");
    expect(weakTopics.length).toBeGreaterThanOrEqual(2); // Virtual Memory & Synchronization

    // 5. Fetch chunks and verify embeddings
    expect(chunks.length).toBe(20);
    for (const chunk of chunks) {
      assert768dEmbedding(chunk.embedding);
    }

    // 6. Fetch diagnostic questions & historical attempts
    expect(questions.length).toBe(15);
    expect(answers.length).toBeGreaterThanOrEqual(3);

    // 7. Inspect Hero Gap Report
    expect(gapReport.readiness.readinessScore).toBeGreaterThan(60);
    expect(gapReport.readiness.isDataSufficient).toBe(true);
    expect(gapReport.blindSpots.totalBlindSpots).toBe(1);

    // Verify blind spot topic is Process Synchronization
    const blindSpotItem = gapReport.blindSpots.items[0];
    expect(blindSpotItem.topicTitle).toContain("Synchronization");
    expect(blindSpotItem.confidence).toBe("high");
    expect(blindSpotItem.evidenceQuote).toContain("out-of-order processors");

    // 8. Fetch active revision plan & scheduled tasks
    expect(activeTasks).toBeDefined();
    expect(activeTasks!.length).toBeGreaterThan(0);
    assertDailyBudget(activeTasks!, workspace.daily_study_minutes);
  });
});
