// ==============================================================================
// GapLens AI — Safe sign-out for Study Hub progress (browser-only)
// Before the session ends, upload every course's local Study Hub state for
// this user. A local copy is removed only after the server confirmed it holds
// that progress; anything that could not be uploaded stays on this device
// (still scoped to this user's key), so sign-out never loses study progress.
// ==============================================================================

import { focusHeartbeatKey, parseStudyHubState, STUDY_HUB_STORAGE_PREFIX } from "./store";
import { getStudyHubDeviceId } from "./device";
import { hasUnsyncedChanges, toSyncDoc } from "./sync";

export interface SignOutFlushResult {
  uploaded: number;
  kept: number;
}

export async function flushStudyHubBeforeSignOut(userId: string, timeoutMs = 4000): Promise<SignOutFlushResult> {
  const result: SignOutFlushResult = { uploaded: 0, kept: 0 };
  let keys: string[] = [];
  try {
    const prefix = `${STUDY_HUB_STORAGE_PREFIX}:${userId}:`;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix) && !k.endsWith(":seen")) keys.push(k);
    }
  } catch {
    return result;
  }
  const deviceId = getStudyHubDeviceId();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await Promise.all(
      keys.map(async (key) => {
        const workspaceId = key.split(":")[2];
        const state = parseStudyHubState(window.localStorage.getItem(key));
        let safe = !hasUnsyncedChanges(state, null, deviceId); // nothing worth keeping
        if (!safe) {
          try {
            const res = await fetch("/api/study-hub/sync", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ workspaceId, doc: toSyncDoc(state, deviceId) }),
              signal: controller.signal,
            });
            safe = res.ok;
          } catch {
            safe = false;
          }
        }
        if (safe) {
          window.localStorage.removeItem(key);
          window.localStorage.removeItem(focusHeartbeatKey(key));
          result.uploaded += 1;
        } else {
          result.kept += 1;
        }
      })
    );
  } finally {
    window.clearTimeout(timer);
  }
  return result;
}
