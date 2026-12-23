"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  FolderGit2,
  Stethoscope,
  BarChart3,
  CalendarCheck2,
  MessageSquare,
  LogOut,
  Menu,
  X,
  Calendar,
  Settings,
  Plus,
  BookOpen,
  Search,
  Target,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { cn } from "@/lib/utils";
import { CopilotDrawer } from "@/components/copilot-drawer";
import { CommandPalette } from "@/components/command-palette";
import { useFocusHeartbeat } from "@/hooks/use-focus-heartbeat";
import { GapLensMark, InlineNotice, Button } from "@/components/ui/design-system";
import { OPEN_COURSE_SETTINGS_EVENT } from "@/lib/ui-events";

const NAV_ITEMS = [
  { href: "/study", label: "Study hub", icon: Target },
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/materials", label: "Course materials", icon: FolderGit2 },
  { href: "/diagnostic", label: "Diagnostic lab", icon: Stethoscope },
  { href: "/gap-report", label: "Learning gaps", icon: BarChart3 },
  { href: "/planner", label: "Study plan", icon: CalendarCheck2 },
];

function getFutureExamLabel(examDate: string | null | undefined, isDemo: boolean): string | null {
  if (!examDate) return isDemo ? "Sample course" : null;
  const parsed = new Date(`${examDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isDemo ? "Sample course" : null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((parsed.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return isDemo ? "Sample course data" : `Exam date passed (${examDate})`;
  }
  const formatted = parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return diffDays === 0 ? `Exam today (${formatted})` : `Exam ${formatted} · ${diffDays}d left`;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    workspace,
    workspaces,
    profile,
    isLoggedIn,
    isDemo,
    isHydrating,
    copilotOpen,
    copilotTopic,
    openCopilot,
    closeCopilot,
    loginAsDemo,
    logout,
    updateWorkspaceSettings,
    createWorkspace,
    switchWorkspace,
  } = useWorkspace();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newCourseOpen, setNewCourseOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  useFocusHeartbeat(isLoggedIn ? profile?.id : null, workspace?.id);

  const [newCourseTitle, setNewCourseTitle] = useState("");
  const [newCourseExamDate, setNewCourseExamDate] = useState("");
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [newCourseError, setNewCourseError] = useState<string | null>(null);

  const [settingsTitle, setSettingsTitle] = useState(workspace?.title || "");
  const [settingsExamDate, setSettingsExamDate] = useState(workspace?.exam_date || "");
  const [settingsMinutes, setSettingsMinutes] = useState(workspace?.daily_study_minutes || 60);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const isPublicRoute = pathname === "/" || pathname === "/login";

  useEffect(() => {
    if (!isHydrating && !isPublicRoute && !isLoggedIn) {
      router.replace("/login");
    }
  }, [isHydrating, isPublicRoute, isLoggedIn, router]);

  useEffect(() => {
    if (workspace) {
      setSettingsTitle(workspace.title || "");
      setSettingsExamDate(workspace.exam_date || "");
      setSettingsMinutes(workspace.daily_study_minutes || 60);
    }
  }, [workspace]);

  // Pages (e.g. the onboarding checklist) can ask to open course settings.
  useEffect(() => {
    if (isPublicRoute || !isLoggedIn) return;
    const open = () => {
      setSettingsError(null);
      setMobileMenuOpen(false);
      setSettingsOpen(true);
    };
    window.addEventListener(OPEN_COURSE_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_COURSE_SETTINGS_EVENT, open);
  }, [isPublicRoute, isLoggedIn]);

  // ⌘K / Ctrl+K toggles the command palette on signed-in pages
  useEffect(() => {
    if (isPublicRoute || !isLoggedIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMobileMenuOpen(false);
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPublicRoute, isLoggedIn]);

  // Escape key closes active mobile drawer or modal
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (settingsOpen) setSettingsOpen(false);
      else if (newCourseOpen) setNewCourseOpen(false);
      else if (mobileMenuOpen) setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, newCourseOpen, mobileMenuOpen]);

  if (!isPublicRoute && isHydrating) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="flex items-center gap-2.5 justify-center">
            <GapLensMark size={24} />
            <span className="text-sm font-medium text-brandText-primary">GapLens AI</span>
          </div>
          <div className="space-y-2.5 rounded-panel border border-brandBorder bg-surface p-6">
            <div className="h-3.5 w-2/5 rounded bg-surface-muted" />
            <div className="h-3 w-4/5 rounded bg-surface-subtle" />
            <div className="h-3 w-3/5 rounded bg-surface-subtle" />
          </div>
        </div>
      </div>
    );
  }

  if (!isPublicRoute && !isLoggedIn) {
    return null;
  }

  // Public Shell
  if (isPublicRoute) {
    return (
      <div className="min-h-screen flex flex-col bg-canvas text-brandText-primary">
        <header className="sticky top-0 z-40 border-b border-brandBorder bg-canvas/95 backdrop-blur-sm">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2.5 shrink-0">
              <GapLensMark size={24} />
              <span className="font-medium text-[15px] tracking-tight text-brandText-primary">
                GapLens AI
              </span>
            </Link>

            <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-5">
              <a
                href="/#how-it-works"
                className="hidden sm:inline text-sm text-brandText-secondary hover:text-brandText-primary transition-colors"
              >
                How it works
              </a>
              <Link
                href="/login"
                className="px-3 py-1.5 text-sm text-brandText-secondary hover:text-brandText-primary transition-colors whitespace-nowrap"
              >
                Sign in
              </Link>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  loginAsDemo();
                  router.push("/dashboard");
                }}
              >
                Explore sample course
              </Button>
            </nav>
          </div>
        </header>

        <main className="flex-1">{children}</main>

        <footer className="border-t border-brandBorder bg-surface py-8 text-xs text-brandText-muted">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <GapLensMark size={18} />
              <span className="font-medium text-brandText-primary">GapLens AI</span>
              <span className="text-brandBorder-strong">·</span>
              <span className="text-brandText-secondary">See the gaps. Master what matters.</span>
            </div>
            <div>Source-grounded study diagnostics and revision planning</div>
          </div>
        </footer>
      </div>
    );
  }

  const examContextLabel = getFutureExamLabel(workspace?.exam_date, isDemo);
  const displayAccountName = isDemo
    ? "Sample course session"
    : profile?.full_name || "Account";
  const displayAccountSub = isDemo
    ? "OS CS-301 local preview"
    : profile?.email || "";
  const accountInitial = isDemo
    ? "S"
    : (profile?.full_name || profile?.email || "A").charAt(0).toUpperCase();

  return (
    <div className="min-h-screen flex bg-canvas text-brandText-primary">
      {/* 1. Desktop Left Sidebar */}
      <aside className="hidden lg:flex print:!hidden w-[248px] flex-col fixed inset-y-0 z-30 border-r border-brandBorder bg-surface">
        <div className="h-[60px] px-5 flex items-center border-b border-brandBorder">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <GapLensMark size={24} />
            <span className="font-medium text-[15px] tracking-tight text-brandText-primary">
              GapLens AI
            </span>
          </Link>
        </div>

        {/* Active Course Switcher */}
        <div className="px-4 pt-4 pb-3 border-b border-brandBorder space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-brandText-muted">Course</span>
            <button
              type="button"
              onClick={() => {
                setNewCourseError(null);
                setNewCourseOpen(true);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>New</span>
            </button>
          </div>

          {workspaces.length > 1 ? (
            <select
              value={workspace?.id || ""}
              onChange={(e) => switchWorkspace(e.target.value)}
              aria-label="Switch active course workspace"
              className="w-full h-9 rounded-control border border-brandBorder bg-surface-subtle px-2.5 text-sm font-medium text-brandText-primary focus:border-accent focus:outline-none truncate"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-sm font-medium text-brandText-primary truncate" title={workspace?.title}>
              {workspace?.title || "Operating Systems (CS-301)"}
            </p>
          )}

          {isDemo && (
            <p className="text-xs text-brandText-muted">Sample course data</p>
          )}
        </div>

        {/* Main Navigation */}
        <nav aria-label="Workspace navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 h-9 px-3 rounded-control text-sm transition-[background-color,color] duration-150 ease-out",
                  isActive
                    ? "bg-accent-soft text-accent font-medium"
                    : "text-brandText-secondary hover:bg-surface-subtle hover:text-brandText-primary"
                )}
              >
                <Icon
                  className={cn("h-4 w-4 shrink-0", isActive ? "text-accent" : "text-brandText-muted")}
                  strokeWidth={1.6}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Account Footer */}
        <div className="p-4 border-t border-brandBorder space-y-3">
          <div className="flex items-center gap-2.5 px-1">
            <div className="h-8 w-8 rounded-full bg-surface-subtle border border-brandBorder flex items-center justify-center text-brandText-secondary text-xs font-medium shrink-0">
              {accountInitial}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-brandText-primary truncate">
                {displayAccountName}
              </p>
              {displayAccountSub && (
                <p className="text-xs text-brandText-muted truncate">{displayAccountSub}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              await logout();
              router.push("/");
            }}
            className="w-full flex items-center gap-2 h-8 px-2.5 rounded-control text-xs font-medium text-brandText-secondary hover:text-status-danger hover:bg-status-dangerSoft transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* 2. Main Content Area */}
      <div className="flex-1 lg:pl-[248px] print:!pl-0 flex flex-col min-h-screen min-w-0">
        <header className="print:hidden sticky top-0 z-20 h-[60px] border-b border-brandBorder bg-canvas/95 backdrop-blur-sm px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-10 w-10 -ml-1.5 flex items-center justify-center rounded-control border border-brandBorder bg-surface text-brandText-secondary hover:bg-surface-subtle shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" strokeWidth={1.6} />
            </button>

            <div className="flex items-center gap-2 text-xs text-brandText-muted min-w-0">
              <BookOpen className="h-3.5 w-3.5 text-brandText-muted shrink-0 hidden sm:block" strokeWidth={1.6} />
              <span className="font-medium text-brandText-secondary truncate">
                {workspace?.title || "Operating Systems (CS-301)"}
              </span>
              {examContextLabel ? (
                <>
                  <span className="text-brandBorder-strong hidden md:inline">·</span>
                  <span className="hidden md:inline-flex items-center gap-1 text-brandText-muted whitespace-nowrap tabular-nums">
                    <Calendar className="h-3 w-3" strokeWidth={1.6} />
                    <span>{examContextLabel}</span>
                  </span>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsError(null);
                    setSettingsOpen(true);
                  }}
                  className="hidden md:inline-flex items-center gap-1 text-accent hover:underline whitespace-nowrap"
                >
                  <span>Set exam date</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search and jump (Command K)"
              aria-keyshortcuts="Meta+K Control+K"
              className="inline-flex items-center gap-2 h-8 px-2.5 sm:pr-1.5 rounded-control border border-brandBorder bg-surface text-xs text-brandText-muted hover:border-brandBorder-strong hover:text-brandText-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              <span className="hidden md:inline">Search</span>
              <kbd className="hidden md:inline font-mono text-[10px] border border-brandBorder rounded px-1 py-px bg-surface-subtle">⌘K</kbd>
            </button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setSettingsError(null);
                setSettingsOpen(true);
              }}
              aria-label="Course settings"
            >
              <Settings className="h-3.5 w-3.5 text-brandText-secondary" strokeWidth={1.6} />
              <span className="hidden sm:inline">Settings</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openCopilot()}
              className="border-brandBorder-strong"
            >
              <MessageSquare className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
              <span className="hidden sm:inline">Ask study assistant</span>
              <span className="sm:hidden">Assistant</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 print:p-0 max-w-[1320px] print:max-w-none w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* 3. Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-brandText-primary/30 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-surface border-r border-brandBorder p-5 flex flex-col shadow-dialog z-10">
            <div className="flex items-center justify-between pb-4 border-b border-brandBorder">
              <div className="flex items-center gap-2">
                <GapLensMark size={22} />
                <span className="font-medium text-sm text-brandText-primary">GapLens AI</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="h-9 w-9 flex items-center justify-center rounded-control text-brandText-muted hover:bg-surface-subtle"
              >
                <X className="h-5 w-5" strokeWidth={1.6} />
              </button>
            </div>

            <div className="py-3 border-b border-brandBorder space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-brandText-muted">Active course</span>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setNewCourseError(null);
                    setNewCourseOpen(true);
                  }}
                  className="text-xs font-medium text-accent inline-flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>New</span>
                </button>
              </div>
              {workspaces.length > 1 ? (
                <select
                  value={workspace?.id || ""}
                  onChange={(e) => {
                    switchWorkspace(e.target.value);
                    setMobileMenuOpen(false);
                  }}
                  aria-label="Switch active course"
                  className="w-full h-10 rounded-control border border-brandBorder bg-surface-subtle px-2.5 text-sm font-medium text-brandText-primary"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.title}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-sm font-medium text-brandText-primary truncate">
                  {workspace?.title}
                </p>
              )}
              {isDemo && <p className="text-xs text-brandText-muted">Sample course data</p>}
            </div>

            <nav aria-label="Mobile workspace navigation" className="flex-1 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex items-center gap-3 h-11 px-3 rounded-control text-sm transition-colors",
                      isActive
                        ? "bg-accent-soft text-accent font-medium"
                        : "text-brandText-secondary hover:bg-surface-subtle hover:text-brandText-primary"
                    )}
                  >
                    <Icon
                      className={cn("h-4 w-4", isActive ? "text-accent" : "text-brandText-muted")}
                      strokeWidth={1.6}
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <div className="pt-4 border-t border-brandBorder space-y-3">
              <div className="px-1">
                <p className="text-xs font-medium text-brandText-primary truncate">
                  {displayAccountName}
                </p>
                {displayAccountSub && (
                  <p className="text-xs text-brandText-muted truncate">{displayAccountSub}</p>
                )}
              </div>
              <button
                type="button"
                onClick={async () => {
                  setMobileMenuOpen(false);
                  await logout();
                  router.push("/");
                }}
                className="w-full flex items-center gap-2 h-10 px-3 rounded-control text-sm font-medium text-status-danger hover:bg-status-dangerSoft transition-colors"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.6} />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3b. Command palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenSettings={() => {
          setSettingsError(null);
          setSettingsOpen(true);
        }}
        onNewCourse={() => {
          setNewCourseError(null);
          setNewCourseOpen(true);
        }}
      />

      {/* 4. Unified Study Copilot Drawer */}
      <CopilotDrawer
        isOpen={copilotOpen}
        onClose={closeCopilot}
        activeTopicId={copilotTopic?.id}
        activeTopicTitle={copilotTopic?.title}
      />

      {/* 5. Course Settings Modal */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brandText-primary/30 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-settings-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-panel border border-brandBorder bg-surface p-6 shadow-dialog space-y-4">
            <div className="flex items-center justify-between border-b border-brandBorder pb-3">
              <h2 id="course-settings-title" className="text-base font-medium text-brandText-primary">
                Course settings
              </h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:text-brandText-primary hover:bg-surface-subtle"
                aria-label="Close course settings"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            {settingsError && (
              <InlineNotice variant="danger">{settingsError}</InlineNotice>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSettingsError(null);
                setSavingSettings(true);
                try {
                  await updateWorkspaceSettings({
                    title: settingsTitle.trim() || undefined,
                    examDate: settingsExamDate ? settingsExamDate : null,
                    dailyStudyMinutes: Math.max(15, Math.min(1440, Number(settingsMinutes) || 60)),
                  });
                  setSettingsOpen(false);
                } catch (err) {
                  setSettingsError(
                    err instanceof Error ? err.message : "Could not save course settings."
                  );
                } finally {
                  setSavingSettings(false);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label htmlFor="settings-course-title" className="block text-xs font-medium text-brandText-primary mb-1.5">
                  Course title
                </label>
                <input
                  id="settings-course-title"
                  type="text"
                  value={settingsTitle}
                  onChange={(e) => setSettingsTitle(e.target.value)}
                  placeholder="Operating Systems (CS-301)"
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="settings-exam-date" className="block text-xs font-medium text-brandText-primary mb-1.5">
                  Exam date
                </label>
                <input
                  id="settings-exam-date"
                  type="date"
                  value={settingsExamDate}
                  onChange={(e) => setSettingsExamDate(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none tabular-nums"
                />
                <p className="text-xs text-brandText-muted mt-1">
                  Used by your study plan to calculate days remaining.
                </p>
              </div>

              <div>
                <label htmlFor="settings-daily-minutes" className="block text-xs font-medium text-brandText-primary mb-1.5">
                  Daily study budget (minutes)
                </label>
                <input
                  id="settings-daily-minutes"
                  type="number"
                  min={15}
                  max={1440}
                  step={5}
                  value={settingsMinutes}
                  onChange={(e) => setSettingsMinutes(Number(e.target.value))}
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none tabular-nums"
                  required
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-brandBorder">
                <Button type="button" variant="secondary" size="sm" onClick={() => setSettingsOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={savingSettings}>
                  {savingSettings ? "Saving..." : "Save settings"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. New Course Modal */}
      {newCourseOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brandText-primary/30 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-course-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewCourseOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-panel border border-brandBorder bg-surface p-6 shadow-dialog space-y-4">
            <div className="flex items-center justify-between border-b border-brandBorder pb-3">
              <h2 id="new-course-title" className="text-base font-medium text-brandText-primary">
                Add course workspace
              </h2>
              <button
                type="button"
                onClick={() => setNewCourseOpen(false)}
                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:text-brandText-primary hover:bg-surface-subtle"
                aria-label="Close new course modal"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            {newCourseError && (
              <InlineNotice variant="danger">{newCourseError}</InlineNotice>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newCourseTitle.trim()) return;
                setNewCourseError(null);
                setCreatingCourse(true);
                try {
                  const created = await createWorkspace({
                    title: newCourseTitle.trim(),
                    examDate: newCourseExamDate || null,
                    dailyStudyMinutes: 60,
                  });
                  if (created) {
                    setNewCourseTitle("");
                    setNewCourseExamDate("");
                    setNewCourseOpen(false);
                    router.push("/materials");
                  }
                } catch (err) {
                  setNewCourseError(
                    err instanceof Error ? err.message : "Could not create course workspace."
                  );
                } finally {
                  setCreatingCourse(false);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label htmlFor="new-course-name" className="block text-xs font-medium text-brandText-primary mb-1.5">
                  Course name
                </label>
                <input
                  id="new-course-name"
                  type="text"
                  value={newCourseTitle}
                  onChange={(e) => setNewCourseTitle(e.target.value)}
                  placeholder="Algorithms (CS-401)"
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor="new-course-exam" className="block text-xs font-medium text-brandText-primary mb-1.5">
                  Exam date (optional)
                </label>
                <input
                  id="new-course-exam"
                  type="date"
                  value={newCourseExamDate}
                  onChange={(e) => setNewCourseExamDate(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-control border border-brandBorder bg-surface focus:border-accent focus:outline-none tabular-nums"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-brandBorder">
                <Button type="button" variant="secondary" size="sm" onClick={() => setNewCourseOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={creatingCourse}>
                  {creatingCourse ? "Creating..." : "Create course"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
