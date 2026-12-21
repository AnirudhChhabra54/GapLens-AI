// ==============================================================================
// GapLens AI — Study Hub cross-device sync document + merge (pure)
//
// The cloud keeps one document per (user, course workspace). Every field merges
// with a rule that is commutative, associative and idempotent, so the server can
// merge any upload into whatever is stored, in any order, any number of times,
// and no device ever erases another device's progress:
//   focus    deviceId -> day -> seconds; each device only grows its own entries,
//            merge takes the per-day max (never double counts).
//   cards    per card, the copy with more reviews wins (ties broken on every
//            field, so the choice is a total order).
//   settings presets/goals/thoughts as one group, last writer wins by
//            updatedAt (tie broken by content).
// The running timer is device-local and never synced.
// ==============================================================================

import type { CardReviewState } from "./spaced-retrieval";
import {
  clampInt,
  createIdleTimer,
  DEVICE_ID_RE,
  parseCards,
  parseFocusLog,
  type StudyHubState,
} from "./store";

export const SYNC_DOC_VERSION = 1 as const;
export const SYNC_LIMITS = {
  devices: 24,
  daysPerDevice: 400,
  cards: 2000,
  thoughtIds: 200,
  /**
   * Largest request body the API accepts. A document at every cap above
   * serializes to well under this (see the worst-case test), so a client can
   * always upload whatever the server can merge. The DB column allows 1 MiB.
   */
  bytes: 1_000_000,
} as const;

export interface SyncSettings {
  focusMinutesPreset: number;
  breakMinutesPreset: number;
  dailyFocusGoalMinutes: number;
  dailyCardGoal: number;
  savedThoughtIds: string[];
  dismissedThoughtIds: string[];
  updatedAt: number;
}

export interface StudyHubSyncDoc {
  v: typeof SYNC_DOC_VERSION;
  focus: Record<string, Record<string, number>>;
  cards: Record<string, CardReviewState>;
  settings: SyncSettings | null;
}

export const emptySyncDoc = (): StudyHubSyncDoc => ({ v: SYNC_DOC_VERSION, focus: {}, cards: {}, settings: null });

/** JSON with object keys sorted, so equal documents serialize identically. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const thoughtIds = (v: unknown) =>
  Array.isArray(v)
    ? Array.from(new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 100))).slice(0, SYNC_LIMITS.thoughtIds)
    : [];

function parseSettings(raw: unknown): SyncSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const updatedAt = clampInt(s.updatedAt, 0, 8.64e15, 0);
  if (updatedAt <= 0) return null;
  return {
    focusMinutesPreset: clampInt(s.focusMinutesPreset, 5, 90, 25),
    breakMinutesPreset: clampInt(s.breakMinutesPreset, 1, 30, 5),
    dailyFocusGoalMinutes: clampInt(s.dailyFocusGoalMinutes, 5, 600, 60),
    dailyCardGoal: clampInt(s.dailyCardGoal, 1, 200, 10),
    savedThoughtIds: thoughtIds(s.savedThoughtIds),
    dismissedThoughtIds: thoughtIds(s.dismissedThoughtIds),
    updatedAt,
  };
}

/** Keeps the newest `daysPerDevice` days per device and the `devices` most recently active devices. */
function pruneFocus(focus: Record<string, Record<string, number>>): Record<string, Record<string, number>> {
  const entries = Object.entries(focus).map(([device, log]) => {
    const days = Object.keys(log).sort().slice(-SYNC_LIMITS.daysPerDevice);
    const kept: Record<string, number> = {};
    for (const d of days) kept[d] = log[d];
    return { device, log: kept, latest: days[days.length - 1] ?? "" };
  });
  entries.sort((a, b) => (a.latest === b.latest ? (a.device < b.device ? -1 : 1) : a.latest < b.latest ? 1 : -1));
  const out: Record<string, Record<string, number>> = {};
  for (const e of entries.slice(0, SYNC_LIMITS.devices)) if (Object.keys(e.log).length) out[e.device] = e.log;
  return out;
}

/** Validates and bounds an untrusted document. Returns null if it is not a v1 sync document. */
export function sanitizeSyncDoc(raw: unknown): StudyHubSyncDoc | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (d.v !== SYNC_DOC_VERSION) return null;
  const focus: Record<string, Record<string, number>> = {};
  if (d.focus && typeof d.focus === "object" && !Array.isArray(d.focus)) {
    for (const [device, log] of Object.entries(d.focus).slice(0, SYNC_LIMITS.devices * 4)) {
      if (DEVICE_ID_RE.test(device)) focus[device] = parseFocusLog(log);
    }
  }
  return {
    v: SYNC_DOC_VERSION,
    focus: pruneFocus(focus),
    cards: parseCards(d.cards, SYNC_LIMITS.cards),
    settings: parseSettings(d.settings),
  };
}

/** Total order on card states: more reviews, then later review, more lapses, higher box, later due date. */
function compareCards(a: CardReviewState, b: CardReviewState): number {
  if (a.reviews !== b.reviews) return a.reviews - b.reviews;
  const la = a.lastReviewedOn ?? "", lb = b.lastReviewedOn ?? "";
  if (la !== lb) return la < lb ? -1 : 1;
  if (a.lapses !== b.lapses) return a.lapses - b.lapses;
  if (a.box !== b.box) return a.box - b.box;
  if (a.dueOn !== b.dueOn) return a.dueOn < b.dueOn ? -1 : 1;
  return 0;
}

function compareSettings(a: SyncSettings, b: SyncSettings): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  const ca = canonicalJson(a), cb = canonicalJson(b);
  return ca === cb ? 0 : ca < cb ? -1 : 1;
}

/** Commutative, associative, idempotent merge of two sanitized documents. */
export function mergeSyncDocs(a: StudyHubSyncDoc, b: StudyHubSyncDoc): StudyHubSyncDoc {
  const focus: Record<string, Record<string, number>> = {};
  for (const src of [a.focus, b.focus]) {
    for (const [device, log] of Object.entries(src)) {
      const target = (focus[device] ??= {});
      for (const [day, secs] of Object.entries(log)) target[day] = Math.max(target[day] ?? 0, secs);
    }
  }
  const cards: Record<string, CardReviewState> = { ...a.cards };
  for (const [id, card] of Object.entries(b.cards)) {
    const mine = cards[id];
    if (!mine || compareCards(card, mine) > 0) cards[id] = card;
  }
  const limitedCards: Record<string, CardReviewState> = {};
  const ids = Object.keys(cards);
  // Over the cap, keep the most recently reviewed cards (deterministic order).
  const keep =
    ids.length <= SYNC_LIMITS.cards
      ? ids
      : ids.sort((x, y) => compareCards(cards[y], cards[x]) || (x < y ? -1 : 1)).slice(0, SYNC_LIMITS.cards);
  for (const id of keep) limitedCards[id] = cards[id];

  const settings =
    a.settings && b.settings ? (compareSettings(a.settings, b.settings) >= 0 ? a.settings : b.settings) : (a.settings ?? b.settings);
  return { v: SYNC_DOC_VERSION, focus: pruneFocus(focus), cards: limitedCards, settings };
}

/** The part of local state that syncs, as a document. */
export function toSyncDoc(state: StudyHubState, deviceId: string): StudyHubSyncDoc {
  const focus: Record<string, Record<string, number>> = { ...state.remoteFocus };
  if (Object.keys(state.focusLog).length) focus[deviceId] = { ...state.focusLog };
  return sanitizeSyncDoc({
    v: SYNC_DOC_VERSION,
    focus,
    cards: state.cards,
    settings:
      state.settingsUpdatedAt > 0
        ? {
            focusMinutesPreset: state.focusMinutesPreset,
            breakMinutesPreset: state.breakMinutesPreset,
            dailyFocusGoalMinutes: state.dailyFocusGoalMinutes,
            dailyCardGoal: state.dailyCardGoal,
            savedThoughtIds: state.savedThoughtIds,
            dismissedThoughtIds: state.dismissedThoughtIds,
            updatedAt: state.settingsUpdatedAt,
          }
        : null,
  }) as StudyHubSyncDoc;
}

/**
 * Merges a cloud document into local state. Local progress is never lost: the
 * result is merge(local, cloud). Returns the SAME object when nothing changes,
 * so React can skip the update.
 */
export function applySyncDoc(state: StudyHubState, cloud: StudyHubSyncDoc, deviceId: string): StudyHubState {
  const local = toSyncDoc(state, deviceId);
  const merged = mergeSyncDocs(local, cloud);
  if (canonicalJson(merged) === canonicalJson(local)) return state;

  const { [deviceId]: own = {}, ...others } = merged.focus;
  let next: StudyHubState = { ...state, focusLog: own, remoteFocus: others, cards: merged.cards };
  const s = merged.settings;
  if (s && s.updatedAt !== state.settingsUpdatedAt) {
    next = {
      ...next,
      focusMinutesPreset: s.focusMinutesPreset,
      breakMinutesPreset: s.breakMinutesPreset,
      dailyFocusGoalMinutes: s.dailyFocusGoalMinutes,
      dailyCardGoal: s.dailyCardGoal,
      savedThoughtIds: s.savedThoughtIds,
      dismissedThoughtIds: s.dismissedThoughtIds,
      settingsUpdatedAt: s.updatedAt,
    };
    // Re-size an untouched idle timer to the synced presets; never disturb a running or paused one.
    const t = state.timer;
    if (t.endsAt === null && t.remainingSec === t.durationSec && t.creditedSec === 0) {
      next.timer = createIdleTimer(t.phase, t.phase === "focus" ? s.focusMinutesPreset : s.breakMinutesPreset);
    }
  }
  return next;
}

/** True when the local state holds progress the cloud document does not have yet. */
export function hasUnsyncedChanges(state: StudyHubState, cloud: StudyHubSyncDoc | null, deviceId: string): boolean {
  const local = toSyncDoc(state, deviceId);
  if (!cloud) return Object.keys(local.focus).length > 0 || Object.keys(local.cards).length > 0 || local.settings !== null;
  return canonicalJson(mergeSyncDocs(cloud, local)) !== canonicalJson(cloud);
}
