"use client";

// ==============================================================================
// GapLens AI — Screen 4: Diagnostic Lab
// Focuses attention on the question and decoupled confidence selector.
// Full error handling via readJsonResponse, zero-leak evaluation, plus
// optional Misconception Trap Drill, Feynman Teach-Back, and Oral Viva panels.
// ==============================================================================

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronRight,
  Clock,
  HelpCircle,
  MessageSquare,
  RotateCcw,
  Target,
  X,
  XCircle,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { CitationBadge } from "@/components/citation-badge";
import { readJsonResponse } from "@/lib/http";
import type { ConfidenceLevel } from "@/types/database";
import type { QuizEvaluationResponse, RecordedAnswerEntry } from "@/types/assessment";
import {
  Button,
  Card,
  EmptyState,
  InlineNotice,
  PageHeader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui/design-system";
import { cn } from "@/lib/utils";

const DEMO_QUIZ_ID = "70000000-0000-0000-0000-000000000001";
const DEMO_WORKSPACE_ID = "10000000-0000-0000-0000-000000000001";

interface SafeQuestion {
  id: string;
  topic_id: string;
  question_type: "mcq" | "short_answer";
  question_text: string;
  options: Array<{ id: string; text: string }> | null;
}

const SAFE_QUIZ_QUESTIONS: SafeQuestion[] = [
  {
    id: "80000000-0000-0000-0000-000000000001",
    topic_id: "40000000-0000-0000-0000-000000000005",
    question_type: "mcq",
    question_text:
      "Why is Peterson's algorithm not guaranteed to ensure mutual exclusion on modern multicore processors when compiled directly without synchronization intrinsics?",
    options: [
      {
        id: "A",
        text: "It relies on busy waiting, which always leads to immediate priority inversion and OS kernel deadlock.",
      },
      {
        id: "B",
        text: "It can only support up to two threads and fails to compile on 64-bit operating systems.",
      },
      {
        id: "C",
        text: "Modern out-of-order processors and optimizing compilers can reorder loads and stores past each other in store buffers unless explicit memory fences are inserted.",
      },
      {
        id: "D",
        text: "The turn variable cannot be stored in cache memory and causes hardware bus faults.",
      },
    ],
  },
  {
    id: "80000000-0000-0000-0000-000000000002",
    topic_id: "40000000-0000-0000-0000-000000000002",
    question_type: "short_answer",
    question_text:
      "Distinguish between a TLB miss and a page fault. Specify which entity handles each event (hardware vs OS kernel) and where the missing data is fetched from.",
    options: null,
  },
  {
    id: "80000000-0000-0000-0000-000000000003",
    topic_id: "40000000-0000-0000-0000-000000000006",
    question_type: "mcq",
    question_text: "In Dijkstra's Banker's Algorithm, what defines a safe state?",
    options: [
      {
        id: "A",
        text: "A state where no process currently holds any locks or shared semaphores.",
      },
      {
        id: "B",
        text: "A state where there exists at least one sequence of all processes such that each can satisfy its maximum remaining needs with current available resources plus resources freed by completed predecessors.",
      },
      {
        id: "C",
        text: "A state where total available physical memory exceeds 50% of swap space.",
      },
      {
        id: "D",
        text: "A state where all processes have identical priority and cannot preempt one another.",
      },
    ],
  },
];

type QuizMode = "diagnostic" | "drill" | "retest" | "exam";

const MODES: Array<{ id: QuizMode; label: string; description: string }> = [
  {
    id: "diagnostic",
    label: "Diagnostic screening",
    description: "Balanced check across assessed syllabus topics.",
  },
  {
    id: "drill",
    label: "Topic drill",
    description: "Focused practice on weaker concepts.",
  },
  {
    id: "retest",
    label: "Weak-topic retest",
    description: "Reassess low-mastery topics to update your gap report.",
  },
  {
    id: "exam",
    label: "Exam simulation",
    description: "Timed 20-minute session graded against course rubrics.",
  },
];

const CONFIDENCE_OPTIONS: Array<{ id: ConfidenceLevel; label: string; description: string }> = [
  { id: "low", label: "Low confidence", description: "Unsure or guessing" },
  { id: "medium", label: "Medium confidence", description: "Fairly sure" },
  { id: "high", label: "High confidence", description: "Certain of answer" },
];

function DiagnosticContent() {
  const { workspace, topics, documents, applyAssessmentResults, openCopilot, isDemo } = useWorkspace();
  const searchParams = useSearchParams();
  const urlMode = searchParams.get("mode") as QuizMode | null;
  const urlTopicId = searchParams.get("topicId");

  const [mode, setMode] = useState<QuizMode>(
    urlMode && ["diagnostic", "drill", "retest", "exam"].includes(urlMode) ? urlMode : "diagnostic"
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [confidence, setConfidence] = useState<Record<string, ConfidenceLevel>>({});
  const [result, setResult] = useState<QuizEvaluationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planMessage, setPlanMessage] = useState<string | null>(null);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [examSecondsLeft, setExamSecondsLeft] = useState(20 * 60);

  // Dynamic question generator state
  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [generatedQuestions, setGeneratedQuestions] = useState<any[] | null>(null);
  const [showGeneratorModal, setShowGeneratorModal] = useState(false);
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [activeQuizSessionToken, setActiveQuizSessionToken] = useState<string | null>(null);
  const [activeCustomQuestions, setActiveCustomQuestions] = useState<SafeQuestion[] | null>(null);

  // Feynman Teach-Back Audit state
  const [feynmanOpen, setFeynmanOpen] = useState(false);
  const [feynmanTopicTitle, setFeynmanTopicTitle] = useState("");
  const [feynmanExplanation, setFeynmanExplanation] = useState("");
  const [feynmanLoading, setFeynmanLoading] = useState(false);
  const [feynmanResult, setFeynmanResult] = useState<any | null>(null);

  // Oral Viva state
  const [vivaOpen, setVivaOpen] = useState(false);
  const [vivaTopicTitle, setVivaTopicTitle] = useState("");
  const [vivaTurns, setVivaTurns] = useState<Array<{ role: "examiner" | "student"; text: string }>>([]);
  const [vivaReply, setVivaReply] = useState("");
  const [vivaLoading, setVivaLoading] = useState(false);
  const [vivaDepthScore, setVivaDepthScore] = useState<number | null>(null);
  const [vivaComplete, setVivaComplete] = useState(false);

  useEffect(() => {
    if (urlMode && ["diagnostic", "drill", "retest", "exam"].includes(urlMode)) {
      setMode(urlMode);
    }
  }, [urlMode]);

  useEffect(() => {
    if (!showGeneratorModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowGeneratorModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showGeneratorModal]);

  useEffect(() => {
    if (mode !== "exam" || result !== null) return;
    setExamSecondsLeft(20 * 60);
    const interval = setInterval(() => {
      setExamSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [mode, result]);

  const weakTopicIds = useMemo(
    () => new Set(topics.filter((t) => t.classification === "weak").map((t) => t.id)),
    [topics]
  );

  const questions = useMemo(() => {
    if (activeCustomQuestions && activeCustomQuestions.length > 0) {
      return activeCustomQuestions;
    }
    if (!isDemo) return [];
    if (urlTopicId) {
      const matching = SAFE_QUIZ_QUESTIONS.filter((q) => q.topic_id === urlTopicId);
      if (matching.length > 0) return matching;
    }
    if (mode === "retest" || mode === "drill") {
      const focused = SAFE_QUIZ_QUESTIONS.filter((q) => weakTopicIds.has(q.topic_id));
      return focused.length > 0 ? focused : SAFE_QUIZ_QUESTIONS;
    }
    return SAFE_QUIZ_QUESTIONS;
  }, [mode, weakTopicIds, activeCustomQuestions, isDemo, urlTopicId]);

  const activeQuestion = questions[currentIndex];
  const topicTitle = useMemo(
    () => topics.find((t) => t.id === activeQuestion?.topic_id)?.title || "Course topic",
    [activeQuestion, topics]
  );

  const answeredCount = questions.filter(
    (q) => (responses[q.id] || "").trim().length > 0 && Boolean(confidence[q.id])
  ).length;
  const allAnswered = questions.length > 0 && answeredCount === questions.length;
  const activeConfidence = activeQuestion ? confidence[activeQuestion.id] : undefined;

  const reset = () => {
    setResponses({});
    setConfidence({});
    setResult(null);
    setError(null);
    setPlanMessage(null);
    setCurrentIndex(0);
  };

  const changeMode = (next: QuizMode) => {
    setMode(next);
    reset();
  };

  const generateDynamicQuizPreview = async () => {
    setGeneratingQuiz(true);
    setError(null);
    try {
      const res = await fetch("/api/quiz/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
          targetCount: 4,
          difficulty: 2,
          quizMode: mode,
          topicIds: urlTopicId ? [urlTopicId] : undefined,
          topics,
          documents,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not generate questions right now.");
      }
      setGeneratedQuestions(data.questions || []);
      setActiveQuizId(data.quizId || null);
      setActiveQuizSessionToken(data.quizSessionToken || null);
      setShowGeneratorModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate custom questions.");
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const launchTrapDrill = async () => {
    const trapTopics = topics
      .filter((t) => (t.blind_spot_count || 0) > 0 || t.classification === "weak")
      .slice(0, 3)
      .map((t) => t.id);
    setGeneratingQuiz(true);
    setError(null);
    try {
      const res = await fetch("/api/quiz/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
          topicIds: trapTopics,
          targetCount: 3,
          difficulty: 3,
          quizMode: "drill",
          topics,
          documents,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.questions?.length) {
        throw new Error(data.error || "Could not generate misconception drill questions.");
      }
      setActiveCustomQuestions(
        data.questions.map((g: any) => ({
          id: g.id,
          topic_id: g.topicId,
          question_type: g.questionType,
          question_text: g.questionText,
          options: g.options,
        }))
      );
      setActiveQuizId(data.quizId || null);
      setActiveQuizSessionToken(data.quizSessionToken || null);
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not launch misconception drill.");
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const startVivaForTopic = async (targetTopic: string) => {
    setError(null);
    setVivaTopicTitle(targetTopic);
    setVivaTurns([]);
    setVivaDepthScore(null);
    setVivaComplete(false);
    setVivaLoading(true);
    try {
      const res = await fetch("/api/viva/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
          topicTitle: targetTopic,
          history: [],
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.examinerPrompt) {
        throw new Error(data.error || "Could not start the oral viva session.");
      }
      setVivaTurns([{ role: "examiner", text: data.examinerPrompt }]);
      setVivaDepthScore(data.depthScore ?? null);
      setVivaComplete(Boolean(data.isComplete));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the oral viva session.");
    } finally {
      setVivaLoading(false);
    }
  };

  const submitVivaDefense = async () => {
    const reply = vivaReply.trim();
    if (!reply || vivaLoading) return;
    setError(null);
    const prevTurns = vivaTurns;
    const nextHistory = [...prevTurns, { role: "student" as const, text: reply }];
    setVivaTurns(nextHistory);
    setVivaReply("");
    setVivaLoading(true);
    try {
      const res = await fetch("/api/viva/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
          topicTitle: vivaTopicTitle || topics[0]?.title || "Course topic",
          history: prevTurns,
          studentReply: reply,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.examinerPrompt) {
        throw new Error(data.error || "Could not evaluate your viva response.");
      }
      setVivaTurns([...nextHistory, { role: "examiner", text: data.examinerPrompt }]);
      setVivaDepthScore(data.depthScore ?? null);
      setVivaComplete(Boolean(data.isComplete));
    } catch (err) {
      setVivaTurns(prevTurns);
      setVivaReply(reply);
      setError(err instanceof Error ? err.message : "Could not evaluate your viva response.");
    } finally {
      setVivaLoading(false);
    }
  };

  const applyEvaluationToWorkspace = (evaluation: QuizEvaluationResponse, data: any) => {
    setResult(evaluation);

    const blindSpotTopicIds = new Set(
      evaluation.answers.filter((a) => a.isBlindSpot).map((a) => a.topicId)
    );

    const blindSpotByTopic = new Map(
      evaluation.answers
        .filter((a) => a.isBlindSpot)
        .map((answer) => {
          const question =
            questions.find((q) => q.id === answer.questionId) ||
            SAFE_QUIZ_QUESTIONS.find((q) => q.id === answer.questionId);
          const topic = topics.find((t) => t.id === answer.topicId);
          const citation = answer.citation;
          return [
            answer.topicId,
            {
              topicId: answer.topicId,
              topicTitle: topic?.title || "Assessed topic",
              questionId: answer.questionId,
              questionText: question?.question_text || "Diagnostic question",
              studentResponse: responses[answer.questionId] || "",
              correctAnswer: answer.correctAnswer,
              confidence: answer.confidence,
              evidenceQuote: citation?.quote || answer.explanation || "",
              citation,
              remedyAction: citation
                ? `Review ${citation.documentName} pp. ${citation.pageStart}–${citation.pageEnd} and retest this topic.`
                : "Review the cited source section and retest this topic.",
            },
          ] as const;
        })
    );

    const submissionTimestamp = new Date().toISOString();
    const recordedAnswers: RecordedAnswerEntry[] = evaluation.answers.map((answer) => {
      const topic = topics.find((t) => t.id === answer.topicId);
      return {
        id: `${evaluation.quizId}:${answer.questionId}:${submissionTimestamp}`,
        topicId: answer.topicId,
        topicTitle: topic?.title || "Assessed topic",
        questionId: answer.questionId,
        confidence: answer.confidence,
        score: answer.score,
        isCorrect: answer.isCorrect,
        isBlindSpot: answer.isBlindSpot,
        answeredAt: submissionTimestamp,
      };
    });

    applyAssessmentResults(
      Object.entries(evaluation.masteryDeltas).map(([topicId, delta]) => ({
        topicId,
        masteryScore: delta.current,
        classification: delta.classification,
        evidenceLevel: delta.evidenceLevel,
        totalAttempts: delta.totalAttempts,
        correctAttempts: delta.correctAttempts,
        isBlindSpot: blindSpotTopicIds.has(topicId),
        blindSpot: blindSpotByTopic.get(topicId),
      })),
      recordedAnswers
    );

    setPlanMessage(
      data?.planUpdated
        ? "Pending study tasks were reprioritized using your updated mastery."
        : "Your learning gaps and study plan now reflect this assessment."
    );
  };

  const submit = async (allowIncomplete = false) => {
    if (!allowIncomplete && !allAnswered) {
      setError("Answer every question and select a confidence level before submitting.");
      return;
    }

    setLoading(true);
    setError(null);
    setPlanMessage(null);

    try {
      const payload = {
        quizId: activeQuizId || (isDemo ? DEMO_QUIZ_ID : crypto.randomUUID()),
        workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
        quizSessionToken: activeQuizSessionToken,
        answers: questions.map((q) => ({
          questionId: q.id,
          response: responses[q.id] || "No response provided before time expired.",
          confidence: confidence[q.id] || "low",
          questionText: q.question_text,
          questionType: q.question_type,
          options: q.options,
          topicId: q.topic_id,
        })),
      };

      const res = await fetch("/api/quiz/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJsonResponse(res);
      if (!res.ok) {
        throw new Error(data.error || "Could not evaluate your submission.");
      }

      applyEvaluationToWorkspace(data as QuizEvaluationResponse, data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not evaluate your submission.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === "exam" && examSecondsLeft === 0 && !result && !loading && questions.length > 0) {
      submit(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examSecondsLeft, mode, result, loading, questions.length]);

  const activeModeInfo = MODES.find((m) => m.id === mode);

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title="Check your understanding"
          description="Answer questions grounded in your course materials. Rate how confident you are before results are revealed."
          action={
            <div className="flex flex-wrap items-center gap-2">
              {mode === "exam" && !result && (
                <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control bg-warm-soft border border-[#DEC8BD] text-warm text-xs font-medium tabular-nums">
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {Math.floor(examSecondsLeft / 60)}:{String(examSecondsLeft % 60).padStart(2, "0")}
                </span>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={generateDynamicQuizPreview}
                disabled={generatingQuiz}
              >
                {generatingQuiz ? "Generating..." : "Generate custom questions"}
              </Button>
            </div>
          }
        />
      </div>

      {/* Mode Selector */}
      <div className="space-y-2.5">
        <div
          role="tablist"
          aria-label="Assessment mode"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-control bg-surface-subtle border border-brandBorder"
        >
          {MODES.map((m) => (
            <button
              key={m.id}
              role="tab"
              type="button"
              aria-selected={mode === m.id}
              onClick={() => changeMode(m.id)}
              className={cn(
                "px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap",
                mode === m.id
                  ? "bg-surface text-brandText-primary shadow-subtle"
                  : "text-brandText-secondary hover:text-brandText-primary"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p className="text-xs text-brandText-secondary">{activeModeInfo?.description}</p>

          {topics.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {topics.some((t) => (t.blind_spot_count || 0) > 0 || t.classification === "weak") && (
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  disabled={generatingQuiz}
                  onClick={launchTrapDrill}
                  className="text-warm"
                >
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>Misconception drill</span>
                </Button>
              )}

              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => {
                  if (!feynmanTopicTitle && topics[0]?.title) setFeynmanTopicTitle(topics[0].title);
                  setFeynmanOpen((p) => !p);
                }}
              >
                <BookOpen className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{feynmanOpen ? "Hide teach-back" : "Teach-back check"}</span>
              </Button>

              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => {
                  const nextOpen = !vivaOpen;
                  setVivaOpen(nextOpen);
                  if (nextOpen && vivaTurns.length === 0) {
                    startVivaForTopic(vivaTopicTitle || topics[0]?.title || "Course topic");
                  }
                }}
              >
                <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{vivaOpen ? "Hide oral viva" : "Oral viva"}</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      {error && <InlineNotice variant="danger">{error}</InlineNotice>}

      {/* Oral Viva Panel */}
      {vivaOpen && topics.length > 0 && (
        <Card className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brandBorder pb-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium text-brandText-primary">Oral viva practice</h2>
                {vivaDepthScore !== null && (
                  <StatusBadge variant="info" label={`Depth ${Math.round(vivaDepthScore)}/100`} />
                )}
              </div>
              <p className="text-xs text-brandText-secondary">
                Answer follow-up probes on a topic. Press Enter to send your defense.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="viva-topic-select" className="sr-only">
                Oral viva topic
              </label>
              <select
                id="viva-topic-select"
                value={vivaTopicTitle || topics[0]?.title || ""}
                onChange={(e) => startVivaForTopic(e.target.value)}
                className="h-8 rounded-control border border-brandBorder bg-surface-subtle px-2 text-xs text-brandText-primary focus:border-accent focus:outline-none max-w-[200px]"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.title}>
                    {t.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setVivaOpen(false)}
                aria-label="Close oral viva panel"
                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:bg-surface-subtle"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>
          </div>

          <div className="space-y-2.5 max-h-64 overflow-y-auto text-xs" aria-live="polite">
            {vivaTurns.map((turn, idx) => (
              <div
                key={idx}
                className={cn(
                  "rounded-card p-3 border leading-relaxed",
                  turn.role === "examiner"
                    ? "bg-surface-subtle border-brandBorder text-brandText-primary"
                    : "bg-accent-soft/60 border-[#C8D6DE] text-brandText-primary ml-6"
                )}
              >
                <p className="text-[11px] font-medium text-accent mb-0.5">
                  {turn.role === "examiner" ? "Examiner" : "Your response"}
                </p>
                <p>{turn.text}</p>
              </div>
            ))}
            {vivaLoading && (
              <p className="text-xs text-brandText-muted">Preparing next question...</p>
            )}
          </div>

          {!vivaComplete && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitVivaDefense();
              }}
              className="flex items-center gap-2"
            >
              <label htmlFor="viva-defense-input" className="sr-only">
                Your oral viva defense
              </label>
              <input
                id="viva-defense-input"
                type="text"
                value={vivaReply}
                onChange={(e) => setVivaReply(e.target.value)}
                placeholder="Type your explanation and press Enter"
                className="flex-1 h-9 rounded-control border border-brandBorder bg-surface px-3 text-xs text-brandText-primary focus:border-accent focus:outline-none"
              />
              <Button type="submit" variant="primary" size="sm" disabled={vivaLoading || !vivaReply.trim()}>
                Send
              </Button>
            </form>
          )}
        </Card>
      )}

      {/* Feynman Teach-Back Panel */}
      {feynmanOpen && topics.length > 0 && (
        <Card className="space-y-4">
          <div className="flex items-center justify-between border-b border-brandBorder pb-3">
            <div>
              <h2 className="text-sm font-medium text-brandText-primary">
                Feynman teach-back check
              </h2>
              <p className="text-xs text-brandText-secondary mt-0.5">
                Explain a topic in your own words to compare your claims against indexed course passages.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFeynmanOpen(false)}
              aria-label="Close teach-back panel"
              className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:bg-surface-subtle"
            >
              <X className="h-4 w-4" strokeWidth={1.6} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="feynman-topic" className="block text-xs font-medium text-brandText-primary mb-1.5">
                Topic
              </label>
              <select
                id="feynman-topic"
                value={feynmanTopicTitle || topics[0]?.title || ""}
                onChange={(e) => setFeynmanTopicTitle(e.target.value)}
                className="w-full h-9 rounded-control border border-brandBorder bg-surface px-2.5 text-xs text-brandText-primary focus:border-accent focus:outline-none"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.title}>
                    {t.title} ({Math.round(t.current_mastery ?? 45)}%)
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="feynman-explanation" className="block text-xs font-medium text-brandText-primary mb-1.5">
                Your explanation
              </label>
              <textarea
                id="feynman-explanation"
                rows={3}
                value={feynmanExplanation}
                onChange={(e) => setFeynmanExplanation(e.target.value)}
                placeholder="Explain the core mechanism, edge cases, and why it works..."
                className="w-full rounded-control border border-brandBorder bg-surface p-3 text-xs text-brandText-primary focus:border-accent focus:outline-none leading-relaxed"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={feynmanLoading || feynmanExplanation.trim().length < 15}
              onClick={async () => {
                setFeynmanLoading(true);
                setError(null);
                try {
                  const res = await fetch("/api/feynman/evaluate", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      workspaceId: workspace?.id || DEMO_WORKSPACE_ID,
                      topicTitle: feynmanTopicTitle || topics[0]?.title || "Course topic",
                      explanation: feynmanExplanation,
                      topics,
                      documents,
                    }),
                  });
                  const data = await readJsonResponse(res);
                  if (!res.ok || !data.success) {
                    throw new Error(data.error || "Could not audit your explanation.");
                  }
                  setFeynmanResult(data);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Teach-back check failed.");
                } finally {
                  setFeynmanLoading(false);
                }
              }}
            >
              {feynmanLoading ? "Checking against notes..." : "Check explanation"}
            </Button>
          </div>

          {feynmanResult && (
            <div className="space-y-3 pt-3 border-t border-brandBorder text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-brandText-primary">{feynmanResult.summaryFeedback}</p>
                <StatusBadge variant="info" label={`Rigor ${Math.round(feynmanResult.rigorScore)}/100`} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-control border border-[#C3DCCF] bg-status-successSoft/60 p-3 space-y-1.5">
                  <p className="font-medium text-status-success">
                    Accurate ({feynmanResult.verifiedClaims?.length || 0})
                  </p>
                  {(feynmanResult.verifiedClaims || []).map((c: any, i: number) => (
                    <p key={i} className="text-brandText-primary leading-relaxed">
                      {c.claim} <span className="text-brandText-muted tabular-nums">({c.pageRange})</span>
                    </p>
                  ))}
                </div>

                <div className="rounded-control border border-[#E5D7B7] bg-status-warningSoft/60 p-3 space-y-1.5">
                  <p className="font-medium text-status-warning">
                    Missing details ({feynmanResult.omittedMechanisms?.length || 0})
                  </p>
                  {(feynmanResult.omittedMechanisms || []).map((o: any, i: number) => (
                    <p key={i} className="text-brandText-primary leading-relaxed">
                      <strong>{o.mechanism}:</strong> {o.whyItMatters}
                    </p>
                  ))}
                </div>

                <div className="rounded-control border border-[#E4C9C7] bg-status-dangerSoft/60 p-3 space-y-1.5">
                  <p className="font-medium text-status-danger">
                    Contradictions ({feynmanResult.contradictions?.length || 0})
                  </p>
                  {(feynmanResult.contradictions || []).length === 0 ? (
                    <p className="text-brandText-muted">No contradictions detected.</p>
                  ) : (
                    (feynmanResult.contradictions || []).map((x: any, i: number) => (
                      <p key={i} className="text-brandText-primary leading-relaxed">
                        <strong>{x.flawedStatement}</strong> — {x.correction}
                      </p>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Main Question Area or Results */}
      {!result ? (
        questions.length === 0 ? (
          topics.length === 0 ? (
            <EmptyState
              icon={Target}
              title="No topics to test yet"
              description="Diagnostic questions are generated from your course topics. Upload a syllabus or notes and extract topics first."
              action={
                <Link href="/materials">
                  <Button variant="primary" tabIndex={-1}>Go to course materials</Button>
                </Link>
              }
            />
          ) : (
            <EmptyState
              icon={Target}
              title="No active assessment"
              description="Generate questions from your indexed course materials to start a diagnostic check."
              action={
                <Button variant="primary" disabled={generatingQuiz} onClick={generateDynamicQuizPreview}>
                  {generatingQuiz ? "Generating..." : "Generate diagnostic questions"}
                </Button>
              }
            />
          )
        ) : (
          <div className="space-y-4">
            <Card className="space-y-6">
              {/* Question Header & Progress */}
              <div className="space-y-3 pb-4 border-b border-brandBorder">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-accent tabular-nums">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                  <span className="text-brandText-muted">
                    {activeQuestion?.question_type === "mcq" ? "Multiple choice" : "Short answer"}
                  </span>
                </div>

                <ProgressBar
                  value={currentIndex + 1}
                  max={questions.length}
                  label={`Question ${currentIndex + 1} of ${questions.length}`}
                />

                <div className="flex items-center gap-2 text-xs text-brandText-secondary pt-0.5">
                  <BookOpen className="h-3.5 w-3.5 text-brandText-muted shrink-0" strokeWidth={1.6} />
                  <span className="font-medium text-brandText-primary">{topicTitle}</span>
                </div>
              </div>

              {/* Question Prompt */}
              <h2 className="text-base sm:text-lg font-medium leading-relaxed text-brandText-primary">
                {activeQuestion?.question_text}
              </h2>

              {/* Answer Options or Short Answer Field */}
              <div className="space-y-2.5" role={activeQuestion?.question_type === "mcq" ? "radiogroup" : undefined}>
                {activeQuestion?.question_type === "mcq" && activeQuestion.options ? (
                  activeQuestion.options.map((opt) => {
                    const isSelected = responses[activeQuestion.id] === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() =>
                          setResponses((prev) => ({ ...prev, [activeQuestion.id]: opt.id }))
                        }
                        className={cn(
                          "w-full flex items-start gap-3.5 rounded-card border p-4 text-left text-sm transition-colors",
                          isSelected
                            ? "border-accent bg-accent-soft/60 text-brandText-primary ring-1 ring-accent"
                            : "border-brandBorder bg-surface text-brandText-primary hover:bg-surface-subtle hover:border-brandBorder-strong"
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs font-medium",
                            isSelected
                              ? "border-accent bg-accent text-white"
                              : "border-brandBorder-strong bg-surface text-brandText-secondary"
                          )}
                        >
                          {opt.id}
                        </span>
                        <span className="leading-relaxed">{opt.text}</span>
                      </button>
                    );
                  })
                ) : activeQuestion ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="short-answer-input"
                      className="block text-xs font-medium text-brandText-primary"
                    >
                      Your answer
                    </label>
                    <textarea
                      id="short-answer-input"
                      value={responses[activeQuestion.id] || ""}
                      onChange={(e) =>
                        setResponses((prev) => ({ ...prev, [activeQuestion.id]: e.target.value }))
                      }
                      rows={5}
                      placeholder="Explain the concept in your own words. Responses are graded against key points from your course material."
                      className="w-full rounded-card border border-brandBorder bg-surface p-3.5 text-sm text-brandText-primary placeholder:text-brandText-muted focus:border-accent focus:outline-none leading-relaxed"
                    />
                  </div>
                ) : null}
              </div>

              {/* Decoupled Confidence Capture */}
              <div className="rounded-card border border-brandBorder bg-surface-subtle/60 p-4 space-y-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-medium text-brandText-primary">
                    <Brain className="h-4 w-4 text-accent" strokeWidth={1.6} />
                    <span>Rate your confidence before seeing the result</span>
                  </div>
                  <p className="text-xs text-brandText-secondary">
                    Separating certainty from correctness highlights high-confidence mistakes.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Confidence level">
                  {CONFIDENCE_OPTIONS.map((c) => {
                    const isSelected = activeConfidence === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() =>
                          activeQuestion &&
                          setConfidence((prev) => ({ ...prev, [activeQuestion.id]: c.id }))
                        }
                        className={cn(
                          "px-3.5 py-2.5 rounded-control border text-left transition-colors",
                          isSelected
                            ? "border-accent bg-accent text-white"
                            : "border-brandBorder bg-surface text-brandText-primary hover:bg-surface-subtle hover:border-brandBorder-strong"
                        )}
                      >
                        <div className="text-xs font-medium">{c.label}</div>
                        <div className={cn("text-[11px] mt-0.5", isSelected ? "text-white/85" : "text-brandText-muted")}>
                          {c.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stepper Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-brandBorder pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                >
                  Previous
                </Button>

                <span className="text-xs text-brandText-muted tabular-nums">
                  {answeredCount} of {questions.length} ready
                </span>

                {currentIndex < questions.length - 1 ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                  >
                    <span>Next question</span>
                    <ChevronRight className="h-4 w-4" strokeWidth={1.6} />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => submit(false)}
                    disabled={loading || !allAnswered}
                  >
                    <span>{loading ? "Evaluating..." : "Submit assessment"}</span>
                  </Button>
                )}
              </div>
            </Card>

            {/* Quiet disclosure */}
            <div className="rounded-card border border-brandBorder bg-surface px-4 py-3">
              <button
                type="button"
                aria-expanded={showHowItWorks}
                onClick={() => setShowHowItWorks((prev) => !prev)}
                className="w-full flex items-center justify-between text-xs text-brandText-secondary hover:text-brandText-primary"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <HelpCircle className="h-3.5 w-3.5 text-brandText-muted" strokeWidth={1.6} />
                  How this assessment works
                </span>
                <span>{showHowItWorks ? "Hide" : "Show"}</span>
              </button>
              {showHowItWorks && (
                <div className="mt-3 pt-3 border-t border-brandBorder text-xs text-brandText-secondary space-y-1.5 leading-relaxed">
                  <p>Answer keys and grading rubrics remain on the server until you submit all responses and confidence ratings.</p>
                  <p>Multiple-choice items are graded deterministically. Short answers are evaluated against weighted rubric points from your indexed notes.</p>
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        /* Evaluation Results */
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="p-5">
              <p className="text-xs text-brandText-muted">Score</p>
              <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                <span className="text-3xl font-medium text-brandText-primary">
                  {result.percentage.toFixed(0)}%
                </span>
                <span className="text-xs text-brandText-muted">
                  {result.totalScore.toFixed(1)} of {result.maxPossibleScore}
                </span>
              </div>
            </Card>

            <Card className="p-5">
              <p className="text-xs text-brandText-muted">High-confidence mistakes</p>
              <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                <span
                  className={cn(
                    "text-3xl font-medium",
                    result.newBlindSpotsCount > 0 ? "text-warm" : "text-status-success"
                  )}
                >
                  {result.newBlindSpotsCount}
                </span>
                <span className="text-xs text-brandText-muted">flagged</span>
              </div>
            </Card>

            <Card className="p-5">
              <p className="text-xs text-brandText-muted">Study plan</p>
              <p className="mt-2 text-sm font-medium text-brandText-primary">Updated</p>
              <p className="text-xs text-brandText-secondary mt-0.5 leading-snug">
                {planMessage || "Mastery scores updated across assessed topics."}
              </p>
            </Card>
          </div>

          <div className="space-y-4">
            {result.answers.map((answer) => {
              const question =
                questions.find((q) => q.id === answer.questionId) ||
                SAFE_QUIZ_QUESTIONS.find((q) => q.id === answer.questionId);
              const answerTopic = topics.find((t) => t.id === answer.topicId);
              return (
                <Card key={answer.questionId} className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-brandBorder">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {answer.isCorrect ? (
                        <CheckCircle2 className="h-5 w-5 text-status-success shrink-0 mt-0.5" strokeWidth={1.75} />
                      ) : (
                        <XCircle className="h-5 w-5 text-status-danger shrink-0 mt-0.5" strokeWidth={1.75} />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs text-accent font-medium">{answerTopic?.title || "Topic"}</p>
                        <h3 className="mt-0.5 text-sm font-medium text-brandText-primary leading-relaxed">
                          {question?.question_text}
                        </h3>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {answer.isBlindSpot && <StatusBadge variant="warm" label="High-confidence mistake" />}
                      {answer.isUncertainSuccess && (
                        <StatusBadge variant="info" label="Low-confidence correct" />
                      )}
                      <span className="text-xs font-medium tabular-nums px-2 py-0.5 rounded bg-surface-subtle border border-brandBorder">
                        {Math.round(answer.score * 100)}%
                      </span>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-control border border-brandBorder bg-surface-subtle/60 p-3 space-y-1">
                      <p className="font-medium text-brandText-muted">Your answer ({answer.confidence} confidence)</p>
                      <p className="text-brandText-primary leading-relaxed">
                        {responses[answer.questionId] || "(No response)"}
                      </p>
                    </div>
                    <div className="rounded-control border border-brandBorder bg-surface-subtle/60 p-3 space-y-1">
                      <p className="font-medium text-accent">Reference answer</p>
                      <p className="text-brandText-primary leading-relaxed">{answer.correctAnswer}</p>
                    </div>
                  </div>

                  {answer.rubricEvaluation && answer.rubricEvaluation.length > 0 && (
                    <div className="space-y-1.5">
                      {answer.rubricEvaluation.map((r) => (
                        <div
                          key={r.keypoint}
                          className="flex items-start justify-between gap-3 rounded-control border border-brandBorder p-2.5 text-xs"
                        >
                          <div className="space-y-0.5">
                            <p className="font-medium text-brandText-primary">{r.keypoint}</p>
                            <p className="text-brandText-secondary">{r.rationale}</p>
                          </div>
                          <StatusBadge
                            variant={
                              r.status === "met"
                                ? "success"
                                : r.status === "partially_met"
                                ? "warning"
                                : "danger"
                            }
                            label={r.status.replace(/_/g, " ")}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="text-xs leading-relaxed text-brandText-secondary">{answer.feedback}</p>

                  <CitationBadge
                    documentName={answer.citation.documentName}
                    pageStart={answer.citation.pageStart}
                    pageEnd={answer.citation.pageEnd}
                    sectionHeading={answer.citation.sectionHeading}
                    quote={answer.citation.quote}
                    isQuoteVerified={answer.citation.isQuoteVerified}
                  />

                  <div className="flex justify-end">
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() => openCopilot({ id: answer.topicId, title: answerTopic?.title })}
                    >
                      <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span>Ask assistant about this question</span>
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
            <Button variant="secondary" onClick={reset}>
              <RotateCcw className="h-4 w-4" strokeWidth={1.6} />
              <span>Take another assessment</span>
            </Button>

            <div className="flex items-center gap-2">
              <Link href="/gap-report">
                <Button variant="secondary">View learning gaps</Button>
              </Link>
              <Link href="/planner">
                <Button variant="primary">
                  <span>Open study plan</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Custom Generated Questions Modal */}
      {showGeneratorModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brandText-primary/30 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="generated-preview-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGeneratorModal(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-panel border border-brandBorder bg-surface p-6 shadow-dialog space-y-4">
            <div className="flex items-center justify-between border-b border-brandBorder pb-3">
              <h2 id="generated-preview-title" className="text-base font-medium text-brandText-primary">
                Preview generated questions
              </h2>
              <button
                type="button"
                onClick={() => setShowGeneratorModal(false)}
                aria-label="Close generated questions preview"
                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:bg-surface-subtle"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <p className="text-xs text-brandText-secondary">
              Answer keys remain hidden on the server until you submit the assessment.
            </p>

            <div className="space-y-3">
              {generatedQuestions && generatedQuestions.length > 0 ? (
                generatedQuestions.map((q, idx) => (
                  <div
                    key={q.id || idx}
                    className="rounded-card border border-brandBorder bg-surface-subtle/50 p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 text-brandText-muted">
                      <span className="font-medium text-accent">
                        Question {idx + 1} · {q.topicTitle || "Course topic"}
                      </span>
                      <span className="tabular-nums">
                        {q.questionType === "mcq" ? "Multiple choice" : "Short answer"}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-brandText-primary leading-relaxed">
                      {q.questionText}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-brandText-muted py-6 text-center">No questions generated.</p>
              )}
            </div>

            <div className="pt-3 border-t border-brandBorder flex items-center justify-between gap-3">
              <Button variant="secondary" size="sm" onClick={() => setShowGeneratorModal(false)}>
                Close
              </Button>
              {generatedQuestions && generatedQuestions.length > 0 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const mapped: SafeQuestion[] = generatedQuestions.map((g) => ({
                      id: g.id,
                      topic_id: g.topicId,
                      question_type: g.questionType,
                      question_text: g.questionText,
                      options: g.options,
                    }));
                    setActiveCustomQuestions(mapped);
                    reset();
                    setShowGeneratorModal(false);
                  }}
                >
                  <span>Start this assessment</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DiagnosticPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto py-12 text-center text-sm text-brandText-muted">
          Loading diagnostic lab...
        </div>
      }
    >
      <DiagnosticContent />
    </Suspense>
  );
}
