// ==============================================================================
// GapLens AI — Study Hub sync engine: lifecycle, offline/unavailable fallback,
// backoff, course switch mid-request, debounce, halting, keepalive payload.
// ==============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outcomeFor, StudyHubSyncEngine, SYNC_TIMING, type SyncOutcome, type SyncSnapshot } from "@/lib/study-hub/sync-engine";
import { applySyncDoc, emptySyncDoc, mergeSyncDocs, sanitizeSyncDoc, type StudyHubSyncDoc } from "@/lib/study-hub/sync";
import { createDefaultStudyHubState, type StudyHubState } from "@/lib/study-hub/store";

const DEVICE = "device-test0001";
const WS1 = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";
const KEY1 = `gaplens_hub_v1:user:${WS1}`;
const KEY2 = `gaplens_hub_v1:user:${WS2}`;

type Call = { method: "GET" | "PUT"; workspaceId: string; doc?: StudyHubSyncDoc };

function harness() {
  const local: { key: string | null; state: StudyHubState } = { key: KEY1, state: createDefaultStudyHubState(60) };
  const cloud: Record<string, StudyHubSyncDoc> = {};
  const calls: Call[] = [];
  const snapshots: SyncSnapshot[] = [];
  let mode: "ok" | "offline" | "unavailable" | "401" | "500" = "ok";
  let gate: Promise<void> | null = null;

  const server = async (method: "GET" | "PUT", workspaceId: string, doc?: StudyHubSyncDoc): Promise<SyncOutcome> => {
    calls.push({ method, workspaceId, doc });
    if (gate) await gate;
    if (mode === "offline") return { ok: false, status: "offline", message: "offline", retry: 0 };
    if (mode === "unavailable") return outcomeFor(503, { code: "SYNC_UNAVAILABLE" });
    if (mode === "401") return outcomeFor(401, {});
    if (mode === "500") return outcomeFor(500, { error: "boom" });
    const stored = cloud[workspaceId] ?? emptySyncDoc();
    cloud[workspaceId] = method === "PUT" ? mergeSyncDocs(stored, sanitizeSyncDoc(doc)!) : stored;
    return { ok: true, doc: cloud[workspaceId] };
  };

  const engine = new StudyHubSyncEngine({
    transport: server,
    getLocal: () => local,
    applyCloud: (key, doc) => {
      if (local.key === key) local.state = applySyncDoc(local.state, doc, DEVICE);
    },
    onSnapshot: (s) => snapshots.push(s),
    deviceId: () => DEVICE,
    now: () => 1_000,
  });
  const edit = (fn: (s: StudyHubState) => StudyHubState) => {
    local.state = fn(local.state);
    engine.notifyLocalChange();
  };
  return {
    engine,
    local,
    cloud,
    calls,
    snapshots,
    edit,
    last: () => snapshots[snapshots.length - 1],
    setMode: (m: typeof mode) => (mode = m),
    hold: () => {
      let release!: () => void;
      gate = new Promise((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const minutes = (log: Record<string, number>) => ({ ...log });

describe("StudyHubSyncEngine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("uploads pre-existing local progress on first sync and reports synced", async () => {
    const h = harness();
    h.local.state = { ...h.local.state, focusLog: minutes({ "2026-12-20": 900 }) };
    h.engine.start(KEY1, WS1);
    expect(h.last().status).toBe("connecting");
    await flush();
    expect(h.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(h.cloud[WS1].focus[DEVICE]).toEqual({ "2026-12-20": 900 });
    expect(h.last()).toMatchObject({ status: "synced", lastSyncedAt: 1_000 });
  });

  it("pulls another device's progress without uploading when nothing local is new", async () => {
    const h = harness();
    h.cloud[WS1] = sanitizeSyncDoc({ v: 1, focus: { "device-other001": { "2026-12-20": 300 } }, cards: {}, settings: null })!;
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.calls.map((c) => c.method)).toEqual(["GET"]);
    expect(h.local.state.remoteFocus).toEqual({ "device-other001": { "2026-12-20": 300 } });
  });

  it("debounces local edits into one upload", async () => {
    const h = harness();
    h.engine.start(KEY1, WS1);
    await flush();
    h.calls.length = 0;
    h.edit((s) => ({ ...s, focusLog: { "2026-12-21": 60 } }));
    expect(h.last().status).toBe("pending");
    h.edit((s) => ({ ...s, focusLog: { "2026-12-21": 120 } }));
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.debounceMs - 1);
    expect(h.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(h.calls.map((c) => c.method)).toEqual(["PUT"]);
    expect(h.cloud[WS1].focus[DEVICE]["2026-12-21"]).toBe(120);
    expect(h.last().status).toBe("synced");
  });

  it("stays local-only while the table is missing and re-checks only every 5 minutes", async () => {
    const h = harness();
    h.setMode("unavailable");
    h.local.state = { ...h.local.state, focusLog: { "2026-12-20": 600 } };
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.last().status).toBe("unavailable");
    h.engine.pull(); // periodic tick while waiting: skipped
    h.edit((s) => ({ ...s, focusLog: { "2026-12-20": 660 } })); // no cloud doc yet: no upload attempt
    expect(h.calls).toHaveLength(1);
    expect(h.engine.pendingUpload()).toBeNull();
    h.setMode("ok"); // migration applied
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.unavailableRecheckMs);
    await flush();
    expect(h.calls.map((c) => c.method)).toEqual(["GET", "GET", "PUT"]);
    expect(h.cloud[WS1].focus[DEVICE]["2026-12-20"]).toBe(660);
    expect(h.last().status).toBe("synced");
  });

  it("goes offline with exponential backoff and recovers immediately when the network returns", async () => {
    const h = harness();
    h.setMode("offline");
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.last().status).toBe("offline");
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.backoffMs[0]);
    await flush();
    expect(h.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.backoffMs[1] - 1);
    expect(h.calls).toHaveLength(2); // second delay is longer
    h.setMode("ok");
    h.engine.online();
    await flush();
    expect(h.last().status).toBe("synced");
  });

  it("halts on an expired session (no retry storm) until the user retries", async () => {
    const h = harness();
    h.setMode("401");
    h.local.state = { ...h.local.state, focusLog: { "2026-12-20": 60 } };
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.last().status).toBe("signed-out");
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    h.engine.pull();
    expect(h.calls).toHaveLength(1);
    expect(h.local.state.focusLog).toEqual({ "2026-12-20": 60 }); // local progress kept
    h.setMode("ok");
    h.engine.syncNow();
    await flush();
    expect(h.last().status).toBe("synced");
  });

  it("a course switch mid-request ignores the stale response and syncs the new course at once", async () => {
    const h = harness();
    const release = h.hold();
    h.engine.start(KEY1, WS1);
    await flush();
    h.local.key = KEY2;
    h.local.state = { ...createDefaultStudyHubState(60), cards: { c1: { box: 1, dueOn: "2026-12-22", lastReviewedOn: "2026-12-21", reviews: 1, lapses: 0 } } };
    h.engine.start(KEY2, WS2);
    release();
    await flush();
    await flush();
    const ws2Calls = h.calls.filter((c) => c.workspaceId === WS2).map((c) => c.method);
    expect(ws2Calls).toEqual(["GET", "PUT"]);
    expect(h.cloud[WS2].cards.c1.reviews).toBe(1);
    expect(h.cloud[WS1]?.cards.c1).toBeUndefined(); // course 2 data never written to course 1
    expect(h.last().status).toBe("synced");
  });

  it("edits made during an upload are sent right after it", async () => {
    const h = harness();
    h.engine.start(KEY1, WS1);
    await flush();
    h.edit((s) => ({ ...s, focusLog: { "2026-12-21": 60 } }));
    const release = h.hold();
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.debounceMs);
    h.edit((s) => ({ ...s, focusLog: { "2026-12-21": 180 } })); // while PUT is in flight
    release();
    await flush();
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.debounceMs);
    await flush();
    expect(h.cloud[WS1].focus[DEVICE]["2026-12-21"]).toBe(180);
    expect(h.last().status).toBe("synced");
  });

  it("server errors back off and never drop local progress", async () => {
    const h = harness();
    h.setMode("500");
    h.local.state = { ...h.local.state, focusLog: { "2026-12-20": 60 } };
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.last()).toMatchObject({ status: "error", message: "boom" });
    h.setMode("ok");
    await vi.advanceTimersByTimeAsync(SYNC_TIMING.backoffMs[0]);
    await flush();
    expect(h.cloud[WS1].focus[DEVICE]).toEqual({ "2026-12-20": 60 });
  });

  it("offers a keepalive payload only when there is something unsynced", async () => {
    const h = harness();
    h.engine.start(KEY1, WS1);
    await flush();
    expect(h.engine.pendingUpload()).toBeNull();
    h.edit((s) => ({ ...s, focusLog: { "2026-12-21": 60 } }));
    expect(h.engine.pendingUpload()).toMatchObject({ workspaceId: WS1 });
    h.engine.stop();
    expect(h.engine.pendingUpload()).toBeNull();
    expect(h.last().status).toBe("local");
  });

  it("maps server responses to statuses", () => {
    expect(outcomeFor(400, { code: "DEMO_LOCAL_ONLY" })).toMatchObject({ status: "local", retry: null });
    expect(outcomeFor(403, {})).toMatchObject({ status: "error", retry: null });
    expect(outcomeFor(413, {})).toMatchObject({ status: "error", retry: null });
    expect(outcomeFor(409, {})).toMatchObject({ status: "error", retry: 0 });
    expect(outcomeFor(200, { doc: { v: 7 } })).toMatchObject({ ok: false, status: "error" });
  });
});
