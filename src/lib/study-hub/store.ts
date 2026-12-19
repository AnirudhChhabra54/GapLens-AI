// ==============================================================================
// GapLens AI — Study Hub local persistence
// State is scoped per signed-in user AND per course workspace, so switching
// accounts or courses on one device never mixes focus logs, reviews or saved
// thoughts. Stored in localStorage first; src/lib/study-hub/sync.ts merges it
// with the cloud copy (Supabase study_hub_states) when that table exists.
// ==============================================================================

import type { CardReviewState } from "./spaced-retrieval";

export const STUDY_HUB_STORAGE_PREFIX = "gaplens_hub_v1";

export type FocusPhase = "focus" | "break";

export interface FocusTimerSnapshot {
  phase: FocusPhase;
  durationSec: number;
  /** Seconds left when paused; ignored while running. */
  remainingSec: number;
  /** Epoch ms at which the running phase ends; null when paused/idle. */
  endsAt: number | null;
  /** Focus seconds already credited to the log for this phase. */
  creditedSec: number;
}

export interface StudyHubState {
  version: 1;
  focusLog: Record<string, number>; // YYYY-MM-DD -> focused seconds
  focusMinutesPreset: number;
  breakMinutesPreset: number;
  dailyFocusGoalMinutes: number;
  dailyCardGoal: number;
  timer: FocusTimerSnapshot;
  cards: Record<string, CardReviewState>;
  savedThoughtIds: string[];
  dismissedThoughtIds: string[];
  /** Focus logs of this user's OTHER devices, from the cloud (deviceId -> day -> seconds). */
  remoteFocus: Record<string, Record<string, number>>;
  /** Epoch ms of the last presets/goals/thoughts change on any device; 0 = never changed. */
  settingsUpdatedAt: number;
}

export function createIdleTimer(phase: FocusPhase, minutes: number): FocusTimerSnapshot {
  const durationSec = Math.round(minutes * 60);
  return { phase, durationSec, remainingSec: durationSec, endsAt: null, creditedSec: 0 };
}

export function createDefaultStudyHubState(dailyStudyMinutes?: number | null): StudyHubState {
  const budget = Number.isFinite(dailyStudyMinutes) && dailyStudyMinutes ? Number(dailyStudyMinutes) : 60;
  return {
    version: 1,
    focusLog: {},
    focusMinutesPreset: 25,
    breakMinutesPreset: 5,
    dailyFocusGoalMinutes: Math.max(15, Math.min(600, Math.round(budget))),
    dailyCardGoal: 10,
    timer: createIdleTimer("focus", 25),
    cards: {},
    savedThoughtIds: [],
    dismissedThoughtIds: [],
    remoteFocus: {},
    settingsUpdatedAt: 0,
  };
}

export function studyHubStorageKey(userId: string | null | undefined, workspaceId: string | null | undefined): string | null {
  if (!userId || !workspaceId) return null;
  return `${STUDY_HUB_STORAGE_PREFIX}:${userId}:${workspaceId}`;
}

export const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};

export const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** day -> focused seconds; drops malformed entries and caps a day at 24 h. */
export function parseFocusLog(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [day, secs] of Object.entries(raw)) {
    const n = Number(secs);
    if (ISO_DAY_RE.test(day) && Number.isFinite(n) && n > 0) out[day] = Math.min(Math.round(n), 86_400);
  }
  return out;
}

export function parseCardState(s: any): CardReviewState | null {
  if (!s || typeof s !== "object" || typeof s.dueOn !== "string" || !ISO_DAY_RE.test(s.dueOn)) return null;
  return {
    box: clampInt(s.box, 0, 5, 0),
    dueOn: s.dueOn,
    lastReviewedOn: typeof s.lastReviewedOn === "string" && ISO_DAY_RE.test(s.lastReviewedOn) ? s.lastReviewedOn : null,
    reviews: clampInt(s.reviews, 0, 1e6, 0),
    lapses: clampInt(s.lapses, 0, 1e6, 0),
  };
}

export const MAX_CARD_ID_LENGTH = 120;

export function parseCards(raw: unknown, limit = 5000): Record<string, CardReviewState> {
  const out: Record<string, CardReviewState> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, s] of Object.entries(raw).slice(0, limit)) {
    const card = id.length > 0 && id.length <= MAX_CARD_ID_LENGTH ? parseCardState(s) : null;
    if (card) out[id] = card;
  }
  return out;
}

/** Parse persisted JSON defensively; unknown or corrupt fields fall back to defaults. */
export function parseStudyHubState(raw: string | null, dailyStudyMinutes?: number | null): StudyHubState {
  const base = createDefaultStudyHubState(dailyStudyMinutes);
  if (!raw) return base;
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!data || typeof data !== "object" || data.version !== 1) return base;

  const focusLog = parseFocusLog(data.focusLog);
  const cards = parseCards(data.cards);
  const remoteFocus: Record<string, Record<string, number>> = {};
  if (data.remoteFocus && typeof data.remoteFocus === "object") {
    for (const [device, log] of Object.entries(data.remoteFocus).slice(0, 64)) {
      if (DEVICE_ID_RE.test(device)) remoteFocus[device] = parseFocusLog(log);
    }
  }

  const focusMinutesPreset = clampInt(data.focusMinutesPreset, 5, 90, base.focusMinutesPreset);
  const breakMinutesPreset = clampInt(data.breakMinutesPreset, 1, 30, base.breakMinutesPreset);
  const t = data.timer;
  let timer = createIdleTimer("focus", focusMinutesPreset);
  if (t && (t.phase === "focus" || t.phase === "break")) {
    const durationSec = clampInt(t.durationSec, 60, 5400, timer.durationSec);
    timer = {
      phase: t.phase,
      durationSec,
      remainingSec: clampInt(t.remainingSec, 0, durationSec, durationSec),
      endsAt: typeof t.endsAt === "number" && Number.isFinite(t.endsAt) ? t.endsAt : null,
      creditedSec: clampInt(t.creditedSec, 0, durationSec, 0),
    };
  }

  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);

  return {
    version: 1,
    focusLog,
    focusMinutesPreset,
    breakMinutesPreset,
    dailyFocusGoalMinutes: clampInt(data.dailyFocusGoalMinutes, 5, 600, base.dailyFocusGoalMinutes),
    dailyCardGoal: clampInt(data.dailyCardGoal, 1, 200, base.dailyCardGoal),
    timer,
    cards,
    savedThoughtIds: ids(data.savedThoughtIds),
    dismissedThoughtIds: ids(data.dismissedThoughtIds),
    remoteFocus,
    settingsUpdatedAt: clampInt(data.settingsUpdatedAt, 0, 8.64e15, 0),
  };
}

// ------------------------------------------------------------------------------
// Focus timer transitions (pure; `now` is epoch ms, `day` is local YYYY-MM-DD)
// ------------------------------------------------------------------------------

export function timerRemainingSec(timer: FocusTimerSnapshot, now: number): number {
  if (timer.endsAt === null) return timer.remainingSec;
  return Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
}

// ------------------------------------------------------------------------------
// Unattended-time guard. While any signed-in page is open and a phase is
// running, a heartbeat timestamp is written next to the hub state. If a phase
// is found finished long after it ended (tab/browser was closed), focus time
// is credited only up to the last heartbeat (+ one interval of slack), never
// for time nobody was there.
// ------------------------------------------------------------------------------

export const FOCUS_HEARTBEAT_MS = 20_000;
/** A phase detected as finished within this window counts as attended. */
export const FOCUS_COMPLETION_GRACE_MS = 90_000;

export function focusHeartbeatKey(storageKey: string): string {
  return `${storageKey}:seen`;
}

/**
 * Epoch ms up to which a finished-but-unattended phase may be credited.
 * Returns `endsAt` when the completion was observed promptly or no heartbeat
 * is available (older saved state keeps its previous behaviour).
 */
export function creditCutoff(timer: FocusTimerSnapshot, now: number, lastSeenAt: number | null | undefined): number {
  if (timer.endsAt === null) return now;
  const end = Math.min(now, timer.endsAt);
  if (now - timer.endsAt <= FOCUS_COMPLETION_GRACE_MS) return end;
  if (typeof lastSeenAt !== "number" || !Number.isFinite(lastSeenAt)) return end;
  return Math.min(end, lastSeenAt + FOCUS_HEARTBEAT_MS);
}

/** Credit focused seconds elapsed in the current phase that are not yet logged. */
function creditFocus(state: StudyHubState, now: number, day: string): StudyHubState {
  const { timer } = state;
  if (timer.phase !== "focus") return state;
  const elapsed = timer.durationSec - timerRemainingSec(timer, now);
  const delta = Math.max(0, elapsed - timer.creditedSec);
  if (delta <= 0) return state;
  return {
    ...state,
    focusLog: { ...state.focusLog, [day]: (state.focusLog[day] ?? 0) + delta },
    timer: { ...timer, creditedSec: timer.creditedSec + delta },
  };
}

export function startTimer(state: StudyHubState, now: number): StudyHubState {
  const { timer } = state;
  if (timer.endsAt !== null) return state;
  const remaining = timer.remainingSec > 0 ? timer.remainingSec : timer.durationSec;
  return { ...state, timer: { ...timer, remainingSec: remaining, endsAt: now + remaining * 1000 } };
}

export function pauseTimer(state: StudyHubState, now: number, day: string): StudyHubState {
  if (state.timer.endsAt === null) return state;
  const credited = creditFocus(state, now, day);
  return {
    ...credited,
    timer: { ...credited.timer, remainingSec: timerRemainingSec(state.timer, now), endsAt: null },
  };
}

/** Stop the current phase, keeping minutes already focused. */
export function resetTimer(state: StudyHubState, now: number, day: string, phase?: FocusPhase): StudyHubState {
  const credited = creditFocus(state, now, day);
  const nextPhase = phase ?? credited.timer.phase;
  const minutes = nextPhase === "focus" ? credited.focusMinutesPreset : credited.breakMinutesPreset;
  return { ...credited, timer: createIdleTimer(nextPhase, minutes) };
}

/**
 * Advance a running timer. When a phase finishes it credits focus time and
 * switches to the other phase (paused), returning `completed` for announcements.
 */
export function tickTimer(
  state: StudyHubState,
  now: number,
  day: string,
  lastSeenAt?: number | null
): { state: StudyHubState; completed: FocusPhase | null; unattendedSec: number } {
  const { timer } = state;
  if (timer.endsAt === null || timerRemainingSec(timer, now) > 0) return { state, completed: null, unattendedSec: 0 };
  const cutoff = creditCutoff(timer, now, lastSeenAt);
  const unattendedSec = timer.phase === "focus" ? Math.max(0, Math.round((Math.min(now, timer.endsAt) - cutoff) / 1000)) : 0;
  const credited = creditFocus(state, cutoff, day);
  const nextPhase: FocusPhase = timer.phase === "focus" ? "break" : "focus";
  const minutes = nextPhase === "focus" ? credited.focusMinutesPreset : credited.breakMinutesPreset;
  return { state: { ...credited, timer: createIdleTimer(nextPhase, minutes) }, completed: timer.phase, unattendedSec };
}

export function setPresets(state: StudyHubState, focusMinutes: number, breakMinutes: number): StudyHubState {
  const focusMinutesPreset = clampInt(focusMinutes, 5, 90, state.focusMinutesPreset);
  const breakMinutesPreset = clampInt(breakMinutes, 1, 30, state.breakMinutesPreset);
  const next = { ...state, focusMinutesPreset, breakMinutesPreset };
  // Only re-size an idle, untouched timer; never discard a session in progress.
  const t = state.timer;
  if (t.endsAt === null && t.remainingSec === t.durationSec) {
    next.timer = createIdleTimer(t.phase, t.phase === "focus" ? focusMinutesPreset : breakMinutesPreset);
  }
  return next;
}

/** Focused seconds on `day` across this device and the user's other synced devices. */
export function focusSecondsOn(state: StudyHubState, day: string): number {
  let total = state.focusLog[day] ?? 0;
  for (const log of Object.values(state.remoteFocus ?? {})) total += log[day] ?? 0;
  return Math.min(total, 86_400);
}

/** Combined day -> seconds log across all synced devices. */
export function combinedFocusLog(state: StudyHubState): Record<string, number> {
  const out: Record<string, number> = { ...state.focusLog };
  for (const log of Object.values(state.remoteFocus ?? {})) {
    for (const [day, secs] of Object.entries(log)) out[day] = Math.min((out[day] ?? 0) + secs, 86_400);
  }
  return out;
}

export function focusMinutesOn(state: StudyHubState, day: string): number {
  return Math.floor(focusSecondsOn(state, day) / 60);
}

/** Consecutive days (ending today, or yesterday if today has none yet) with ≥1 focused minute. */
export function focusStreak(state: StudyHubState, today: string, addDays: (d: string, n: number) => string): number {
  let day = focusSecondsOn(state, today) >= 60 ? today : addDays(today, -1);
  let streak = 0;
  while (focusSecondsOn(state, day) >= 60 && streak < 3650) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

const settingsSignature = (s: StudyHubState) =>
  JSON.stringify([s.focusMinutesPreset, s.breakMinutesPreset, s.dailyFocusGoalMinutes, s.dailyCardGoal, s.savedThoughtIds, s.dismissedThoughtIds]);

/** Stamps settingsUpdatedAt when a local edit changed presets, goals or saved/dismissed thoughts. */
export function stampSettingsChange(prev: StudyHubState, next: StudyHubState, now: number): StudyHubState {
  if (next === prev || settingsSignature(prev) === settingsSignature(next)) return next;
  return { ...next, settingsUpdatedAt: Math.max(now, prev.settingsUpdatedAt + 1) };
}

export function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
