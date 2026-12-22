"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Coffee, Pause, Play, RotateCcw, SkipForward, Timer } from "lucide-react";
import { Button, ProgressBar } from "@/components/ui/design-system";
import {
  pauseTimer,
  resetTimer,
  setPresets,
  startTimer,
  tickTimer,
  timerRemainingSec,
  creditCutoff,
  type StudyHubState,
} from "@/lib/study-hub/store";
import { readFocusHeartbeat, writeFocusHeartbeat } from "@/hooks/use-focus-heartbeat";
import { toIsoDate } from "@/lib/study-hub/spaced-retrieval";
import { cn } from "@/lib/utils";

const PRESETS = [
  { focus: 25, rest: 5, label: "25 / 5" },
  { focus: 50, rest: 10, label: "50 / 10" },
  { focus: 15, rest: 3, label: "15 / 3" },
];

function formatClock(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function FocusTimer({
  state,
  update,
  disabled,
  focusTopic,
  storageKey,
}: {
  state: StudyHubState;
  update: (fn: (prev: StudyHubState) => StudyHubState) => void;
  disabled?: boolean;
  focusTopic?: string | null;
  storageKey?: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState("");
  const { timer } = state;
  const running = timer.endsAt !== null;
  const remaining = timerRemainingSec(timer, now);
  const elapsed = timer.durationSec - remaining;
  const isFresh = !running && timer.remainingSec === timer.durationSec;
  const originalTitle = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;
  const [awayNote, setAwayNote] = useState<string | null>(null);
  const announceCount = useRef(0);

  // Alternate an invisible suffix so repeated identical messages are re-announced.
  const announce = useCallback((message: string) => {
    announceCount.current += 1;
    setAnnouncement(announceCount.current % 2 ? message : `${message}\u200b`);
  }, []);

  // Focus time is attributed to the calendar day the phase actually ended on.
  const creditDay = (t: number, endsAt: number | null) => toIsoDate(new Date(endsAt !== null ? Math.min(t, endsAt) : t));

  // Tick once a second while running. Only a completed phase changes stored state.
  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const current = stateRef.current;
      const seen = readFocusHeartbeat(storageKeyRef.current ?? null);
      const dayFor = (timer: typeof current.timer) =>
        creditDay(creditCutoff(timer, t, seen), timer.endsAt);
      const result = tickTimer(current, t, dayFor(current.timer), seen);
      if (!result.completed) return;
      update((prev) => tickTimer(prev, t, dayFor(prev.timer), seen).state);
      const away = Math.round(result.unattendedSec / 60);
      announce(
        result.completed === "focus"
          ? away > 0
            ? `Focus session ended while GapLens was closed. ${away} unattended minute${away === 1 ? " was" : "s were"} not counted.`
            : "Focus session complete. Minutes saved. Break is ready when you are."
          : "Break over. Ready for the next focus session."
      );
      setAwayNote(
        result.completed === "focus" && away > 0
          ? `Your last session ended while GapLens was closed, so ${away} unattended minute${away === 1 ? "" : "s"} weren\u2019t counted.`
          : null
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [running, update, announce]);

  // Reflect the countdown in the tab title while running.
  useEffect(() => {
    if (originalTitle.current === null) originalTitle.current = document.title;
    if (running) {
      document.title = `${formatClock(remaining)} \u00b7 ${timer.phase === "focus" ? "Focus" : "Break"} \u2014 GapLens AI`;
    } else if (originalTitle.current) {
      document.title = originalTitle.current;
    }
  }, [running, remaining, timer.phase]);
  useEffect(
    () => () => {
      if (originalTitle.current) document.title = originalTitle.current;
    },
    []
  );

  const onPrimary = () => {
    const t = Date.now();
    setNow(t);
    const cur = stateRef.current.timer;
    const wasRunning = cur.endsAt !== null;
    const wasFresh = !wasRunning && cur.remainingSec === cur.durationSec;
    update((prev) => (prev.timer.endsAt !== null ? pauseTimer(prev, t, creditDay(t, prev.timer.endsAt)) : startTimer(prev, t)));
    if (!wasRunning) writeFocusHeartbeat(storageKeyRef.current ?? null, t);
    setAwayNote(null);
    announce(wasRunning ? "Paused." : wasFresh ? "Started." : "Resumed.");
  };
  const onReset = () => {
    const t = Date.now();
    setNow(t);
    update((prev) => resetTimer(prev, t, creditDay(t, prev.timer.endsAt)));
    announce("Timer reset. Focused minutes so far were kept.");
  };
  const onSwitch = () => {
    const t = Date.now();
    setNow(t);
    const next = stateRef.current.timer.phase === "focus" ? "break" : "focus";
    update((prev) => resetTimer(prev, t, creditDay(t, prev.timer.endsAt), prev.timer.phase === "focus" ? "break" : "focus"));
    announce(next === "break" ? "Switched to break." : "Switched to focus.");
  };

  const isBreak = timer.phase === "break";
  const primaryLabel = running ? "Pause" : isFresh ? (isBreak ? "Start break" : "Start focus") : "Resume";

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 text-xs font-medium",
            isBreak ? "bg-status-successSoft text-status-success" : "bg-accent-soft text-accent"
          )}
        >
          {isBreak ? <Coffee className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" /> : <Timer className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />}
          {isBreak ? "Break" : "Focus"}
          {running ? "" : isFresh ? " \u00b7 ready" : " \u00b7 paused"}
        </span>
        <div role="group" aria-label="Session length" className="flex items-center gap-1">
          {PRESETS.map((p) => {
            const active = state.focusMinutesPreset === p.focus && state.breakMinutesPreset === p.rest;
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                onClick={() => update((prev) => setPresets(prev, p.focus, p.rest))}
                className={cn(
                  "h-7 px-2 rounded-control text-[11px] tabular-nums font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  active ? "bg-surface-muted text-brandText-primary" : "text-brandText-muted hover:text-brandText-primary hover:bg-surface-subtle"
                )}
                title={`${p.focus} minute focus, ${p.rest} minute break`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="text-center space-y-1">
        <p
          role="timer"
          aria-label={`${Math.floor(remaining / 60)} minutes ${remaining % 60} seconds remaining`}
          className="text-5xl sm:text-6xl font-light tracking-tight tabular-nums text-brandText-primary"
        >
          {formatClock(remaining)}
        </p>
        <p className="text-xs text-brandText-muted min-h-[1rem] truncate">
          {focusTopic && !isBreak ? `Suggested focus: ${focusTopic}` : isBreak ? "Step away from the screen." : "\u00a0"}
        </p>
      </div>

      <ProgressBar
        value={elapsed}
        max={timer.durationSec}
        label={`${isBreak ? "Break" : "Focus"} session progress`}
        variant={isBreak ? "success" : "accent"}
      />

      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" onClick={onPrimary} disabled={disabled}>
          {running ? <Pause className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" /> : <Play className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />}
          {primaryLabel}
        </Button>
        <Button variant="secondary" onClick={onReset} disabled={disabled || isFresh}>
          <RotateCcw className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          Reset
        </Button>
        <Button variant="quiet" onClick={onSwitch} disabled={disabled}>
          <SkipForward className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          {isBreak ? "Skip to focus" : "Take a break"}
        </Button>
      </div>

      {awayNote && <p className="text-xs text-brandText-muted text-center">{awayNote}</p>}

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
