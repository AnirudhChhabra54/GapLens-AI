"use client";

// ==============================================================================
// GapLens AI — Command palette (⌘K / Ctrl+K)
// Accessible combobox: arrow keys move, Enter runs, Escape closes, focus is
// restored to the element that opened it.
// ==============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarCheck2,
  FolderGit2,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Plus,
  Printer,
  Search,
  Settings,
  Stethoscope,
  Target,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { cn } from "@/lib/utils";
import { filterCommands } from "@/lib/command-search";

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  hint?: string;
  keywords?: string;
  icon: LucideIcon;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onOpenSettings,
  onNewCourse,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onNewCourse: () => void;
}) {
  const router = useRouter();
  const { topics, workspaces, workspace, switchWorkspace, openCopilot } = useWorkspace();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = (href: string) => () => router.push(href);
    const list: PaletteCommand[] = [
      { id: "nav-study", label: "Study hub", group: "Go to", icon: Target, keywords: "today home next actions", run: go("/study") },
      { id: "nav-dashboard", label: "Overview", group: "Go to", icon: LayoutDashboard, keywords: "dashboard coverage", run: go("/dashboard") },
      { id: "nav-materials", label: "Course materials", group: "Go to", icon: FolderGit2, keywords: "upload documents graph prerequisites", run: go("/materials") },
      { id: "nav-diagnostic", label: "Diagnostic lab", group: "Go to", icon: Stethoscope, keywords: "quiz test assess", run: go("/diagnostic") },
      { id: "nav-gaps", label: "Learning gaps", group: "Go to", icon: BarChart3, keywords: "gap report blind spots mastery", run: go("/gap-report") },
      { id: "nav-planner", label: "Study plan", group: "Go to", icon: CalendarCheck2, keywords: "planner schedule revision", run: go("/planner") },
      { id: "act-focus", label: "Start a focus session", group: "Actions", icon: Timer, keywords: "pomodoro timer", run: go("/study#focus") },
      { id: "act-review", label: "Review due cards", group: "Actions", icon: Layers, keywords: "flashcards spaced retrieval recall", run: go("/study#review") },
      { id: "act-pack", label: "Print or download study pack", group: "Actions", icon: Printer, keywords: "export pdf revision sheet", run: go("/study/pack") },
      { id: "act-copilot", label: "Ask the study assistant", group: "Actions", icon: MessageSquare, keywords: "copilot chat help", run: () => openCopilot() },
      { id: "act-settings", label: "Course settings", group: "Actions", icon: Settings, keywords: "exam date budget minutes", run: onOpenSettings },
      { id: "act-new-course", label: "Add a course workspace", group: "Actions", icon: Plus, keywords: "new create", run: onNewCourse },
    ];
    for (const w of workspaces) {
      if (w.id === workspace?.id) continue;
      list.push({ id: `ws-${w.id}`, label: `Switch to ${w.title}`, group: "Courses", icon: BookOpen, keywords: "workspace course", run: () => void switchWorkspace(w.id) });
    }
    for (const t of topics) {
      list.push({
        id: `topic-${t.id}`,
        label: t.title,
        group: "Retest a topic",
        hint: t.classification && t.classification !== "unassessed" ? `${Math.round(t.current_mastery ?? 0)}%` : "Not assessed",
        icon: Stethoscope,
        keywords: `${t.unit_module ?? ""} retest topic`,
        run: go(`/diagnostic?mode=retest&topicId=${encodeURIComponent(t.id)}`),
      });
    }
    return list;
  }, [router, topics, workspaces, workspace?.id, switchWorkspace, openCopilot, onOpenSettings, onNewCourse]);

  const results = useMemo(() => filterCommands(commands, query).slice(0, 40), [commands, query]);

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement as HTMLElement | null;
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (returnFocus.current) {
      // Restore focus only if the command didn't move it (e.g. into a dialog it opened).
      const previous = returnFocus.current;
      returnFocus.current = null;
      window.setTimeout(() => {
        const activeEl = document.activeElement;
        if ((!activeEl || activeEl === document.body) && previous.isConnected) previous.focus?.();
      }, 0);
    }
  }, [open]);


  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const runAt = (i: number) => {
    const cmd = results[i];
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAt(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      // Single focus stop: keep focus in the input while the dialog is open.
      e.preventDefault();
    }
  };

  let lastGroup = "";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-brandText-primary/30 backdrop-blur-[1px] p-3 pt-[12vh] sm:pt-[14vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-xl rounded-panel border border-brandBorder bg-surface shadow-dialog overflow-hidden animate-card-in"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2.5 px-4 border-b border-brandBorder">
          <Search className="h-4 w-4 text-brandText-muted shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
            aria-autocomplete="list"
            aria-label="Search pages, actions and topics"
            placeholder="Search pages, actions and topics…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            className="flex-1 h-12 bg-transparent text-sm text-brandText-primary placeholder:text-brandText-muted focus:outline-none"
          />
          <kbd className="hidden sm:inline text-[10px] font-mono text-brandText-muted border border-brandBorder rounded px-1.5 py-0.5">Esc</kbd>
        </div>
        <ul id="command-palette-list" ref={listRef} role="listbox" aria-label="Results" className="max-h-[min(60vh,420px)] overflow-y-auto p-2">
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-brandText-muted" role="presentation">
              No matches for “{query}”.
            </li>
          )}
          {results.map((cmd, i) => {
            const header = !query.trim() && cmd.group !== lastGroup ? cmd.group : null;
            lastGroup = cmd.group;
            const Icon = cmd.icon;
            return (
              <React.Fragment key={cmd.id}>
                {header && (
                  <li role="presentation" className="px-3 pt-3 pb-1 text-[11px] font-medium text-brandText-muted first:pt-1">
                    {header}
                  </li>
                )}
                <li
                  id={`cmd-${cmd.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => runAt(i)}
                  className={cn(
                    "flex items-center gap-3 h-10 px-3 rounded-control cursor-pointer text-sm",
                    i === active ? "bg-accent-soft text-accent" : "text-brandText-primary"
                  )}
                >
                  <Icon className={cn("h-4 w-4 shrink-0", i === active ? "text-accent" : "text-brandText-muted")} strokeWidth={1.6} aria-hidden="true" />
                  <span className="flex-1 truncate">{cmd.label}</span>
                  {(cmd.hint || query.trim()) && (
                    <span className="text-xs text-brandText-muted tabular-nums shrink-0">
                      {query.trim() ? [cmd.group, cmd.hint].filter(Boolean).join(" \u00b7 ") : cmd.hint}
                    </span>
                  )}
                  {i === active && <ArrowRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
        <div className="hidden sm:flex items-center gap-4 px-4 h-9 border-t border-brandBorder text-[11px] text-brandText-muted">
          <span><kbd className="font-mono">↑</kbd> <kbd className="font-mono">↓</kbd> move</span>
          <span><kbd className="font-mono">Enter</kbd> open</span>
          <span><kbd className="font-mono">Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
