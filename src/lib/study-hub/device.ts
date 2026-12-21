// ==============================================================================
// GapLens AI — Study Hub device id (browser-only)
// A random, non-identifying id per browser profile, so each device's focus
// minutes sync as their own grow-only log (see sync.ts).
// ==============================================================================

import { DEVICE_ID_RE } from "./store";

const DEVICE_KEY = "gaplens_device_id";
let memoryId: string | null = null;

function randomId(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c?.randomUUID) return `d-${c.randomUUID()}`;
  const bytes = new Uint8Array(16);
  c?.getRandomValues?.(bytes);
  return `d-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}${Date.now().toString(36)}`;
}

export function getStudyHubDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing && DEVICE_ID_RE.test(existing)) return existing;
    const id = memoryId ?? randomId();
    window.localStorage.setItem(DEVICE_KEY, id);
    memoryId = id;
    return id;
  } catch {
    // Storage blocked: stable for this page session only.
    memoryId ??= randomId();
    return memoryId;
  }
}
