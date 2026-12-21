"use client";

// ==============================================================================
// GapLens AI — Client Workspace & Session Context
// Manages active student profile, workspace selection, 1-Click Judge Demo state,
// daily study time budget, and interactive task completion persistence.
// ==============================================================================

import React, { createContext, useContext, useState, useEffect } from "react";
import {
  DEMO_PROFILE,
  DEMO_WORKSPACE,
  DEMO_DOCUMENTS,
  DEMO_TOPICS,
  DEMO_PREREQUISITES,
  DEMO_REVISION_SCHEDULE,
} from "@/lib/demo/os-cs301-fixture";
import type {
  ProfileRow,
  WorkspaceRow,
  DocumentRow,
  TopicRow,
  TopicPrerequisiteRow,
  MasteryClassification,
  EvidenceStrength,
} from "@/types/database";
import type { AssessmentTopicResult, GapReportData, RecordedAnswerEntry } from "@/types/assessment";
export type { AssessmentTopicResult } from "@/types/assessment";
import { CLIENT_DEMO_GAP_REPORT } from "@/lib/demo/client-gap-report";
import type { RevisionPlanOverview, TopicPriorityFactors } from "@/types/planner";
import { rankTopicsByPriority } from "@/lib/algorithms/priority";
import { generateRevisionPlan, updatePlanAfterRetest } from "@/lib/algorithms/scheduler";
import { mergeAssessmentIntoGapReport } from "@/lib/algorithms/gap-report-update";
import { supabase } from "@/lib/supabase/client";
import { readJsonResponse } from "@/lib/http";
import { flushStudyHubBeforeSignOut } from "@/lib/study-hub/sign-out";

export interface CopilotTopicContext {
  id?: string;
  title?: string;
}

interface WorkspaceContextType {
  profile: ProfileRow;
  workspace: WorkspaceRow;
  workspaces: WorkspaceRow[];
  isLoggedIn: boolean;
  isDemo: boolean;
  isHydrating: boolean;
  documents: DocumentRow[];
  topics: TopicRow[];
  prerequisites: TopicPrerequisiteRow[];
  gapReport: GapReportData;
  revisionSchedule: RevisionPlanOverview;
  dailyMinutes: number;
  completedTaskIds: string[];
  retestedTopicScores: Record<string, number>;
  storedAssessmentResults: AssessmentTopicResult[];
  storedAnswerHistory: RecordedAnswerEntry[];
  copilotOpen: boolean;
  copilotTopic: CopilotTopicContext | null;
  openCopilot: (topic?: CopilotTopicContext) => void;
  closeCopilot: () => void;
  loginAsDemo: () => void;
  loginCustom: (email: string, name?: string) => Promise<void>;
  logout: () => void;
  setWorkspaceTopics: (topics: TopicRow[]) => void;
  setWorkspaceDocuments: (docs: DocumentRow[]) => void;
  setWorkspacePrerequisites: (prereqs: TopicPrerequisiteRow[]) => void;
  setDailyMinutes: (mins: number) => void;
  toggleTaskCompletion: (taskId: string) => void;
  triggerRetestTopic: (topicId: string, simulatedScore: number) => void;
  applyAssessmentResults: (results: AssessmentTopicResult[], newAnswers?: RecordedAnswerEntry[]) => void;
  regenerateSchedule: (minutes: number) => RevisionPlanOverview;
  setRevisionSchedule: React.Dispatch<React.SetStateAction<RevisionPlanOverview>>;
  updateWorkspaceSettings: (settings: { title?: string; examDate?: string | null; dailyStudyMinutes?: number }) => Promise<void>;
  createWorkspace: (params: { title: string; examDate?: string | null; dailyStudyMinutes?: number }) => Promise<WorkspaceRow | null>;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  resetToDemo: () => void;
}

/**
 * Deterministically reconstructs topics, gap report, and revision schedule
 * from base demo fixtures plus historical assessment results.
 * Pure function: immune to hydration mismatch and prevents delta duplication on repeated refreshes.
 */
export function reconstructStateFromResults(params: {
  baseTopics: TopicRow[];
  baseGapReport: GapReportData;
  baseSchedule: RevisionPlanOverview;
  results: AssessmentTopicResult[];
  completedTaskIds: string[];
  dailyMinutes?: number;
  prerequisites?: TopicPrerequisiteRow[];
  answerHistory?: RecordedAnswerEntry[];
}): {
  nextTopics: TopicRow[];
  nextGapReport: GapReportData;
  nextSchedule: RevisionPlanOverview;
} {
  const {
    baseTopics,
    baseGapReport,
    baseSchedule,
    results,
    completedTaskIds,
    dailyMinutes,
    prerequisites,
    answerHistory,
  } = params;
  if (!results || results.length === 0) {
    return { nextTopics: baseTopics, nextGapReport: baseGapReport, nextSchedule: baseSchedule };
  }

  const resultMap = new Map(results.map((r) => [r.topicId, r]));

  const nextTopics = baseTopics.map((t) => {
    const result = resultMap.get(t.id);
    if (!result) return t;
    return {
      ...t,
      current_mastery: result.masteryScore,
      classification: result.classification ?? (result.masteryScore >= 80 ? "strong" : result.masteryScore >= 55 ? "medium" : "weak"),
      evidence_level: result.evidenceLevel ?? t.evidence_level,
      total_attempts: result.totalAttempts ?? ((t.total_attempts || 0) + 1),
      correct_attempts:
        result.correctAttempts ??
        ((result.masteryScore >= 70 ? 1 : 0) + (t.correct_attempts || 0)),
      blind_spot_count: (t.blind_spot_count || 0) + (result.isBlindSpot ? 1 : 0),
    };
  });

  const nextGapReport = mergeAssessmentIntoGapReport(baseGapReport, results, answerHistory);

  const activePrereqs = prerequisites || DEMO_PREREQUISITES;
  const dependentCounts = new Map<string, number>();
  for (const p of activePrereqs) {
    dependentCounts.set(
      p.prerequisite_topic_id,
      (dependentCounts.get(p.prerequisite_topic_id) || 0) + 1
    );
  }

  const prioritized = rankTopicsByPriority(
    nextTopics.map((t) => ({
      topicId: t.id,
      topicTitle: t.title,
      masteryScore: t.current_mastery ?? 45,
      examWeight: t.exam_weight ?? 0,
      blindSpotCount: t.blind_spot_count ?? 0,
      totalAttempts: t.total_attempts ?? 0,
      downstreamDependentsCount: dependentCounts.get(t.id) || 0,
      totalTopicsCount: nextTopics.length,
    }))
  );

  const metadata = new Map(
    nextTopics.map((t) => [
      t.id,
      {
        sourceChunkId: t.source_chunk_id,
        citationReference: t.unit_module ? `${t.unit_module}: ${t.title}` : t.title,
      },
    ])
  );

  const targetMinutes = dailyMinutes ?? baseSchedule.dailyMinutes;
  const withHistory: RevisionPlanOverview = {
    ...baseSchedule,
    dailyMinutes: targetMinutes,
    days: baseSchedule.days.map((day) => ({
      ...day,
      tasks: day.tasks.map((task) =>
        completedTaskIds.includes(task.id) ? { ...task, status: "completed" as const } : task
      ),
    })),
  };

  const nextSchedule = updatePlanAfterRetest({
    existingPlan: withHistory,
    prioritizedTopics: prioritized,
    topicMetadataMap: metadata,
  });

  return { nextTopics, nextGapReport, nextSchedule };
}

function createEmptyGapReport(workspace: WorkspaceRow): GapReportData {
  return {
    workspaceId: workspace.id,
    workspaceTitle: workspace.title,
    examDate: workspace.exam_date,
    daysRemaining: null,
    readiness: {
      readinessScore: 0,
      assessedTopicsCount: 0,
      totalTopicsCount: 0,
      coveragePercentage: 0,
      averageMastery: 0,
      isDataSufficient: false,
      insufficiencyReason:
        "Not enough assessment data. Upload course material and complete a diagnostic to calibrate readiness.",
    },
    blindSpots: {
      totalBlindSpots: 0,
      highRiskTopics: [],
      items: [],
    },
    topics: [],
    urgentActions: [],
    generatedAt: new Date().toISOString(),
  };
}

function createEmptySchedule(workspace: WorkspaceRow): RevisionPlanOverview {
  return {
    id: crypto.randomUUID(),
    workspaceId: workspace.id,
    version: 1,
    examDate: workspace.exam_date,
    dailyMinutes: workspace.daily_study_minutes,
    totalDays: 0,
    totalAllocatedMinutes: 0,
    totalAvailableMinutes: 0,
    completedMinutes: 0,
    isActive: true,
    days: [],
    deferredTasksCount: 0,
  };
}

function clearClientWorkspaceStorage() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("gaplens_auth_state");
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("gaplens_ws_")) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<ProfileRow>(DEMO_PROFILE);
  const [workspace, setWorkspace] = useState<WorkspaceRow>(DEMO_WORKSPACE);
  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([DEMO_WORKSPACE]);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [isDemo, setIsDemo] = useState<boolean>(false);
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [copilotOpen, setCopilotOpen] = useState<boolean>(false);
  const [copilotTopic, setCopilotTopic] = useState<CopilotTopicContext | null>(null);
  const [dailyMinutes, setDailyMinutesState] = useState<number>(60);
  const [completedTaskIds, setCompletedTaskIds] = useState<string[]>([]);
  const [retestedTopicScores, setRetestedTopicScores] = useState<Record<string, number>>({});
  const [storedAssessmentResults, setStoredAssessmentResults] = useState<AssessmentTopicResult[]>([]);
  const [storedAnswerHistory, setStoredAnswerHistory] = useState<RecordedAnswerEntry[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>(DEMO_DOCUMENTS);
  const [topics, setTopics] = useState<TopicRow[]>(DEMO_TOPICS);
  const [prerequisites, setPrerequisites] = useState<TopicPrerequisiteRow[]>(DEMO_PREREQUISITES);
  const [gapReport, setGapReport] = useState<GapReportData>(CLIENT_DEMO_GAP_REPORT);
  const [revisionSchedule, setRevisionSchedule] = useState<RevisionPlanOverview>(DEMO_REVISION_SCHEDULE);

  const openCopilot = (topic?: CopilotTopicContext) => {
    setCopilotTopic(topic ?? null);
    setCopilotOpen(true);
  };

  const closeCopilot = () => {
    setCopilotOpen(false);
  };

  const hydrateWorkspaceFromSupabase = (workspaceId: string) => {
    fetch(`/api/gap-report?workspaceId=${encodeURIComponent(workspaceId)}`)
      .then((r) => readJsonResponse(r))
      .then((d) => {
        if (d && !d.error && Array.isArray(d.topics)) {
          setGapReport(d as GapReportData);
        }
      })
      .catch(() => undefined);

    supabase
      .from("documents")
      .select("*")
      .eq("workspace_id", workspaceId)
      .then(({ data, error }) => {
        if (!error && Array.isArray(data)) setDocuments(data as DocumentRow[]);
      });

    supabase
      .from("topics")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("order_index", { ascending: true })
      .then(({ data, error }) => {
        if (!error && Array.isArray(data)) setTopics(data as TopicRow[]);
      });

    supabase
      .from("topic_prerequisites")
      .select("*")
      .eq("workspace_id", workspaceId)
      .then(({ data, error }) => {
        if (!error && Array.isArray(data)) setPrerequisites(data as TopicPrerequisiteRow[]);
      });

    supabase
      .from("revision_plans")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data: rawPlanRow, error: planErr }) => {
        const planRow = rawPlanRow as any;
        if (planErr || !planRow) return;
        supabase
          .from("revision_tasks")
          .select("*")
          .eq("plan_id", planRow.id)
          .order("day_number", { ascending: true })
          .order("task_order", { ascending: true })
          .then(({ data: rawTaskRows, error: taskErr }) => {
            const taskRows = rawTaskRows as any[] | null;
            if (taskErr || !taskRows) return;
            const dayMap = new Map<number, any[]>();
            const completedIds: string[] = [];
            let completedMinutes = 0;

            for (const t of taskRows) {
              if (t.status === "completed") {
                completedIds.push(t.id);
                completedMinutes += t.allocated_minutes || 0;
              }
              const list = dayMap.get(t.day_number) || [];
              list.push({
                id: t.id,
                planId: t.plan_id,
                topicId: t.topic_id,
                topicTitle: (t.title || "").includes(": ")
                  ? (t.title || "").slice((t.title || "").indexOf(": ") + 2).trim()
                  : t.title,
                dayNumber: t.day_number,
                taskOrder: t.task_order,
                taskType: t.task_type,
                title: t.title,
                description: t.description || "",
                allocatedMinutes: t.allocated_minutes,
                priorityScore: t.priority_score,
                status: t.status,
                sourceChunkId: t.source_chunk_id,
                citationReference: t.citation_reference,
                completedAt: t.completed_at,
              });
              dayMap.set(t.day_number, list);
            }

            const days = Array.from(dayMap.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([dayNumber, dayTasks]) => ({
                dayNumber,
                date: "",
                availableMinutes: planRow.daily_minutes,
                allocatedMinutes: dayTasks.reduce((s, dt) => s + (dt.allocatedMinutes || 0), 0),
                tasks: dayTasks,
              }));

            if (days.length > 0) {
              setRevisionSchedule({
                id: planRow.id,
                workspaceId: planRow.workspace_id,
                version: planRow.version,
                examDate: planRow.exam_date,
                dailyMinutes: planRow.daily_minutes,
                totalDays: planRow.total_days,
                totalAllocatedMinutes: planRow.total_allocated_minutes,
                totalAvailableMinutes: planRow.total_days * planRow.daily_minutes,
                completedMinutes,
                isActive: planRow.is_active,
                days,
                deferredTasksCount: 0,
              });
              setDailyMinutesState(planRow.daily_minutes);
              if (completedIds.length > 0) setCompletedTaskIds(completedIds);
            }
          });
      });
  };

  // Restore state from localStorage, Supabase session, or explicit demo cookie
  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      if (typeof window === "undefined") {
        if (!cancelled) setIsHydrating(false);
        return;
      }

      try {
        const hasDemoCookie = document.cookie
          .split(";")
          .some((c) => c.trim() === "gaplens_demo_session=true");
        const storedAuth = localStorage.getItem("gaplens_auth_state");

        if (storedAuth) {
          const parsed = JSON.parse(storedAuth);
          const restoredLoggedIn = Boolean(parsed.isLoggedIn);
          const restoredIsDemo = Boolean(parsed.isDemo);
          const restoredWorkspace: WorkspaceRow = parsed.workspace || DEMO_WORKSPACE;

          if (!restoredLoggedIn) {
            if (!cancelled) {
              setIsLoggedIn(false);
              setIsDemo(false);
            }
            return;
          }

          setIsLoggedIn(true);
          setIsDemo(restoredIsDemo);
          if (parsed.profile) setProfile(parsed.profile);
          setWorkspace(restoredWorkspace);
          if (Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0) {
            setWorkspaces(parsed.workspaces);
          } else {
            setWorkspaces([restoredWorkspace]);
          }

          if (!restoredIsDemo) {
            if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
              try {
                const { data: userData } = await supabase.auth.getUser();
                const liveUser = userData?.user ?? null;
                if (!liveUser || (parsed.profile?.id && liveUser.id !== parsed.profile.id)) {
                  clearClientWorkspaceStorage();
                  if (!cancelled) {
                    setIsLoggedIn(false);
                    setIsDemo(false);
                    setDocuments([]);
                    setTopics([]);
                    setPrerequisites([]);
                    setWorkspaces([]);
                    setCompletedTaskIds([]);
                    setRetestedTopicScores({});
                    setStoredAssessmentResults([]);
                    setStoredAnswerHistory([]);
                  }
                  if (liveUser && !cancelled) {
                    const res = await fetch("/api/auth/provision", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        fullName: liveUser.user_metadata?.full_name || liveUser.email?.split("@")[0],
                      }),
                    });
                    const provisionData = await readJsonResponse(res);
                    if (res.ok && provisionData.success && provisionData.workspace) {
                      const ws: WorkspaceRow = provisionData.workspace;
                      const allWs: WorkspaceRow[] =
                        Array.isArray(provisionData.workspaces) && provisionData.workspaces.length > 0
                          ? provisionData.workspaces
                          : [ws];
                      setProfile(provisionData.profile);
                      setWorkspace(ws);
                      setWorkspaces(allWs);
                      setDocuments(provisionData.documents || []);
                      setTopics(provisionData.topics || []);
                      setPrerequisites(provisionData.prerequisites || []);
                      setGapReport(createEmptyGapReport(ws));
                      setRevisionSchedule(createEmptySchedule(ws));
                      setIsLoggedIn(true);
                      setIsDemo(false);
                      hydrateWorkspaceFromSupabase(ws.id);
                    }
                  }
                  return;
                }
              } catch {
                // Network error checking session; fall back to local view cautiously
              }
            }

            fetch("/api/workspaces")
              .then((r) => readJsonResponse(r))
              .then((d) => {
                if (d?.success && Array.isArray(d.workspaces) && d.workspaces.length > 0) {
                  setWorkspaces(d.workspaces);
                }
              })
              .catch(() => undefined);

            const restoredDocs: DocumentRow[] = Array.isArray(parsed.documents) ? parsed.documents : [];
            const restoredTopics: TopicRow[] = Array.isArray(parsed.topics) ? parsed.topics : [];
            const restoredPrereqs: TopicPrerequisiteRow[] = Array.isArray(parsed.prerequisites) ? parsed.prerequisites : [];

            setDocuments(restoredDocs);
            setTopics(restoredTopics);
            setPrerequisites(restoredPrereqs);
            if (parsed.gapReport) setGapReport(parsed.gapReport);
            else setGapReport(createEmptyGapReport(restoredWorkspace));

            if (parsed.revisionSchedule) setRevisionSchedule(parsed.revisionSchedule);
            else setRevisionSchedule(createEmptySchedule(restoredWorkspace));

            hydrateWorkspaceFromSupabase(restoredWorkspace.id);
          }

          if (parsed.dailyMinutes) setDailyMinutesState(parsed.dailyMinutes);
          const restoredTasks: string[] = Array.isArray(parsed.completedTasks) ? parsed.completedTasks : [];
          setCompletedTaskIds(restoredTasks);

          if (parsed.retestedTopicScores && typeof parsed.retestedTopicScores === "object") {
            setRetestedTopicScores(parsed.retestedTopicScores);
          }

          let resultsToApply: AssessmentTopicResult[] = Array.isArray(parsed.storedAssessmentResults)
            ? parsed.storedAssessmentResults
            : [];

          if (resultsToApply.length === 0 && parsed.retestedTopicScores && typeof parsed.retestedTopicScores === "object") {
            resultsToApply = Object.entries(parsed.retestedTopicScores).map(([topicId, score]) => {
              const numScore = typeof score === "number" ? score : Number(score);
              return {
                topicId,
                masteryScore: numScore,
                classification: numScore >= 80 ? "strong" : numScore >= 55 ? "medium" : "weak",
              };
            });
          }

          const restoredAnswerHistory: RecordedAnswerEntry[] = Array.isArray(parsed.storedAnswerHistory)
            ? parsed.storedAnswerHistory
            : [];

          if (restoredIsDemo) {
            if (Array.isArray(parsed.documents) && parsed.documents.length > 0) {
              setDocuments(parsed.documents);
            }
            const demoPrereqs: TopicPrerequisiteRow[] =
              Array.isArray(parsed.prerequisites) && parsed.prerequisites.length > 0
                ? parsed.prerequisites
                : DEMO_PREREQUISITES;
            setPrerequisites(demoPrereqs);

            if (resultsToApply.length > 0) {
              const restored = reconstructStateFromResults({
                baseTopics: DEMO_TOPICS,
                baseGapReport: CLIENT_DEMO_GAP_REPORT,
                baseSchedule: DEMO_REVISION_SCHEDULE,
                results: resultsToApply,
                completedTaskIds: restoredTasks,
                dailyMinutes: parsed.dailyMinutes,
                prerequisites: demoPrereqs,
                answerHistory: restoredAnswerHistory,
              });
              setTopics(restored.nextTopics);
              setGapReport(restored.nextGapReport);
              setRevisionSchedule(
                parsed.revisionSchedule && Array.isArray(parsed.revisionSchedule.days)
                  ? parsed.revisionSchedule
                  : restored.nextSchedule
              );
            } else if (parsed.revisionSchedule && Array.isArray(parsed.revisionSchedule.days)) {
              setRevisionSchedule(parsed.revisionSchedule);
            }
          }

          if (resultsToApply.length > 0) {
            setStoredAssessmentResults(resultsToApply);
          }
          if (restoredAnswerHistory.length > 0) {
            setStoredAnswerHistory(restoredAnswerHistory);
          }
          return;
        }

        // No localStorage record: check for live Supabase session first
        if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
          try {
            const { data } = await supabase.auth.getUser();
            const user = data?.user;
            if (user && !cancelled) {
              const res = await fetch("/api/auth/provision", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fullName: user.user_metadata?.full_name || user.email?.split("@")[0],
                }),
              });
              const provisionData = await readJsonResponse(res);
              if (res.ok && provisionData.success && provisionData.workspace) {
                const ws: WorkspaceRow = provisionData.workspace;
                const emptyReport = createEmptyGapReport(ws);
                const emptySchedule = createEmptySchedule(ws);
                setProfile(provisionData.profile);
                setWorkspace(ws);
                setWorkspaces(
                  Array.isArray(provisionData.workspaces) && provisionData.workspaces.length > 0
                    ? provisionData.workspaces
                    : [ws]
                );
                setDocuments(provisionData.documents || []);
                setTopics(provisionData.topics || []);
                setPrerequisites(provisionData.prerequisites || []);
                setGapReport(emptyReport);
                setRevisionSchedule(emptySchedule);
                setIsLoggedIn(true);
                setIsDemo(false);
                hydrateWorkspaceFromSupabase(ws.id);
                return;
              }
            }
          } catch {
            // Fall through to cookie check
          }
        }

        if (hasDemoCookie && !cancelled) {
          setProfile(DEMO_PROFILE);
          setWorkspace(DEMO_WORKSPACE);
          setWorkspaces([DEMO_WORKSPACE]);
          setDocuments(DEMO_DOCUMENTS);
          setTopics(DEMO_TOPICS);
          setPrerequisites(DEMO_PREREQUISITES);
          setGapReport(CLIENT_DEMO_GAP_REPORT);
          setRevisionSchedule(DEMO_REVISION_SCHEDULE);
          setIsLoggedIn(true);
          setIsDemo(true);
        }
      } catch {
        if (!cancelled) {
          setIsLoggedIn(false);
          setIsDemo(false);
        }
      } finally {
        if (!cancelled) setIsHydrating(false);
      }
    };

    hydrate();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save changes to localStorage
  const saveState = (updates: Partial<{
    isLoggedIn: boolean;
    isDemo: boolean;
    profile: ProfileRow;
    workspace: WorkspaceRow;
    workspaces: WorkspaceRow[];
    dailyMinutes: number;
    completedTasks: string[];
    retestedTopicScores: Record<string, number>;
    storedAssessmentResults: AssessmentTopicResult[];
    storedAnswerHistory: RecordedAnswerEntry[];
    documents: DocumentRow[];
    topics: TopicRow[];
    prerequisites: TopicPrerequisiteRow[];
    gapReport: GapReportData;
    revisionSchedule: RevisionPlanOverview;
  }>) => {
    if (typeof window !== "undefined") {
      try {
        const nextIsDemo = updates.isDemo !== undefined ? updates.isDemo : isDemo;
        const current = {
          isLoggedIn,
          isDemo,
          profile,
          workspace,
          workspaces,
          dailyMinutes,
          completedTasks: completedTaskIds,
          retestedTopicScores,
          storedAssessmentResults,
          storedAnswerHistory,
          documents,
          topics: nextIsDemo ? [] : topics,
          prerequisites,
          gapReport: nextIsDemo ? undefined : gapReport,
          revisionSchedule,
          ...updates,
        };
        try {
          localStorage.setItem("gaplens_auth_state", JSON.stringify(current));
        } catch {
          // QuotaExceededError fallback: strip bulky extracted_text from documents so mastery/progress still persist
          const compactDocs = Array.isArray(current.documents)
            ? current.documents.map((d: any) => {
                const { extracted_text: _omitted, ...rest } = d || {};
                return rest;
              })
            : [];
          localStorage.setItem(
            "gaplens_auth_state",
            JSON.stringify({ ...current, documents: compactDocs })
          );
        }
      } catch {
        // Ignore storage errors
      }
    }
  };

  const loginAsDemo = () => {
    if (typeof document !== "undefined") {
      document.cookie = "gaplens_demo_session=true; path=/; max-age=86400; SameSite=Lax";
    }
    setProfile(DEMO_PROFILE);
    setWorkspace(DEMO_WORKSPACE);
    setWorkspaces([DEMO_WORKSPACE]);
    setIsLoggedIn(true);
    setIsDemo(true);
    setDailyMinutesState(60);
    setCompletedTaskIds([]);
    setRetestedTopicScores({});
    setStoredAssessmentResults([]);
    setStoredAnswerHistory([]);
    setDocuments(DEMO_DOCUMENTS);
    setTopics(DEMO_TOPICS);
    setPrerequisites(DEMO_PREREQUISITES);
    setGapReport(CLIENT_DEMO_GAP_REPORT);
    setRevisionSchedule(DEMO_REVISION_SCHEDULE);
    saveState({
      isLoggedIn: true,
      isDemo: true,
      profile: DEMO_PROFILE,
      workspace: DEMO_WORKSPACE,
      workspaces: [DEMO_WORKSPACE],
      dailyMinutes: 60,
      completedTasks: [],
      retestedTopicScores: {},
      storedAssessmentResults: [],
      storedAnswerHistory: [],
      documents: DEMO_DOCUMENTS,
      topics: [],
      prerequisites: DEMO_PREREQUISITES,
      revisionSchedule: DEMO_REVISION_SCHEDULE,
    });
  };

  const loginCustom = async (email: string, name?: string) => {
    let user: { id: string; email?: string } | null = null;
    try {
      const { data } = await supabase.auth.getUser();
      user = data?.user || null;
    } catch {
      user = null;
    }

    if (!user) {
      throw new Error(
        "Unable to establish authenticated user session. Please ensure Supabase is configured with valid credentials, or use the 1-click Demo workspace."
      );
    }

    // Call atomic server-side provisioning route
    const res = await fetch("/api/auth/provision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: name || email.split("@")[0] }),
    });

    const provisionData = await readJsonResponse(res);
    if (!res.ok || !provisionData.success) {
      throw new Error(provisionData.error || "Failed to provision workspace");
    }

    const customProfile: ProfileRow = provisionData.profile;
    const customWorkspace: WorkspaceRow = provisionData.workspace;
    const allWorkspaces: WorkspaceRow[] =
      Array.isArray(provisionData.workspaces) && provisionData.workspaces.length > 0
        ? provisionData.workspaces
        : [customWorkspace];
    const initialDocs: DocumentRow[] = provisionData.documents || [];
    const initialTopics: TopicRow[] = provisionData.topics || [];
    const initialPrereqs: TopicPrerequisiteRow[] = provisionData.prerequisites || [];

    // Clear stale per-workspace cache when switching authenticated accounts
    if (profile?.id && profile.id !== customProfile.id) {
      clearClientWorkspaceStorage();
    }

    const emptyReport = createEmptyGapReport(customWorkspace);
    const emptySchedule = createEmptySchedule(customWorkspace);

    setProfile(customProfile);
    setWorkspace(customWorkspace);
    setWorkspaces(allWorkspaces);
    setIsLoggedIn(true);
    setIsDemo(false);
    setCompletedTaskIds([]);
    setRetestedTopicScores({});
    setStoredAssessmentResults([]);
    setStoredAnswerHistory([]);
    setDocuments(initialDocs);
    setTopics(initialTopics);
    setPrerequisites(initialPrereqs);
    setGapReport(emptyReport);
    setRevisionSchedule(emptySchedule);

    saveState({
      isLoggedIn: true,
      isDemo: false,
      profile: customProfile,
      workspace: customWorkspace,
      workspaces: allWorkspaces,
      dailyMinutes: customWorkspace.daily_study_minutes,
      completedTasks: [],
      retestedTopicScores: {},
      storedAssessmentResults: [],
      storedAnswerHistory: [],
      documents: initialDocs,
      topics: initialTopics,
      prerequisites: initialPrereqs,
      gapReport: emptyReport,
      revisionSchedule: emptySchedule,
    });

    hydrateWorkspaceFromSupabase(customWorkspace.id);
  };

  const logout = async () => {
    // Upload Study Hub progress while the session is still valid; local copies
    // are removed only once the server confirmed it has them.
    if (isLoggedIn && !isDemo && profile?.id && profile.id !== DEMO_PROFILE.id) {
      try {
        await flushStudyHubBeforeSignOut(profile.id);
      } catch {
        // Never block sign-out; anything not uploaded stays on this device.
      }
    }
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignore network errors
    }
    if (typeof document !== "undefined") {
      document.cookie = "gaplens_demo_session=; path=/; max-age=0; SameSite=Lax";
    }
    clearClientWorkspaceStorage();
    setIsLoggedIn(false);
    setIsDemo(false);
    setDocuments([]);
    setTopics([]);
    setPrerequisites([]);
    setWorkspaces([]);
    setCompletedTaskIds([]);
    setRetestedTopicScores({});
    setStoredAssessmentResults([]);
    setStoredAnswerHistory([]);
  };

  const setDailyMinutes = (mins: number) => {
    const clamped = Math.max(15, Math.min(1440, mins));
    setDailyMinutesState(clamped);
    saveState({ dailyMinutes: clamped });
  };

  const updateWorkspaceSettings = async (settings: {
    title?: string;
    examDate?: string | null;
    dailyStudyMinutes?: number;
  }) => {
    const updated: WorkspaceRow = {
      ...workspace,
      title: settings.title ?? workspace.title,
      exam_date: settings.examDate !== undefined ? settings.examDate : workspace.exam_date,
      daily_study_minutes: settings.dailyStudyMinutes ?? workspace.daily_study_minutes,
      updated_at: new Date().toISOString(),
    };
    const previousWorkspace = workspace;
    const previousWorkspaces = workspaces;
    const previousMinutes = dailyMinutes;

    const nextWorkspaces = workspaces.some((w) => w.id === updated.id)
      ? workspaces.map((w) => (w.id === updated.id ? updated : w))
      : [updated, ...workspaces];

    setWorkspace(updated);
    setWorkspaces(nextWorkspaces);
    if (settings.dailyStudyMinutes) {
      setDailyMinutesState(settings.dailyStudyMinutes);
    }

    if (!isDemo && workspace?.id) {
      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: settings.title,
          examDate: settings.examDate,
          dailyStudyMinutes: settings.dailyStudyMinutes,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok) {
        setWorkspace(previousWorkspace);
        setWorkspaces(previousWorkspaces);
        setDailyMinutesState(previousMinutes);
        throw new Error(data.error || "Failed to save workspace settings.");
      }
    }

    saveState({
      workspace: updated,
      workspaces: nextWorkspaces,
      dailyMinutes: updated.daily_study_minutes,
    });
  };

  const toggleTaskCompletion = (taskId: string) => {
    const existingTask = revisionSchedule.days
      .flatMap((d) => d.tasks)
      .find((t) => t.id === taskId);
    const currentlyCompleted =
      existingTask?.status === "completed" || completedTaskIds.includes(taskId);
    const nextStatus = currentlyCompleted ? "pending" : "completed";
    const nextCompletedIds = currentlyCompleted
      ? completedTaskIds.filter((id) => id !== taskId)
      : completedTaskIds.includes(taskId)
      ? completedTaskIds
      : [...completedTaskIds, taskId];

    const nextSchedule: RevisionPlanOverview = {
      ...revisionSchedule,
      days: revisionSchedule.days.map((day) => ({
        ...day,
        tasks: day.tasks.map((task) =>
          task.id === taskId
            ? {
                ...task,
                status: nextStatus,
                completedAt: nextStatus === "completed" ? new Date().toISOString() : null,
              }
            : task
        ),
      })),
    };

    setCompletedTaskIds(nextCompletedIds);
    setRevisionSchedule(nextSchedule);
    saveState({
      completedTasks: nextCompletedIds,
      revisionSchedule: nextSchedule,
    });

    if (!isDemo && workspace?.id) {
      fetch("/api/planner/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          taskId,
          status: nextStatus,
          completedAt: nextStatus === "completed" ? new Date().toISOString() : null,
        }),
      }).catch(() => undefined);
    }
  };

  const buildPriorities = (nextTopics: TopicRow[]): TopicPriorityFactors[] => {
    const dependentCounts = new Map<string, number>();
    for (const p of prerequisites) {
      dependentCounts.set(
        p.prerequisite_topic_id,
        (dependentCounts.get(p.prerequisite_topic_id) || 0) + 1
      );
    }

    return rankTopicsByPriority(
      nextTopics.map((t) => ({
        topicId: t.id,
        topicTitle: t.title,
        masteryScore: t.current_mastery ?? 45,
        examWeight: t.exam_weight ?? 0,
        blindSpotCount: t.blind_spot_count ?? 0,
        totalAttempts: t.total_attempts ?? 0,
        downstreamDependentsCount: dependentCounts.get(t.id) || 0,
        totalTopicsCount: nextTopics.length,
      }))
    );
  };

  const buildMetadata = (nextTopics: TopicRow[]) =>
    new Map(
      nextTopics.map((t) => [
        t.id,
        {
          sourceChunkId: t.source_chunk_id,
          citationReference: t.unit_module ? `${t.unit_module}: ${t.title}` : t.title,
        },
      ])
    );

  const withCompletionHistory = (plan: RevisionPlanOverview): RevisionPlanOverview => ({
    ...plan,
    days: plan.days.map((day) => ({
      ...day,
      tasks: day.tasks.map((task) =>
        completedTaskIds.includes(task.id) ? { ...task, status: "completed" as const } : task
      ),
    })),
  });

  const regenerateSchedule = (minutes: number): RevisionPlanOverview => {
    const nextMinutes = Math.max(15, Math.min(1440, minutes));
    const nextPlan = generateRevisionPlan({
      planId: revisionSchedule.id,
      workspaceId: revisionSchedule.workspaceId,
      version: revisionSchedule.version + 1,
      prioritizedTopics: buildPriorities(topics),
      dailyMinutes: nextMinutes,
      daysRemaining: revisionSchedule.totalDays,
      examDate: revisionSchedule.examDate,
      existingTasks: withCompletionHistory(revisionSchedule).days.flatMap((d) => d.tasks),
      topicMetadataMap: buildMetadata(topics),
    });
    setRevisionSchedule(nextPlan);
    return nextPlan;
  };

  const setWorkspaceTopics = (newTopics: TopicRow[]) => {
    setTopics(newTopics);
    saveState({ topics: newTopics });
    setGapReport((prev) => ({
      ...prev,
      topics: newTopics.map((t) => ({
        topicId: t.id,
        topicTitle: t.title,
        unitModule: t.unit_module || null,
        masteryScore: t.current_mastery ?? 45.0,
        classification: t.classification || "unassessed",
        evidenceLevel: t.evidence_level || "early_signal",
        totalAttempts: t.total_attempts ?? 0,
        correctAttempts: t.correct_attempts ?? 0,
        blindSpotCount: t.blind_spot_count ?? 0,
        examWeight: t.exam_weight ?? 0.0,
        examFrequency: t.exam_frequency ?? 0,
        lastAttemptAt: null,
      })),
      readiness: {
        ...prev.readiness,
        totalTopicsCount: newTopics.length,
      },
    }));
  };

  const setWorkspaceDocuments = (newDocs: DocumentRow[]) => {
    setDocuments(newDocs);
    saveState({ documents: newDocs });
  };

  const setWorkspacePrerequisites = (newPrereqs: TopicPrerequisiteRow[]) => {
    setPrerequisites(newPrereqs);
    saveState({ prerequisites: newPrereqs });
  };

  const applyAssessmentResults = (
    results: AssessmentTopicResult[],
    newAnswers: RecordedAnswerEntry[] = []
  ) => {
    if (results.length === 0 && newAnswers.length === 0) return;

    // Merge incoming results with previously recorded results (latest per topic)
    const combinedResultsMap = new Map<string, AssessmentTopicResult>();
    for (const r of storedAssessmentResults) combinedResultsMap.set(r.topicId, r);
    for (const r of results) combinedResultsMap.set(r.topicId, r);
    const combinedResults = Array.from(combinedResultsMap.values());

    // Append new answers into the canonical deduplicated answer history ledger
    const historyMap = new Map<string, RecordedAnswerEntry>();
    for (const entry of storedAnswerHistory) historyMap.set(entry.id, entry);
    for (const entry of newAnswers) historyMap.set(entry.id, entry);
    const combinedHistory = Array.from(historyMap.values());

    const updated = reconstructStateFromResults({
      baseTopics: isDemo ? DEMO_TOPICS : topics,
      baseGapReport: isDemo ? CLIENT_DEMO_GAP_REPORT : gapReport,
      baseSchedule: isDemo ? DEMO_REVISION_SCHEDULE : revisionSchedule,
      results: combinedResults,
      completedTaskIds,
      dailyMinutes,
      prerequisites,
      answerHistory: combinedHistory,
    });

    setTopics(updated.nextTopics);
    setGapReport(updated.nextGapReport);
    setRevisionSchedule(updated.nextSchedule);
    setStoredAssessmentResults(combinedResults);
    setStoredAnswerHistory(combinedHistory);

    const nextScores = { ...retestedTopicScores };
    for (const r of results) nextScores[r.topicId] = r.masteryScore;
    setRetestedTopicScores(nextScores);

    saveState({
      retestedTopicScores: nextScores,
      storedAssessmentResults: combinedResults,
      storedAnswerHistory: combinedHistory,
      revisionSchedule: updated.nextSchedule,
    });
  };

  const triggerRetestTopic = (topicId: string, simulatedScore: number) => {
    applyAssessmentResults([
      {
        topicId,
        masteryScore: simulatedScore,
        classification: simulatedScore >= 80 ? "strong" : simulatedScore >= 55 ? "medium" : "weak",
      },
    ]);
  };

  const createWorkspace = async (params: {
    title: string;
    examDate?: string | null;
    dailyStudyMinutes?: number;
  }): Promise<WorkspaceRow | null> => {
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: params.title,
        examDate: params.examDate ?? null,
        dailyStudyMinutes: params.dailyStudyMinutes ?? 60,
      }),
    });
    const data = await readJsonResponse(res);
    if (!res.ok || !data.workspace) {
      throw new Error(data.error || "Could not create course workspace.");
    }

    const created: WorkspaceRow = data.workspace;
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(
          `gaplens_ws_${workspace.id}`,
          JSON.stringify({
            documents: isDemo ? [] : documents,
            topics: isDemo ? [] : topics,
            prerequisites,
            gapReport: isDemo ? undefined : gapReport,
            revisionSchedule: isDemo ? undefined : revisionSchedule,
            dailyMinutes,
            completedTasks: completedTaskIds,
          })
        );
      } catch {
        // Ignore storage quota errors
      }
    }

    const nextList = [created, ...workspaces.filter((w) => w.id !== created.id && w.id !== DEMO_WORKSPACE.id)];
    const emptyReport = createEmptyGapReport(created);
    const emptySchedule = createEmptySchedule(created);

    setIsDemo(false);
    setIsLoggedIn(true);
    setWorkspace(created);
    setWorkspaces(nextList);
    setDocuments([]);
    setTopics([]);
    setPrerequisites([]);
    setGapReport(emptyReport);
    setRevisionSchedule(emptySchedule);
    setDailyMinutesState(created.daily_study_minutes);
    setCompletedTaskIds([]);
    setRetestedTopicScores({});
    setStoredAssessmentResults([]);
    setStoredAnswerHistory([]);

    saveState({
      isLoggedIn: true,
      isDemo: false,
      workspace: created,
      workspaces: nextList,
      documents: [],
      topics: [],
      prerequisites: [],
      gapReport: emptyReport,
      revisionSchedule: emptySchedule,
      dailyMinutes: created.daily_study_minutes,
      completedTasks: [],
      retestedTopicScores: {},
      storedAssessmentResults: [],
      storedAnswerHistory: [],
    });
    return created;
  };

  const switchWorkspace = async (workspaceId: string) => {
    if (workspaceId === workspace.id) return;
    if (workspaceId === DEMO_WORKSPACE.id) {
      loginAsDemo();
      return;
    }

    const target = workspaces.find((w) => w.id === workspaceId);
    if (!target) return;

    // Persist current workspace snapshot locally
    if (typeof window !== "undefined" && !isDemo) {
      try {
        localStorage.setItem(
          `gaplens_ws_${workspace.id}`,
          JSON.stringify({
            documents,
            topics,
            prerequisites,
            gapReport,
            revisionSchedule,
            dailyMinutes,
            completedTasks: completedTaskIds,
          })
        );
      } catch {
        // Ignore
      }
    }

    let nextDocs: DocumentRow[] = [];
    let nextTopics: TopicRow[] = [];
    let nextPrereqs: TopicPrerequisiteRow[] = [];
    let nextReport = createEmptyGapReport(target);
    let nextSchedule = createEmptySchedule(target);
    let nextMinutes = target.daily_study_minutes || 60;
    let nextCompleted: string[] = [];

    if (typeof window !== "undefined") {
      try {
        const cachedRaw = localStorage.getItem(`gaplens_ws_${target.id}`);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (Array.isArray(cached.documents)) nextDocs = cached.documents;
          if (Array.isArray(cached.topics)) nextTopics = cached.topics;
          if (Array.isArray(cached.prerequisites)) nextPrereqs = cached.prerequisites;
          if (cached.gapReport) nextReport = cached.gapReport;
          if (cached.revisionSchedule) nextSchedule = cached.revisionSchedule;
          if (cached.dailyMinutes) nextMinutes = cached.dailyMinutes;
          if (Array.isArray(cached.completedTasks)) nextCompleted = cached.completedTasks;
        }
      } catch {
        // Ignore
      }
    }

    setIsDemo(false);
    setIsLoggedIn(true);
    setWorkspace(target);
    setDocuments(nextDocs);
    setTopics(nextTopics);
    setPrerequisites(nextPrereqs);
    setGapReport(nextReport);
    setRevisionSchedule(nextSchedule);
    setDailyMinutesState(nextMinutes);
    setCompletedTaskIds(nextCompleted);
    // Recorded answers belong to one course: never merge them into the next one.
    setRetestedTopicScores({});
    setStoredAssessmentResults([]);
    setStoredAnswerHistory([]);

    saveState({
      isLoggedIn: true,
      isDemo: false,
      workspace: target,
      documents: nextDocs,
      topics: nextTopics,
      prerequisites: nextPrereqs,
      gapReport: nextReport,
      revisionSchedule: nextSchedule,
      dailyMinutes: nextMinutes,
      completedTasks: nextCompleted,
      retestedTopicScores: {},
      storedAssessmentResults: [],
      storedAnswerHistory: [],
    });

    // Hydrate full workspace data from live Supabase
    hydrateWorkspaceFromSupabase(target.id);
  };

  const resetToDemo = () => {
    loginAsDemo();
  };

  return (
    <WorkspaceContext.Provider
      value={{
        profile,
        workspace,
        workspaces,
        isLoggedIn,
        isDemo,
        isHydrating,
        documents,
        topics,
        prerequisites,
        gapReport,
        revisionSchedule,
        dailyMinutes,
        completedTaskIds,
        retestedTopicScores,
        storedAssessmentResults,
        storedAnswerHistory,
        copilotOpen,
        copilotTopic,
        openCopilot,
        closeCopilot,
        loginAsDemo,
        loginCustom,
        logout,
        setWorkspaceTopics,
        setWorkspaceDocuments,
        setWorkspacePrerequisites,
        setDailyMinutes,
        toggleTaskCompletion,
        triggerRetestTopic,
        applyAssessmentResults,
        regenerateSchedule,
        setRevisionSchedule,
        updateWorkspaceSettings,
        createWorkspace,
        switchWorkspace,
        resetToDemo,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider");
  }
  return context;
}
