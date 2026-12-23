"use client";

import { useEffect, useState } from "react";
import { combinedFocusLog, parseStudyHubState, studyHubStorageKey } from "@/lib/study-hub/store";

export interface StudyHubSnapshot {
  focusMinutes: number;
  cardsReviewed: number;
}

/**
 * Read-only totals from this course's Study Hub (all synced devices' focus
 * minutes, total card reviews). Never writes, so pages that only display
 * progress can't race the Study Hub itself. Updates on cross-tab changes.
 */
export function useStudyHubSnapshot(userId: string | null | undefined, workspaceId: string | null | undefined): StudyHubSnapshot {
  const key = studyHubStorageKey(userId, workspaceId);
  const [snap, setSnap] = useState<StudyHubSnapshot>({ focusMinutes: 0, cardsReviewed: 0 });
  useEffect(() => {
    if (!key) {
      setSnap({ focusMinutes: 0, cardsReviewed: 0 });
      return;
    }
    const read = () => {
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(key);
      } catch {
        // storage blocked: report no activity rather than guessing
      }
      const state = parseStudyHubState(raw);
      const seconds = Object.values(combinedFocusLog(state)).reduce((a, b) => a + b, 0);
      const reviews = Object.values(state.cards).reduce((a, c) => a + c.reviews, 0);
      setSnap({ focusMinutes: Math.floor(seconds / 60), cardsReviewed: reviews });
    };
    read();
    const onStorage = (e: StorageEvent) => e.key === key && read();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  return snap;
}
