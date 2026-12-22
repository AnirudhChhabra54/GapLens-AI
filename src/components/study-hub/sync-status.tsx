"use client";

import React from "react";
import { Cloud, CloudOff, Laptop, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import type { StudyHubSyncInfo } from "@/hooks/use-study-hub";
import { cn } from "@/lib/utils";

const LABEL: Record<StudyHubSyncInfo["status"], string> = {
  local: "Saved in this browser",
  connecting: "Connecting to cloud…",
  syncing: "Syncing…",
  pending: "Changes waiting to sync",
  synced: "Synced across your devices",
  offline: "Offline · saved on this device",
  unavailable: "Saved on this device · cloud sync not set up",
  "signed-out": "Session ended · saved on this device",
  error: "Sync paused · saved on this device",
};

function timeAgo(ts: number | null): string {
  if (!ts) return "";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

/** Compact, screen-reader friendly Study Hub sync indicator with a manual retry. */
export function SyncStatus({ sync, isSample }: { sync: StudyHubSyncInfo; isSample: boolean }) {
  const { status } = sync;
  if (isSample) return <span className="text-brandText-muted">Sample course · progress stays in this browser</span>;
  const Icon =
    status === "synced" ? Cloud
    : status === "syncing" || status === "connecting" ? Loader2
    : status === "offline" || status === "unavailable" || status === "signed-out" ? CloudOff
    : status === "error" ? TriangleAlert
    : status === "local" ? Laptop
    : RefreshCw;
  const canRetry = status !== "syncing" && status !== "connecting" && status !== "local";
  const tone =
    status === "synced" ? "text-status-success"
    : status === "error" || status === "signed-out" ? "text-status-warning"
    : "text-brandText-muted";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1" data-sync-status={status}>
      <span role="status" aria-live="polite" className={cn("inline-flex items-center gap-1.5", tone)} title={sync.message ?? undefined}>
        <Icon className={cn("h-3.5 w-3.5 shrink-0", (status === "syncing" || status === "connecting") && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
        <span>
          {LABEL[status]}
          {status === "synced" && sync.lastSyncedAt ? ` · ${timeAgo(sync.lastSyncedAt)}` : ""}
        </span>
      </span>
      {canRetry && (
        <button
          type="button"
          onClick={sync.syncNow}
          className="rounded-md px-1.5 py-0.5 font-medium text-accent hover:text-accent-hover underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          {status === "synced" || status === "pending" ? "Sync now" : "Retry"}
        </button>
      )}
      {sync.message && status !== "synced" && <span className="sr-only">{sync.message}</span>}
    </span>
  );
}
