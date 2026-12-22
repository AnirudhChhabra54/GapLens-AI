"use client";

import { useEffect } from "react";
import { FOCUS_HEARTBEAT_MS, focusHeartbeatKey, studyHubStorageKey } from "@/lib/study-hub/store";

export function readFocusHeartbeat(storageKey: string | null): number | null {
  if (!storageKey) return null;
  try {
    const n = Number(window.localStorage.getItem(focusHeartbeatKey(storageKey)));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeFocusHeartbeat(storageKey: string | null, now: number = Date.now()): void {
  if (!storageKey) return;
  try {
    window.localStorage.setItem(focusHeartbeatKey(storageKey), String(now));
  } catch {
    // Storage blocked: closed-tab credit falls back to the phase end time.
  }
}

function timerIsRunning(storageKey: string): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return false;
    return typeof JSON.parse(raw)?.timer?.endsAt === "number";
  } catch {
    return false;
  }
}

/**
 * While any signed-in page is open and a focus/break phase is running, record
 * that someone is present. Deliberately does NOT write on mount, so a page
 * reopened after the phase ended can still detect the unattended gap.
 */
export function useFocusHeartbeat(userId: string | null | undefined, workspaceId: string | null | undefined) {
  const key = studyHubStorageKey(userId, workspaceId);
  useEffect(() => {
    if (!key) return;
    const beat = () => {
      if (timerIsRunning(key)) writeFocusHeartbeat(key);
    };
    const id = window.setInterval(beat, FOCUS_HEARTBEAT_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") beat();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", beat);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", beat);
    };
  }, [key]);
}
