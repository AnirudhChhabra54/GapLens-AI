"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createDefaultStudyHubState,
  parseStudyHubState,
  stampSettingsChange,
  studyHubStorageKey,
  type StudyHubState,
} from "@/lib/study-hub/store";
import { applySyncDoc } from "@/lib/study-hub/sync";
import { fetchTransport, StudyHubSyncEngine, SYNC_TIMING, type SyncSnapshot } from "@/lib/study-hub/sync-engine";
import { getStudyHubDeviceId } from "@/lib/study-hub/device";

interface Entry {
  /** Storage key this state was loaded from; null until loaded. */
  key: string | null;
  state: StudyHubState;
}

export type { StudyHubSyncStatus } from "@/lib/study-hub/sync-engine";

export interface StudyHubSyncInfo extends SyncSnapshot {
  syncNow: () => void;
}

const KEEPALIVE_MAX_BYTES = 60_000;

/**
 * Per-user, per-workspace Study Hub state. localStorage is the source of truth
 * on each device (works offline, syncs across tabs); when `cloud` is true the
 * state is also merged with the user's cloud copy so progress follows them
 * across devices. State and the key it belongs to are stored together, so a
 * workspace/account switch can never write one course's progress under
 * another's key. `ready` is false until the stored state has been read.
 */
export function useStudyHub(
  userId: string | null | undefined,
  workspaceId: string | null | undefined,
  dailyStudyMinutes?: number | null,
  options: { cloud?: boolean } = {}
) {
  const key = studyHubStorageKey(userId, workspaceId);
  const cloud = !!options.cloud && !!key && !!workspaceId;
  const [entry, setEntry] = useState<Entry>(() => ({ key: null, state: createDefaultStudyHubState(dailyStudyMinutes) }));
  const [storageError, setStorageError] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncSnapshot>({ status: "local", lastSyncedAt: null, message: null });
  const minutesRef = useRef(dailyStudyMinutes);
  minutesRef.current = dailyStudyMinutes;
  const entryRef = useRef(entry);
  entryRef.current = entry;

  useEffect(() => {
    if (!key) return;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      setStorageError("This browser blocked local storage, so study progress will reset when you leave.");
    }
    setEntry({ key, state: parseStudyHubState(raw, minutesRef.current) });

    const onStorage = (event: StorageEvent) => {
      if (event.key === key && event.newValue) {
        setEntry({ key, state: parseStudyHubState(event.newValue, minutesRef.current) });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  useEffect(() => {
    if (!entry.key) return;
    try {
      window.localStorage.setItem(entry.key, JSON.stringify(entry.state));
    } catch {
      setStorageError("Could not save study progress on this device (storage full or blocked).");
    }
  }, [entry]);

  const ready = key !== null && entry.key === key;

  const update = useCallback(
    (fn: (prev: StudyHubState) => StudyHubState) =>
      setEntry((prev) => (prev.key === null ? prev : { key: prev.key, state: stampSettingsChange(prev.state, fn(prev.state), Date.now()) })),
    []
  );

  // ---------------------------------------------------------------- cloud sync
  const engineRef = useRef<StudyHubSyncEngine | null>(null);
  if (engineRef.current === null && typeof window !== "undefined") {
    engineRef.current = new StudyHubSyncEngine({
      transport: fetchTransport,
      getLocal: () => entryRef.current,
      applyCloud: (forKey, doc) =>
        setEntry((prev) => {
          if (prev.key !== forKey) return prev;
          const next = applySyncDoc(prev.state, doc, getStudyHubDeviceId());
          return next === prev.state ? prev : { key: forKey, state: next };
        }),
      onSnapshot: setSync,
      deviceId: getStudyHubDeviceId,
    });
  }

  // Start (or restart) sync when the course/account changes and local state is loaded.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.start(cloud && ready ? key : null, cloud && ready ? workspaceId ?? null : null);
    return () => engine.stop();
  }, [cloud, ready, key, workspaceId]);

  // Debounced upload after local edits (the engine ignores changes the cloud already has).
  useEffect(() => {
    if (cloud && ready) engineRef.current?.notifyLocalChange();
  }, [entry, cloud, ready]);

  // Refresh periodically and when the tab returns / network comes back; best-effort upload on hide.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !cloud || !ready) return;
    const onHide = () => {
      const pending = engine.pendingUpload();
      if (!pending) return;
      const body = JSON.stringify(pending);
      if (body.length > KEEPALIVE_MAX_BYTES) return;
      try {
        void fetch("/api/study-hub/sync", { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true });
      } catch {
        // best effort; the next visit syncs anyway
      }
    };
    const onVisibility = () => (document.visibilityState === "visible" ? engine.pull() : onHide());
    const onOnline = () => engine.online();
    const interval = window.setInterval(() => document.visibilityState === "visible" && engine.pull(), SYNC_TIMING.pullIntervalMs);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cloud, ready, key]);

  const syncNow = useCallback(() => engineRef.current?.syncNow(), []);

  return {
    state: entry.state,
    update,
    ready,
    storageKey: key,
    storageError,
    sync: { ...sync, syncNow } as StudyHubSyncInfo,
  };
}
