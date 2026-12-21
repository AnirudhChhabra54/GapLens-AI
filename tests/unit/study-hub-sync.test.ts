// ==============================================================================
// GapLens AI — Study Hub cloud sync: merge laws, local→cloud upgrade, API
// authorization (hostile cross-user / foreign workspace), duplicates and races.
// ==============================================================================

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySyncDoc,
  canonicalJson,
  emptySyncDoc,
  hasUnsyncedChanges,
  mergeSyncDocs,
  sanitizeSyncDoc,
  SYNC_LIMITS,
  toSyncDoc,
  type StudyHubSyncDoc,
} from "@/lib/study-hub/sync";
import {
  combinedFocusLog,
  createDefaultStudyHubState,
  focusMinutesOn,
  parseStudyHubState,
  stampSettingsChange,
  type StudyHubState,
} from "@/lib/study-hub/store";

const DEV_A = "device-aaaaaaaa";
const DEV_B = "device-bbbbbbbb";
const card = (reviews: number, box = 1, last = "2026-12-20", lapses = 0) => ({
  box,
  dueOn: "2026-12-22",
  lastReviewedOn: last,
  reviews,
  lapses,
});
const doc = (partial: Partial<StudyHubSyncDoc>): StudyHubSyncDoc => sanitizeSyncDoc({ ...emptySyncDoc(), ...partial })!;
const settings = (updatedAt: number, focusMinutesPreset = 25) => ({
  focusMinutesPreset,
  breakMinutesPreset: 5,
  dailyFocusGoalMinutes: 60,
  dailyCardGoal: 10,
  savedThoughtIds: ["seneca-teach"],
  dismissedThoughtIds: [],
  updatedAt,
});

describe("Study Hub sync merge", () => {
  const x = doc({ focus: { [DEV_A]: { "2026-12-20": 600 } }, cards: { c1: card(2), c2: card(1) }, settings: settings(10) });
  const y = doc({ focus: { [DEV_A]: { "2026-12-20": 900 }, [DEV_B]: { "2026-12-20": 300 } }, cards: { c1: card(3) }, settings: settings(20, 50) });
  const z = doc({ focus: { [DEV_B]: { "2026-12-21": 120 } }, cards: { c2: card(1, 2, "2026-12-21"), c3: card(1) }, settings: settings(15, 15) });

  it("is commutative, associative and idempotent", () => {
    const c = (d: StudyHubSyncDoc) => canonicalJson(d);
    expect(c(mergeSyncDocs(x, y))).toBe(c(mergeSyncDocs(y, x)));
    expect(c(mergeSyncDocs(mergeSyncDocs(x, y), z))).toBe(c(mergeSyncDocs(x, mergeSyncDocs(y, z))));
    expect(c(mergeSyncDocs(x, x))).toBe(c(x));
    const all = mergeSyncDocs(mergeSyncDocs(x, y), z);
    expect(c(mergeSyncDocs(all, y))).toBe(c(all));
  });

  it("keeps every device's minutes, never double counts, keeps the most-reviewed card and latest settings", () => {
    const m = mergeSyncDocs(mergeSyncDocs(x, y), z);
    expect(m.focus[DEV_A]["2026-12-20"]).toBe(900); // max, not 600 + 900
    expect(m.focus[DEV_B]).toEqual({ "2026-12-20": 300, "2026-12-21": 120 });
    expect(m.cards.c1.reviews).toBe(3);
    expect(m.cards.c2.lastReviewedOn).toBe("2026-12-21");
    expect(Object.keys(m.cards).sort()).toEqual(["c1", "c2", "c3"]);
    expect(m.settings?.focusMinutesPreset).toBe(50);
  });

  it("sanitizes hostile or malformed documents", () => {
    expect(sanitizeSyncDoc(null)).toBeNull();
    expect(sanitizeSyncDoc({ v: 2 })).toBeNull();
    expect(sanitizeSyncDoc([1, 2])).toBeNull();
    const d = sanitizeSyncDoc({
      v: 1,
      focus: { "../../etc": { "2026-12-20": 60 }, [DEV_A]: { "2026-12-20": 1e9, "not-a-day": 5, "2026-12-21": -4 } },
      cards: { ok: card(1), bad: { dueOn: "tomorrow" }, ["x".repeat(121)]: card(1) },
      settings: { updatedAt: 5, focusMinutesPreset: 9999, savedThoughtIds: [1, "a", "a"] },
    })!;
    expect(Object.keys(d.focus)).toEqual([DEV_A]);
    expect(d.focus[DEV_A]).toEqual({ "2026-12-20": 86_400 });
    expect(Object.keys(d.cards)).toEqual(["ok"]);
    expect(d.settings?.focusMinutesPreset).toBe(90);
    expect(d.settings?.savedThoughtIds).toEqual(["a"]);
  });

  it("bounds devices and days", () => {
    const focus: Record<string, Record<string, number>> = {};
    for (let i = 0; i < 40; i++) focus[`device-${String(i).padStart(8, "0")}`] = { [`2026-01-${String((i % 28) + 1).padStart(2, "0")}`]: 60 };
    expect(Object.keys(sanitizeSyncDoc({ v: 1, focus })!.focus)).toHaveLength(SYNC_LIMITS.devices);
  });
});

describe("Local state ↔ cloud", () => {
  const withProgress = (): StudyHubState => ({
    ...createDefaultStudyHubState(60),
    focusLog: { "2026-12-20": 1500 },
    cards: { c1: card(2) },
  });

  it("upgrades a pre-sync local state without losing progress", () => {
    // A v1 state saved before sync existed has no remoteFocus/settingsUpdatedAt.
    const legacy = JSON.stringify({ version: 1, focusLog: { "2026-12-19": 900 }, cards: { c9: card(4) }, timer: { phase: "focus", durationSec: 1500, remainingSec: 1500, endsAt: null, creditedSec: 0 } });
    const state = parseStudyHubState(legacy, 60);
    expect(state.remoteFocus).toEqual({});
    expect(state.settingsUpdatedAt).toBe(0);
    expect(hasUnsyncedChanges(state, null, DEV_A)).toBe(true);
    const up = toSyncDoc(state, DEV_A);
    expect(up.focus[DEV_A]).toEqual({ "2026-12-19": 900 });
    expect(up.cards.c9.reviews).toBe(4);
    expect(up.settings).toBeNull(); // untouched defaults never override the cloud
  });

  it("merges cloud progress from another device into local state, keeping local progress", () => {
    const local = withProgress();
    const cloud = doc({ focus: { [DEV_B]: { "2026-12-20": 600 } }, cards: { c1: card(1), c2: card(5) }, settings: settings(99, 50) });
    const next = applySyncDoc(local, cloud, DEV_A);
    expect(next.focusLog).toEqual({ "2026-12-20": 1500 });
    expect(next.remoteFocus).toEqual({ [DEV_B]: { "2026-12-20": 600 } });
    expect(focusMinutesOn(next, "2026-12-20")).toBe(35);
    expect(combinedFocusLog(next)["2026-12-20"]).toBe(2100);
    expect(next.cards.c1.reviews).toBe(2); // local had more reviews
    expect(next.cards.c2.reviews).toBe(5);
    expect(next.focusMinutesPreset).toBe(50);
    expect(next.timer.durationSec).toBe(50 * 60); // idle timer re-sized
    expect(hasUnsyncedChanges(next, mergeSyncDocs(cloud, toSyncDoc(next, DEV_A)), DEV_A)).toBe(false);
  });

  it("restores this device's own minutes after local storage was cleared", () => {
    const fresh = createDefaultStudyHubState(60);
    const next = applySyncDoc(fresh, doc({ focus: { [DEV_A]: { "2026-12-18": 1200 } } }), DEV_A);
    expect(next.focusLog).toEqual({ "2026-12-18": 1200 });
  });

  it("does not disturb a running timer and returns the same object when nothing changes", () => {
    const running = { ...withProgress(), timer: { phase: "focus" as const, durationSec: 1500, remainingSec: 1500, endsAt: Date.now() + 60_000, creditedSec: 0 } };
    const next = applySyncDoc(running, doc({ settings: settings(5, 15) }), DEV_A);
    expect(next.timer).toBe(running.timer);
    const same = applySyncDoc(withProgress(), emptySyncDoc(), DEV_A);
    expect(hasUnsyncedChanges(same, emptySyncDoc(), DEV_A)).toBe(true);
    const synced = withProgress();
    expect(applySyncDoc(synced, toSyncDoc(synced, DEV_A), DEV_A)).toBe(synced);
  });

  it("stamps settings changes only when settings actually changed", () => {
    const s = createDefaultStudyHubState(60);
    expect(stampSettingsChange(s, { ...s, focusLog: { "2026-12-20": 60 } }, 1000).settingsUpdatedAt).toBe(0);
    expect(stampSettingsChange(s, { ...s, dailyCardGoal: 20 }, 1000).settingsUpdatedAt).toBe(1000);
  });
});

// ---------------------------------------------------------------------------
// API route with an in-memory table that enforces the unique constraint and
// compare-and-swap semantics of study_hub_states.
// ---------------------------------------------------------------------------

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const WS_A = "aaaaaaaa-1111-4000-8000-00000000000a";
const WS_B = "bbbbbbbb-1111-4000-8000-00000000000b";
const DEMO_WS = "10000000-0000-0000-0000-000000000001";

type Row = { id: string; user_id: string; workspace_id: string; state: any; revision: number; updated_at: string };
const table: { rows: Row[]; beforeUpdate?: () => void; missing?: boolean } = { rows: [] };
let session: string | null = USER_A;

const mocks = vi.hoisted(() => ({ authorizeWorkspace: vi.fn() }));
vi.mock("@/lib/supabase/auth", () => ({ authorizeWorkspace: mocks.authorizeWorkspace }));
vi.mock("@/lib/supabase/admin", () => ({
  isSupabaseAdminConfigured: () => true,
  getSupabaseAdmin: () => ({
    from: () => {
      const filters: Record<string, unknown> = {};
      const missing = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.study_hub_states' in the schema cache" } };
      const match = () => table.rows.filter((r) => Object.entries(filters).every(([k, v]) => (r as any)[k] === v));
      const q: any = {
        select: () => q,
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => (table.missing ? missing : { data: match()[0] ?? null, error: null }),
        insert: (values: any) => ({
          select: () => ({
            single: async () => {
              if (table.missing) return missing;
              if (table.rows.some((r) => r.user_id === values.user_id && r.workspace_id === values.workspace_id)) {
                return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
              }
              const row = { id: `row-${table.rows.length + 1}`, revision: 1, updated_at: new Date().toISOString(), ...values };
              table.rows.push(row);
              return { data: row, error: null };
            },
          }),
        }),
        update: (values: any) => {
          const uq: any = {
            eq: (k: string, v: unknown) => ((filters[k] = v), uq),
            select: async () => {
              table.beforeUpdate?.();
              table.beforeUpdate = undefined;
              const hit = match();
              for (const r of hit) Object.assign(r, values, { updated_at: new Date().toISOString() });
              return { data: hit.map((r) => ({ revision: r.revision, updated_at: r.updated_at })), error: null };
            },
          };
          return uq;
        },
      };
      return q;
    },
  }),
}));

const { GET, PUT } = await import("@/app/api/study-hub/sync/route");

const owners: Record<string, string> = { [WS_A]: USER_A, [WS_B]: USER_B };
const put = (workspaceId: string, body: unknown) =>
  PUT(new Request("http://localhost:3000/api/study-hub/sync", { method: "PUT", body: JSON.stringify({ workspaceId, doc: body }) }));
const get = (workspaceId: string) => GET(new Request(`http://localhost:3000/api/study-hub/sync?workspaceId=${workspaceId}`));

describe("PUT/GET /api/study-hub/sync", () => {
  beforeEach(() => {
    table.rows = [];
    table.missing = false;
    session = USER_A;
    mocks.authorizeWorkspace.mockImplementation(async (ws: string) => {
      if (ws === DEMO_WS) return { ok: true, userId: session ?? "demo", isDemo: true };
      if (!session) return { ok: false, status: 401, error: "Unauthorized" };
      if (owners[ws] !== session) return { ok: false, status: 403, error: "Forbidden" };
      return { ok: true, userId: session, isDemo: false };
    });
  });

  it("creates on first upload (local→cloud upgrade) and returns the merged document", async () => {
    const res = await put(WS_A, doc({ focus: { [DEV_A]: { "2026-12-20": 600 } }, cards: { c1: card(2) } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.revision).toBe(1);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].user_id).toBe(USER_A);
    const g = await (await get(WS_A)).json();
    expect(g.doc.focus[DEV_A]["2026-12-20"]).toBe(600);
  });

  it("a stale device's upload merges instead of overwriting another device's progress", async () => {
    await put(WS_A, doc({ focus: { [DEV_A]: { "2026-12-20": 600 } }, cards: { c1: card(3) } }));
    const res = await put(WS_A, doc({ focus: { [DEV_B]: { "2026-12-20": 300 } }, cards: { c1: card(1) } }));
    const body = await res.json();
    expect(body.revision).toBe(2);
    expect(body.doc.focus).toEqual({ [DEV_A]: { "2026-12-20": 600 }, [DEV_B]: { "2026-12-20": 300 } });
    expect(body.doc.cards.c1.reviews).toBe(3);
  });

  it("re-uploading the same document is a no-op (no revision bump)", async () => {
    const d = doc({ cards: { c1: card(1) } });
    await put(WS_A, d);
    const again = await (await put(WS_A, d)).json();
    expect(again.unchanged).toBe(true);
    expect(again.revision).toBe(1);
  });

  it("handles a concurrent write between read and compare-and-swap by re-merging", async () => {
    await put(WS_A, doc({ cards: { c1: card(1) } }));
    table.beforeUpdate = () => {
      // Another device wins the race.
      Object.assign(table.rows[0], { state: doc({ cards: { c1: card(1), c9: card(7) } }), revision: 2 });
    };
    const body = await (await put(WS_A, doc({ cards: { c2: card(2) } }))).json();
    expect(body.revision).toBe(3);
    expect(Object.keys(body.doc.cards).sort()).toEqual(["c1", "c2", "c9"]);
  });

  it("handles two devices creating the row at the same time (unique violation → merge)", async () => {
    const [r1, r2] = await Promise.all([put(WS_A, doc({ cards: { c1: card(1) } })), put(WS_A, doc({ cards: { c2: card(1) } }))]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(table.rows).toHaveLength(1);
    expect(Object.keys(table.rows[0].state.cards).sort()).toEqual(["c1", "c2"]);
  });

  it("rejects hostile cross-user requests and never writes", async () => {
    session = USER_B;
    expect((await put(WS_A, doc({ cards: { c1: card(9) } }))).status).toBe(403);
    expect((await get(WS_A)).status).toBe(403);
    session = null;
    expect((await put(WS_A, doc({}))).status).toBe(401);
    expect((await get(WS_A)).status).toBe(401);
    expect(table.rows).toHaveLength(0);
  });

  it("ignores any user_id in the body; the row always belongs to the session user", async () => {
    session = USER_B;
    const res = await PUT(
      new Request("http://localhost:3000/api/study-hub/sync", {
        method: "PUT",
        body: JSON.stringify({ workspaceId: WS_B, userId: USER_A, user_id: USER_A, doc: doc({ cards: { c1: card(1) } }) }),
      })
    );
    expect(res.status).toBe(200);
    expect(table.rows[0].user_id).toBe(USER_B);
  });

  it("keeps the demo workspace local-only and validates input", async () => {
    expect((await put(DEMO_WS, doc({}))).status).toBe(400);
    expect((await get("not-a-uuid")).status).toBe(400);
    expect((await put(WS_A, { v: 99 })).status).toBe(400);
    const huge = await PUT(new Request("http://localhost:3000/api/study-hub/sync", { method: "PUT", body: "x".repeat(SYNC_LIMITS.bytes + 1) }));
    expect(huge.status).toBe(413);
    expect(table.rows).toHaveLength(0);
  });

  it("reports SYNC_UNAVAILABLE (503) until the migration is applied", async () => {
    table.missing = true;
    const res = await put(WS_A, doc({ cards: { c1: card(1) } }));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SYNC_UNAVAILABLE");
    expect((await get(WS_A)).status).toBe(503);
  });
});

describe("safe sign-out flush", () => {
  const store = new Map<string, string>();
  const localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("window", { localStorage, setTimeout, clearTimeout });
  });

  it("uploads each course, removes only confirmed copies, keeps failures and other users' data", async () => {
    const { flushStudyHubBeforeSignOut } = await import("@/lib/study-hub/sign-out");
    const progress = JSON.stringify({ ...createDefaultStudyHubState(60), focusLog: { "2026-12-20": 600 } });
    store.set(`gaplens_hub_v1:${USER_A}:${WS_A}`, progress);
    store.set(`gaplens_hub_v1:${USER_A}:${WS_A}:seen`, "123");
    store.set(`gaplens_hub_v1:${USER_A}:${WS_B}`, progress);
    store.set(`gaplens_hub_v1:${USER_B}:${WS_B}`, progress);
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const { workspaceId, doc: sent } = JSON.parse(init.body);
      expect(sent.focus[Object.keys(sent.focus)[0]]["2026-12-20"]).toBe(600);
      return new Response("{}", { status: workspaceId === WS_A ? 200 : 503 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await flushStudyHubBeforeSignOut(USER_A);
    expect(result).toEqual({ uploaded: 1, kept: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.has(`gaplens_hub_v1:${USER_A}:${WS_A}`)).toBe(false);
    expect(store.has(`gaplens_hub_v1:${USER_A}:${WS_A}:seen`)).toBe(false);
    expect(store.has(`gaplens_hub_v1:${USER_A}:${WS_B}`)).toBe(true); // upload failed: kept
    expect(store.has(`gaplens_hub_v1:${USER_B}:${WS_B}`)).toBe(true); // another account: untouched
    vi.unstubAllGlobals();
  });
});

describe("sync size bounds", () => {
  /** Every cap at its maximum with maximum-length values: the largest document merge can produce. */
  function worstCaseDoc(): StudyHubSyncDoc {
    const focus: Record<string, Record<string, number>> = {};
    for (let d = 0; d < SYNC_LIMITS.devices; d++) {
      const log: Record<string, number> = {};
      for (let i = 0; i < SYNC_LIMITS.daysPerDevice; i++) {
        const day = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
        log[day] = 86_400;
      }
      focus[`d-${String(d).padStart(62, "0")}`] = log;
    }
    const cards: Record<string, any> = {};
    for (let i = 0; i < SYNC_LIMITS.cards + 50; i++) {
      cards[`c${String(i).padStart(119, "0")}`] = { box: 5, dueOn: "2026-12-22", lastReviewedOn: "2026-12-21", reviews: 1_000_000, lapses: 1_000_000 };
    }
    const ids = (p: string) => Array.from({ length: SYNC_LIMITS.thoughtIds + 10 }, (_, i) => `${p}${String(i).padStart(99, "0")}`);
    const raw = { v: 1, focus, cards, settings: { ...settings(Date.now()), savedThoughtIds: ids("s"), dismissedThoughtIds: ids("d") } };
    return mergeSyncDocs(sanitizeSyncDoc(raw)!, sanitizeSyncDoc(raw)!);
  }

  it("the largest mergeable document still fits the API request limit", () => {
    const worst = worstCaseDoc();
    expect(Object.keys(worst.focus)).toHaveLength(SYNC_LIMITS.devices);
    expect(Object.keys(worst.cards)).toHaveLength(SYNC_LIMITS.cards);
    const body = JSON.stringify({ workspaceId: WS_A, doc: worst });
    expect(body.length).toBeLessThan(SYNC_LIMITS.bytes);
    if (process.env.GAPLENS_WRITE_WORST_CASE) {
      // Used by the PGlite validation to check the DB size constraint accepts it.
      require("node:fs").writeFileSync(process.env.GAPLENS_WRITE_WORST_CASE, canonicalJson(worst));
    }
  });

  it("the server refuses to store a merged document over the limit instead of failing in the DB", async () => {
    table.missing = false;
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 40; i++) big[`stored-${i}`] = card(1);
    table.rows = [{ id: "row-1", user_id: USER_A, workspace_id: WS_A, state: { v: 1, focus: {}, cards: big, settings: null }, revision: 1, updated_at: "" }];
    session = USER_A;
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    const original = SYNC_LIMITS.bytes;
    (SYNC_LIMITS as { bytes: number }).bytes = 2000; // small upload passes; merged document (~4 KB) does not
    try {
      const res = await put(WS_A, doc({ cards: { c1: card(1) } }));
      expect((await res.clone().json()).code).toBe("SYNC_TOO_LARGE");
      expect(res.status).toBe(413);
      expect(table.rows[0].revision).toBe(1);
    } finally {
      (SYNC_LIMITS as { bytes: number }).bytes = original;
    }
  });
});
