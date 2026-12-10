"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  CalendarCheck2,
  Check,
  Clock,
  GitBranch,
  Search,
  Target,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { Button, StatusBadge } from "@/components/ui/design-system";
import { cn } from "@/lib/utils";

type PreviewTab = "diagnosis" | "graph" | "plan";

export default function HomePage() {
  const router = useRouter();
  const { loginAsDemo } = useWorkspace();
  const prefersReducedMotion = useReducedMotion();
  const [previewTab, setPreviewTab] = useState<PreviewTab>("diagnosis");
  const [hovered, setHovered] = useState(false);

  const launchSampleCourse = () => {
    loginAsDemo();
    router.push("/dashboard");
  };

  return (
    <div className="bg-canvas text-brandText-primary">
      {/* 1. Asymmetric Editorial Hero */}
      <section className="border-b border-brandBorder">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
            {/* Left: Headline + concise copy + 1 primary & 1 secondary action */}
            <div className="lg:col-span-6 space-y-6">
              <h1 className="font-serif text-[40px] sm:text-[52px] lg:text-[60px] font-medium tracking-[-0.025em] leading-[1.08] text-brandText-primary">
                See the gaps.
                <br />
                Master what matters.
              </h1>

              <p className="text-base sm:text-[17px] text-brandText-secondary leading-relaxed max-w-lg">
                GapLens AI tests what you actually know against your course notes, surfaces high-confidence mistakes with textbook citations, and builds a daily study plan that fits the time you have.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  onClick={launchSampleCourse}
                >
                  <span>Explore sample course</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </Button>

                <Link
                  href="/login"
                  className="inline-flex items-center justify-center h-11 px-5 rounded-card bg-surface hover:bg-surface-subtle border border-brandBorder hover:border-brandBorder-strong text-sm font-medium text-brandText-primary transition-colors"
                >
                  Sign in
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-brandText-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-status-success" strokeWidth={1.75} />
                  Includes Operating Systems (CS-301) sample data
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-status-success" strokeWidth={1.75} />
                  Verified page-level citations
                </span>
              </div>
            </div>

            {/* Right: Interactive Layered Product Preview with subtle CSS 3D depth */}
            <div
              className="lg:col-span-6 spatial-stage"
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
            >
              <div
                className="spatial-plane rounded-feature border border-brandBorder bg-surface p-5 sm:p-6 shadow-card space-y-5"
                style={{
                  transform: prefersReducedMotion
                    ? "none"
                    : hovered
                    ? "rotateX(1deg) rotateY(-1deg) translateY(-2px)"
                    : "rotateX(3deg) rotateY(-4deg)",
                  transition: prefersReducedMotion ? "none" : "transform 360ms ease-out",
                }}
              >
                {/* Preview Tab Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-brandBorder">
                  <div>
                    <p className="text-xs text-brandText-muted">Sample course preview</p>
                    <p className="text-sm font-medium text-brandText-primary">
                      Operating Systems (CS-301)
                    </p>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Product preview views"
                    className="inline-flex items-center p-0.5 rounded-control bg-surface-subtle border border-brandBorder"
                  >
                    {(
                      [
                        { id: "diagnosis", label: "Diagnosis" },
                        { id: "graph", label: "Topic map" },
                        { id: "plan", label: "Study plan" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        role="tab"
                        type="button"
                        aria-selected={previewTab === tab.id}
                        onClick={() => setPreviewTab(tab.id)}
                        className={cn(
                          "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                          previewTab === tab.id
                            ? "bg-surface text-brandText-primary shadow-subtle"
                            : "text-brandText-secondary hover:text-brandText-primary"
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tab 1: Blind-Spot Diagnosis */}
                {previewTab === "diagnosis" && (
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium text-brandText-primary leading-snug">
                        Why is Peterson&apos;s algorithm not guaranteed to ensure mutual exclusion on modern multicore processors?
                      </p>
                      <StatusBadge variant="warm" label="High confidence" className="shrink-0" />
                    </div>

                    <div className="rounded-card bg-status-dangerSoft/60 border border-[#E4C9C7] p-3 text-xs space-y-1">
                      <p className="font-medium text-status-danger">Recorded answer (incorrect)</p>
                      <p className="text-brandText-primary">
                        &ldquo;It relies on busy waiting, which always leads to priority inversion.&rdquo;
                      </p>
                    </div>

                    <div className="rounded-r-control bg-surface-subtle/70 border border-brandBorder paper-rule-left px-3.5 py-3 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-medium text-brandText-primary">
                          <BookOpen className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                          Silberschatz OS Concepts
                        </span>
                        <span className="font-mono text-[11px] text-brandText-muted tabular-nums">
                          pp. 22–23
                        </span>
                      </div>
                      <p className="font-serif text-[13px] leading-relaxed text-brandText-secondary">
                        &ldquo;Without explicit memory barriers (memory fences) or atomic memory instructions, Peterson&apos;s algorithm is not guaranteed to work on modern multicore hardware due to CPU store buffer reordering.&rdquo;
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-xs text-brandText-muted pt-1">
                      <span>Suggested review: 15 min</span>
                      <span className="text-accent font-medium">Queued for today</span>
                    </div>
                  </div>
                )}

                {/* Tab 2: 3D Prerequisite Map Snapshot */}
                {previewTab === "graph" && (
                  <div className="space-y-4">
                    <div className="editorial-dot-grid rounded-card border border-brandBorder p-4 sm:p-5">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                        <div className="flex-1 rounded-control border border-[#E5D0C6] bg-surface p-3 shadow-subtle space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-brandText-muted">Module 2.1</span>
                            <span className="text-status-danger font-medium tabular-nums">35%</span>
                          </div>
                          <p className="text-xs font-medium text-brandText-primary">
                            Peterson&apos;s Algorithm
                          </p>
                          <p className="text-[11px] text-warm">Needs work · 1 gap</p>
                        </div>

                        <ArrowRight className="h-4 w-4 text-warm shrink-0 self-center rotate-90 sm:rotate-0" strokeWidth={1.6} />

                        <div className="flex-1 rounded-control border border-brandBorder bg-surface p-3 shadow-subtle space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-brandText-muted">Module 2.2</span>
                            <span className="text-status-success font-medium tabular-nums">88%</span>
                          </div>
                          <p className="text-xs font-medium text-brandText-primary">
                            Banker&apos;s Algorithm
                          </p>
                          <p className="text-[11px] text-brandText-muted">Downstream topic</p>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-brandText-secondary leading-relaxed">
                      Explore the full interactive 3D dependency map inside Course materials to orbit, zoom, trace blockers, and inspect how strengthening a root topic lifts downstream readiness.
                    </p>
                  </div>
                )}

                {/* Tab 3: Time-Boxed Study Plan */}
                {previewTab === "plan" && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs pb-2 border-b border-brandBorder">
                      <span className="font-medium text-brandText-primary">Today · 60 min daily budget</span>
                      <span className="font-mono text-accent tabular-nums">60 / 60 min packed</span>
                    </div>

                    {[
                      { title: "Memory fences & store buffer reordering", type: "Read source", mins: "20 min" },
                      { title: "TLB miss vs. page fault trap trace", type: "Practice drill", mins: "25 min" },
                      { title: "Peterson's algorithm quick retest", type: "Topic retest", mins: "15 min" },
                    ].map((row) => (
                      <div
                        key={row.title}
                        className="flex items-center justify-between gap-3 rounded-control border border-brandBorder bg-surface-subtle/50 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-brandText-primary truncate">{row.title}</p>
                          <p className="text-brandText-muted">{row.type}</p>
                        </div>
                        <span className="font-mono text-brandText-secondary shrink-0 tabular-nums">
                          {row.mins}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. How It Works */}
      <section id="how-it-works" className="border-b border-brandBorder bg-surface">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-12">
          <div className="max-w-xl space-y-3">
            <h2 className="font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-brandText-primary">
              A study loop grounded in your own syllabus
            </h2>
            <p className="text-sm sm:text-[15px] text-brandText-secondary leading-relaxed">
              Instead of guessing what to reread, work through four concrete steps backed by indexed course excerpts.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                num: "01",
                title: "Upload course materials",
                body: "Add PDF, Markdown, or text notes, syllabi, and past exam papers. Pages and headings stay intact for accurate quoting.",
              },
              {
                num: "02",
                title: "Map prerequisites",
                body: "Topics organize into an interactive 3D prerequisite graph so you can spot foundational concepts blocking later units.",
              },
              {
                num: "03",
                title: "Diagnose with confidence",
                body: "Answer questions anchored to your notes and rate how sure you are before any score or answer key is revealed.",
              },
              {
                num: "04",
                title: "Follow a realistic plan",
                body: "Adjust your available minutes per day and watch the scheduler repack priority tasks without overloading you.",
              },
            ].map((step) => (
              <div key={step.num} className="space-y-3 pt-4 border-t border-brandBorder-strong">
                <span className="font-mono text-xs text-accent tabular-nums">{step.num}</span>
                <h3 className="text-base font-medium text-brandText-primary">{step.title}</h3>
                <p className="text-sm text-brandText-secondary leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Core Capabilities */}
      <section className="border-b border-brandBorder bg-canvas">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-12">
          <div className="max-w-xl space-y-3">
            <h2 className="font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-brandText-primary">
              Built for evidence, not guesswork
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[
              {
                icon: Search,
                title: "Source-locked citations",
                body: "Every explanation, grading rubric, and assistant answer links back to retrieved passages with page numbers. When material lacks evidence, the assistant says so.",
              },
              {
                icon: Target,
                title: "Confidence calibration",
                body: "Recording certainty before revealing results separates shaky guesses from high-confidence mistakes that quietly cost exam marks.",
              },
              {
                icon: GitBranch,
                title: "Interactive 3D topic graph",
                body: "Inspect prerequisite chains spatially with orbit, pan, and zoom controls, or switch to a keyboard-accessible outline view at any time.",
              },
              {
                icon: CalendarCheck2,
                title: "Time-bounded scheduling",
                body: "Set a budget from 15 minutes to 24 hours per day. Completed tasks stay recorded while remaining work repacks cleanly around your schedule.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-panel border border-brandBorder bg-surface p-6 space-y-3 shadow-subtle"
                >
                  <div className="h-9 w-9 rounded-control bg-surface-subtle border border-brandBorder flex items-center justify-center text-accent">
                    <Icon className="h-4 w-4" strokeWidth={1.6} />
                  </div>
                  <h3 className="text-base font-medium text-brandText-primary">{item.title}</h3>
                  <p className="text-sm text-brandText-secondary leading-relaxed">{item.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Calm Closing CTA */}
      <section className="bg-surface">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 text-center space-y-5">
          <h2 className="font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-brandText-primary">
            Open the sample course workspace
          </h2>
          <p className="text-sm sm:text-[15px] text-brandText-secondary leading-relaxed max-w-lg mx-auto">
            Walk through the Operating Systems (CS-301) topic map, diagnostic lab, gap report, and study plan locally, or sign in to create your own course workspace.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Button type="button" variant="primary" size="lg" onClick={launchSampleCourse}>
              <span>Explore sample course</span>
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </Button>
            <Link
              href="/login?mode=signup"
              className="inline-flex items-center justify-center h-11 px-5 rounded-card bg-surface hover:bg-surface-subtle border border-brandBorder hover:border-brandBorder-strong text-sm font-medium text-brandText-primary transition-colors"
            >
              Create account
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
