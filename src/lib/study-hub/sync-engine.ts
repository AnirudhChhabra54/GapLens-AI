// ==============================================================================
// GapLens AI — Study Hub sync engine (framework-free, unit-tested)
// Drives pull/merge/push for one (user, course) at a time:
//   start()           initial pull, merge into local, upload what the cloud lacks
//   notifyLocalChange debounced upload after local edits
//   pull()            periodic / tab-visible refresh (respects backoff)
//   online()/syncNow  immediate retry
// Every start() opens a new generation; responses from an older generation
// (a course switched mid-request) are ignored and never block the new one.
// Local state stays the source of truth on the device; the engine only merges.
// ==============================================================================

import type { StudyHubState } from "./store";
import { hasUnsyncedChanges, sanitizeSyncDoc, toSyncDoc, type StudyHubSyncDoc } from "./sync";

export type StudyHubSyncStatus =
  | "local" // sample course or sync disabled: this browser only
  | "connecting"
  | "syncing"
  | "pending" // local changes waiting to upload
  | "synced"
  | "offline" // network down; will retry
  | "unavailable" // server has no sync table yet; local only, re-checked occasionally
  | "signed-out" // session expired; local copy kept
  | "error";

export interface SyncSnapshot {
  status: StudyHubSyncStatus;
  lastSyncedAt: number | null;
  message: string | null;
}

export type SyncOutcome =
  | { ok: true; doc: StudyHubSyncDoc }
  | { ok: false; status: StudyHubSyncStatus; message: string | null; retry: number | null };

export type SyncTransport = (method: "GET" | "PUT", workspaceId: string, doc?: StudyHubSyncDoc) => Promise<SyncOutcome>;

export const SYNC_TIMING = {
  debounceMs: 2500,
  pullIntervalMs: 60_000,
  unavailableRecheckMs: 5 * 60_000,
  backoffMs: [5_000, 15_000, 60_000, 180_000, 300_000],
  coalesceMs: 300,
} as const;

export interface SyncEngineDeps {
  transport: SyncTransport;
  /** Current local entry: the storage key it belongs to and its state. */
  getLocal: () => { key: string | null; state: StudyHubState };
  /** Merge a cloud document into the local state stored under `key`. */
  applyCloud: (key: string, doc: StudyHubSyncDoc) => void;
  onSnapshot: (snapshot: SyncSnapshot) => void;
  deviceId: () => string;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class StudyHubSyncEngine {
  private gen = 0;
  private key: string | null = null;
  private workspaceId: string | null = null;
  private cloudDoc: StudyHubSyncDoc | null = null;
  private inFlightGen = -1;
  private again = false;
  private failures = 0;
  private halted = false;
  private timer: unknown = null;
  private snapshot: SyncSnapshot = { status: "local", lastSyncedAt: null, message: null };
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly deps: SyncEngineDeps) {
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get status(): SyncSnapshot {
    return this.snapshot;
  }

  /** Begin syncing `key` (null stops syncing and reports local-only). */
  start(key: string | null, workspaceId: string | null): void {
    this.gen += 1;
    this.cancelTimer();
    Object.assign(this, { key, workspaceId, cloudDoc: null, again: false, failures: 0, halted: false });
    if (!key || !workspaceId) {
      this.emit({ status: "local", lastSyncedAt: null, message: null });
      return;
    }
    this.emit({ status: "connecting", lastSyncedAt: null, message: null });
    void this.run(true);
  }

  stop(): void {
    this.start(null, null);
  }

  /** Call after every local state change; uploads (debounced) only if the cloud lacks something. */
  notifyLocalChange(): void {
    if (!this.key || this.halted || !this.cloudDoc) return;
    const local = this.deps.getLocal();
    if (local.key !== this.key || !hasUnsyncedChanges(local.state, this.cloudDoc, this.deps.deviceId())) return;
    if (this.snapshot.status === "synced") this.emit({ ...this.snapshot, status: "pending" });
    if (this.snapshot.status !== "pending" && this.timer !== null) return; // a retry is already scheduled
    this.schedule(SYNC_TIMING.debounceMs, false);
  }

  /** Periodic or tab-visible refresh. Skipped while halted or while a retry/backoff is pending. */
  pull(): void {
    if (!this.key || this.halted || this.timer !== null) return;
    void this.run(true);
  }

  /** The network came back: retry right away. */
  online(): void {
    if (!this.key || this.halted) return;
    this.failures = 0;
    this.cancelTimer();
    void this.run(true);
  }

  /** User pressed "Sync now"/"Retry": clears halts and backoff. */
  syncNow(): void {
    if (!this.key) return;
    this.halted = false;
    this.failures = 0;
    this.cancelTimer();
    void this.run(true);
  }

  /** Body for a best-effort keepalive upload when the page is hidden; null when nothing is unsynced. */
  pendingUpload(): { workspaceId: string; doc: StudyHubSyncDoc } | null {
    if (!this.key || !this.workspaceId || this.halted || this.snapshot.status === "unavailable") return null;
    const local = this.deps.getLocal();
    if (local.key !== this.key || !hasUnsyncedChanges(local.state, this.cloudDoc, this.deps.deviceId())) return null;
    return { workspaceId: this.workspaceId, doc: toSyncDoc(local.state, this.deps.deviceId()) };
  }

  private emit(next: SyncSnapshot) {
    this.snapshot = next;
    this.deps.onSnapshot(next);
  }

  private cancelTimer() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(ms: number, pull: boolean) {
    this.cancelTimer();
    const gen = this.gen;
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (gen === this.gen) void this.run(pull);
    }, ms);
  }

  private async run(pull: boolean): Promise<void> {
    const gen = this.gen;
    const key = this.key;
    const workspaceId = this.workspaceId;
    if (!key || !workspaceId) return;
    if (this.inFlightGen === gen) {
      this.again = true;
      return;
    }
    if (this.deps.getLocal().key !== key) return; // local state for this course not loaded yet
    this.cancelTimer();
    this.inFlightGen = gen;
    if (this.cloudDoc) this.emit({ ...this.snapshot, status: "syncing" });
    const deviceId = this.deps.deviceId();
    let failure: Extract<SyncOutcome, { ok: false }> | null = null;
    try {
      if (pull || !this.cloudDoc) {
        const res = await this.deps.transport("GET", workspaceId);
        if (gen !== this.gen) return;
        if (res.ok) {
          this.cloudDoc = res.doc;
          this.deps.applyCloud(key, res.doc);
        } else failure = res;
      }
      if (!failure) {
        // Upload the latest local state; the server merges it into the cloud copy.
        const local = this.deps.getLocal();
        if (local.key === key && hasUnsyncedChanges(local.state, this.cloudDoc, deviceId)) {
          const res = await this.deps.transport("PUT", workspaceId, toSyncDoc(local.state, deviceId));
          if (gen !== this.gen) return;
          if (res.ok) {
            this.cloudDoc = res.doc;
            this.deps.applyCloud(key, res.doc);
          } else failure = res;
        }
      }
    } catch (e) {
      if (gen !== this.gen) return;
      failure = { ok: false, status: "error", message: e instanceof Error ? e.message : "Sync failed. Retrying.", retry: 0 };
    } finally {
      if (this.inFlightGen === gen) this.inFlightGen = -1;
    }

    if (!failure) {
      this.failures = 0;
      this.halted = false;
      this.emit({ status: "synced", lastSyncedAt: this.now(), message: null });
    } else {
      this.halted = failure.retry === null;
      this.emit({ ...this.snapshot, status: failure.status, message: failure.message });
      if (failure.retry !== null) {
        const backoff = SYNC_TIMING.backoffMs[Math.min(this.failures, SYNC_TIMING.backoffMs.length - 1)];
        this.failures += 1;
        this.schedule(failure.retry || backoff, true);
      }
    }
    if (this.again && !this.halted) {
      this.again = false;
      if (this.timer === null) this.schedule(SYNC_TIMING.coalesceMs, false);
    }
    // Edits made while this request was in flight.
    if (!failure) this.notifyLocalChange();
  }
}

/** Browser transport for /api/study-hub/sync. Maps responses to sync statuses. */
export const fetchTransport: SyncTransport = async (method, workspaceId, doc) => {
  let res: Response;
  try {
    res = await fetch(method === "GET" ? `/api/study-hub/sync?workspaceId=${encodeURIComponent(workspaceId)}` : "/api/study-hub/sync", {
      method,
      headers: method === "PUT" ? { "Content-Type": "application/json" } : undefined,
      body: method === "PUT" ? JSON.stringify({ workspaceId, doc }) : undefined,
      cache: "no-store",
    });
  } catch {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return {
      ok: false,
      status: offline ? "offline" : "error",
      message: offline ? "You're offline. Progress is saved on this device and will sync when you reconnect." : "Couldn't reach the server. Retrying.",
      retry: 0,
    };
  }
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON error page
  }
  return outcomeFor(res.status, body);
};

export function outcomeFor(status: number, body: any): SyncOutcome {
  if (status >= 200 && status < 300) {
    const doc = sanitizeSyncDoc(body?.doc);
    return doc ? { ok: true, doc } : { ok: false, status: "error", message: "The server sent an unreadable sync response.", retry: 0 };
  }
  if (status === 503 && body?.code === "SYNC_UNAVAILABLE") {
    return {
      ok: false,
      status: "unavailable",
      message: "Cloud sync isn't set up on this server yet. Progress is saved on this device.",
      retry: SYNC_TIMING.unavailableRecheckMs,
    };
  }
  if (status === 400 && body?.code === "DEMO_LOCAL_ONLY") return { ok: false, status: "local", message: null, retry: null };
  if (status === 401) {
    return { ok: false, status: "signed-out", message: "Your session ended. Progress is kept on this device; sign in again to sync it.", retry: null };
  }
  if (status === 403 || status === 404) {
    return { ok: false, status: "error", message: "This course isn't available to your account, so it can't sync.", retry: null };
  }
  if (status === 413) {
    return { ok: false, status: "error", message: "Study Hub data is too large to sync. Progress is saved on this device.", retry: null };
  }
  return { ok: false, status: "error", message: body?.error || "Sync failed. Retrying.", retry: 0 };
}
