"use client";

// ==============================================================================
// GapLens AI — Grounded Study Assistant Drawer
// Proper fixed slide-over on desktop, full-viewport sheet on mobile.
// Renders all verified citations, distinguishes refusals from network errors,
// and supports retry without spoofing answers.
// ==============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2, RotateCcw, Send, X } from "lucide-react";
import { CitationBadge } from "@/components/citation-badge";
import { useWorkspace } from "@/components/workspace-context";
import { DEMO_CHUNKS } from "@/lib/demo/os-cs301-fixture";
import { processCopilotChat } from "@/lib/algorithms/copilot";
import { readJsonResponse } from "@/lib/http";
import type { CopilotChatResponse } from "@/types/planner";
import { cn } from "@/lib/utils";
import { Button, GapLensMark } from "@/components/ui/design-system";

interface CitationSummary {
  documentName?: string | null;
  pageStart?: number | null;
  pageEnd?: number | null;
  sectionHeading?: string | null;
  quote?: string | null;
  isQuoteVerified?: boolean;
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  isGrounded?: boolean;
  citations?: CitationSummary[];
  outOfScope?: boolean;
  error?: boolean;
  retryText?: string;
}

const DEFAULT_SUGGESTIONS = [
  "Explain TLB miss handling in virtual memory",
  "How does Banker's Algorithm guarantee a safe state?",
  "Why does Peterson's algorithm need memory barriers?",
];

interface CopilotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTopicId?: string;
  activeTopicTitle?: string;
  className?: string;
}

function renderInline(text: string): React.ReactNode[] {
  const normalized = text.replace(/<br\s*\/?>/gi, "\n");
  const lines = normalized.split("\n");
  const out: React.ReactNode[] = [];

  lines.forEach((line, lineIdx) => {
    if (lineIdx > 0) out.push(<br key={`br-${lineIdx}`} />);
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
    const parts = line.split(tokenRegex);
    parts.forEach((part, partIdx) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        out.push(
          <strong key={`b-${lineIdx}-${partIdx}`} className="font-semibold text-brandText-primary">
            {part.slice(2, -2)}
          </strong>
        );
      } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        out.push(
          <code
            key={`c-${lineIdx}-${partIdx}`}
            className="font-mono text-[11px] bg-surface border border-brandBorder rounded px-1 py-0.5 text-brandText-primary"
          >
            {part.slice(1, -1)}
          </code>
        );
      } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        out.push(part.slice(1, -1));
      } else if (part) {
        out.push(part);
      }
    });
  });

  return out;
}

function FormattedAssistantMessage({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-brandBorder my-2" />);
      i += 1;
      continue;
    }

    // Heading (### Heading)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <p key={`h-${i}`} className="font-semibold text-brandText-primary text-[13px] pt-1">
          {renderInline(headingMatch[2])}
        </p>
      );
      i += 1;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && i + 1 < lines.length) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|") && lines[i].trim().endsWith("|")) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const rows = tableLines
        .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
        .map((l) =>
          l
            .slice(1, -1)
            .split("|")
            .map((cell) => cell.trim())
        );

      if (rows.length > 0) {
        blocks.push(
          <div key={`tbl-${i}`} className="overflow-x-auto my-2 rounded border border-brandBorder bg-surface">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-surface-subtle border-b border-brandBorder">
                  {rows[0].map((cell, ci) => (
                    <th key={ci} className="px-2 py-1.5 font-medium text-brandText-primary">
                      {renderInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-brandBorder">
                {rows.slice(1).map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-2 py-1.5 align-top text-brandText-secondary">
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-4 space-y-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-4 space-y-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    blocks.push(<p key={`p-${i}`}>{renderInline(trimmed)}</p>);
    i += 1;
  }

  return <div className="space-y-2">{blocks}</div>;
}

function buildGreeting(courseTitle: string, topicTitle?: string): Message {
  const scopeNote = topicTitle
    ? `Currently focused on ${topicTitle}. Ask a question about this topic or any indexed material in ${courseTitle}.`
    : `Grounded in your indexed notes and syllabus for ${courseTitle}. Ask a question about a concept, citation, or learning gap.`;
  return {
    id: `greeting-${courseTitle}-${topicTitle || "all"}`,
    role: "assistant",
    content: scopeNote,
    isGrounded: true,
  };
}

export function CopilotDrawer({
  isOpen,
  onClose,
  activeTopicId,
  activeTopicTitle,
  className,
}: CopilotDrawerProps) {
  const { workspace, topics, documents, isDemo } = useWorkspace();
  const courseTitle = workspace?.title || (isDemo ? "Operating Systems (CS-301)" : "this course");
  const [messages, setMessages] = useState<Message[]>([buildGreeting(courseTitle, activeTopicTitle)]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep greeting context aligned when workspace changes
  useEffect(() => {
    setMessages([buildGreeting(courseTitle, activeTopicTitle)]);
  }, [workspace?.id, courseTitle, activeTopicTitle]);

  const suggestions = useMemo(() => {
    if (activeTopicTitle) {
      return [
        `Summarize the core mechanism of ${activeTopicTitle}`,
        `What common mistake do students make with ${activeTopicTitle}?`,
        `Show the source evidence for ${activeTopicTitle}`,
      ];
    }
    if (isDemo) {
      return DEFAULT_SUGGESTIONS;
    }
    if (topics && topics.length > 0) {
      return topics.slice(0, 3).map((t) => `Explain key concepts in ${t.title}`);
    }
    return [
      "What are the foundational topics in this course?",
      "Summarize the key objectives from my syllabus",
    ];
  }, [topics, isDemo, activeTopicTitle]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  const handleSend = async (rawText: string, appendUser = true) => {
    const messageText = rawText.trim();
    if (!messageText || loading) return;

    const historySnapshot = messages
      .filter((m) => !m.error && m.id.indexOf("greeting-") !== 0)
      .map((m) => ({ role: m.role, content: m.content }));

    if (appendUser) {
      setMessages((prev) => [
        ...prev,
        { id: `user-${Date.now()}`, role: "user", content: messageText },
      ]);
      setInput("");
    } else {
      setMessages((prev) => prev.filter((m) => !m.error));
    }

    setLoading(true);

    try {
      const res = await fetch("/api/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace?.id || "10000000-0000-0000-0000-000000000001",
          message: messageText,
          topicId: activeTopicId || undefined,
          history: historySnapshot,
          topics: (topics || []).map((t) => ({
            id: t.id,
            title: t.title,
            unitModule: t.unit_module,
            learningObjectives: t.learning_objectives,
          })),
          documents: (documents || []).map((d) => ({
            id: d.id,
            filename: d.filename,
            storagePath: d.storage_path,
            extractedText: (d as any).extracted_text,
          })),
        }),
      });

      const data = await readJsonResponse<CopilotChatResponse>(res);
      if (!res.ok || data.error) {
        throw new Error(data.error || "The study assistant could not process your request.");
      }

      const citations: CitationSummary[] = (data.citations || []).map((c) => ({
        documentName: c.documentName,
        pageStart: c.pageStart,
        pageEnd: c.pageEnd,
        sectionHeading: c.sectionHeading,
        quote: c.quote,
        isQuoteVerified: c.isQuoteVerified,
      }));

      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}`,
          role: "assistant",
          content: data.answer,
          isGrounded: !data.isRefusal,
          citations,
          outOfScope: data.isRefusal,
        },
      ]);
    } catch (err) {
      if (isDemo) {
        try {
          const fallbackResult = await processCopilotChat({
            message: messageText,
            chunks: DEMO_CHUNKS,
            topicTitle: activeTopicTitle,
          });
          setMessages((prev) => [
            ...prev,
            {
              id: `bot-${Date.now()}`,
              role: "assistant",
              content: fallbackResult.answer,
              isGrounded: !fallbackResult.isRefusal,
              citations: (fallbackResult.citations || []).map((c) => ({
                documentName: c.documentName,
                pageStart: c.pageStart,
                pageEnd: c.pageEnd,
                sectionHeading: c.sectionHeading,
                quote: c.quote,
                isQuoteVerified: c.isQuoteVerified,
              })),
              outOfScope: fallbackResult.isRefusal,
            },
          ]);
        } catch {
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              role: "assistant",
              content: "Unable to reach the study assistant right now. Try again in a moment.",
              error: true,
              retryText: messageText,
            },
          ]);
        }
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: "assistant",
            content:
              err instanceof Error
                ? err.message
                : "Unable to reach the study assistant. Check your connection and try again.",
            error: true,
            retryText: messageText,
          },
        ]);
      }
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Study assistant"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-brandText-primary/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel (desktop) / full-screen sheet (mobile) */}
      <div
        className={cn(
          "relative z-10 flex flex-col w-full sm:w-[460px] h-full bg-surface border-l border-brandBorder shadow-dialog",
          className
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-brandBorder px-5 py-4 bg-surface shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <GapLensMark size={22} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium text-brandText-primary">Study assistant</h2>
                <span className="text-xs text-brandText-muted truncate">Source-grounded</span>
              </div>
              <p className="text-xs text-brandText-muted truncate">
                {activeTopicTitle ? `Topic: ${activeTopicTitle}` : courseTitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 flex items-center justify-center rounded-control text-brandText-muted hover:text-brandText-primary hover:bg-surface-subtle transition-colors shrink-0"
            aria-label="Close study assistant"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Message List */}
        <div
          className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-sm"
          aria-live="polite"
        >
          {messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "flex flex-col gap-2 max-w-[92%]",
                m.role === "user" ? "ml-auto items-end" : "mr-auto items-start"
              )}
            >
              <div
                className={cn(
                  "px-3.5 py-2.5 rounded-card leading-relaxed text-[13px] w-full",
                  m.role === "user"
                    ? "bg-accent text-white"
                    : m.error
                    ? "bg-status-dangerSoft border border-[#E4C9C7] text-status-danger"
                    : m.outOfScope
                    ? "bg-warm-soft border border-[#DEC8BD] text-brandText-primary"
                    : "bg-surface-subtle border border-brandBorder text-brandText-primary"
                )}
              >
                {m.outOfScope && (
                  <div className="flex items-center gap-1.5 text-warm font-medium mb-1 text-xs">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Insufficient course evidence</span>
                  </div>
                )}

                {m.error && (
                  <div className="flex items-center gap-1.5 text-status-danger font-medium mb-1 text-xs">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Request failed</span>
                  </div>
                )}

                {m.role === "assistant" && !m.error ? (
                  <FormattedAssistantMessage content={m.content} />
                ) : (
                  <div className="whitespace-pre-wrap">{m.content}</div>
                )}

                {m.error && m.retryText && (
                  <button
                    type="button"
                    onClick={() => handleSend(m.retryText!, false)}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-status-danger hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                    <span>Retry</span>
                  </button>
                )}
              </div>

              {/* Render all returned citations */}
              {m.citations && m.citations.length > 0 && (
                <div className="w-full space-y-2">
                  {m.citations.map((c, idx) => (
                    <CitationBadge
                      key={`${m.id}-cite-${idx}`}
                      documentName={c.documentName}
                      pageStart={c.pageStart}
                      pageEnd={c.pageEnd}
                      sectionHeading={c.sectionHeading}
                      quote={c.quote}
                      isQuoteVerified={c.isQuoteVerified}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 text-brandText-muted text-xs py-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.75} />
              <span>Searching indexed materials and checking quotes...</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Suggested Prompts */}
        <div className="px-5 py-3 bg-surface-subtle/60 border-t border-brandBorder shrink-0 space-y-2">
          <p className="text-xs text-brandText-muted">Suggested questions</p>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((chip, idx) => (
              <button
                key={idx}
                type="button"
                disabled={loading}
                onClick={() => handleSend(chip)}
                className="rounded-control bg-surface hover:bg-surface-muted border border-brandBorder text-brandText-secondary hover:text-brandText-primary px-2.5 py-1.5 text-xs transition-colors text-left disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {/* Input Composer */}
        <div className="p-4 bg-surface border-t border-brandBorder shrink-0 space-y-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend(input);
            }}
            className="flex items-center gap-2"
          >
            <label htmlFor="study-assistant-input" className="sr-only">
              Ask a question about your course materials
            </label>
            <input
              ref={inputRef}
              id="study-assistant-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about your course material"
              className="flex-1 h-10 rounded-control border border-brandBorder bg-surface px-3 text-sm text-brandText-primary placeholder:text-brandText-muted focus:outline-none focus:border-accent"
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              className="h-10 px-3.5"
              disabled={!input.trim() || loading}
              aria-label="Send message"
            >
              <Send className="h-4 w-4" strokeWidth={1.6} />
            </Button>
          </form>
          <p className="text-xs text-brandText-muted text-center">
            Answers cite indexed course passages and abstain when evidence is missing
          </p>
        </div>
      </div>
    </div>
  );
}
