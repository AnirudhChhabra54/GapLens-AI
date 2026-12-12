"use client";

// ==============================================================================
// GapLens AI — Interactive 3D Spatial Prerequisite & Knowledge Gap Explorer
// Pure React + CSS 3D transforms + directed SVG Bézier edges.
// Supports 3D/2D camera toggle, drag orbit/pan, zoom/reset, keyboard navigation,
// cascade unblock simulation, reduced-motion fallback, and inline edge editing.
// ==============================================================================

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Box,
  GitBranch,
  Hand,
  MessageSquare,
  Move3D,
  Plus,
  RotateCcw,
  Square,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { TopicPrerequisiteRow, TopicRow } from "@/types/database";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Card, EmptyState, InlineNotice, ProgressBar } from "@/components/ui/design-system";

interface PrerequisiteGraphProps {
  topics: TopicRow[];
  prerequisites: TopicPrerequisiteRow[];
  className?: string;
  onSelectTopic?: (topic: TopicRow) => void;
  onAddPrerequisite?: (topicId: string, prereqTopicId: string) => Promise<void> | void;
  onRemovePrerequisite?: (prereqId: string) => Promise<void> | void;
}

interface LayoutNode {
  topic: TopicRow;
  tier: number;
  x: number;
  y: number;
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 96;
const COL_GAP = 84;
const ROW_GAP = 28;
const CANVAS_PAD_X = 44;
const CANVAS_PAD_Y = 44;

const DEFAULT_3D_PITCH = 28;
const DEFAULT_3D_YAW = -10;

function computeTopologicalLayout(
  topics: TopicRow[],
  prerequisites: TopicPrerequisiteRow[]
): { nodes: LayoutNode[]; width: number; height: number } {
  if (topics.length === 0) {
    return { nodes: [], width: 640, height: 320 };
  }

  const topicIds = new Set(topics.map((t) => t.id));
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const t of topics) {
    incoming.set(t.id, []);
    outgoing.set(t.id, []);
    inDegree.set(t.id, 0);
  }

  for (const edge of prerequisites) {
    if (!topicIds.has(edge.prerequisite_topic_id) || !topicIds.has(edge.topic_id)) continue;
    if (edge.prerequisite_topic_id === edge.topic_id) continue;
    outgoing.get(edge.prerequisite_topic_id)!.push(edge.topic_id);
    incoming.get(edge.topic_id)!.push(edge.prerequisite_topic_id);
    inDegree.set(edge.topic_id, (inDegree.get(edge.topic_id) || 0) + 1);
  }

  // Kahn's topological tier assignment (safely handles legacy cycles)
  const tierMap = new Map<string, number>();
  const queue: string[] = [];
  for (const t of topics) {
    if ((inDegree.get(t.id) || 0) === 0) {
      tierMap.set(t.id, 0);
      queue.push(t.id);
    }
  }

  const processed = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    processed.add(id);
    const currentTier = tierMap.get(id) ?? 0;
    for (const nextId of outgoing.get(id) || []) {
      const candidate = currentTier + 1;
      if (candidate > (tierMap.get(nextId) ?? 0)) {
        tierMap.set(nextId, candidate);
      }
      const nextDeg = (inDegree.get(nextId) || 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg <= 0 && !processed.has(nextId)) {
        queue.push(nextId);
      }
    }
  }

  // Assign any remaining nodes (in case of cycles) to the next tier
  for (const t of topics) {
    if (!tierMap.has(t.id)) {
      const maxParentTier = Math.max(
        -1,
        ...(incoming.get(t.id) || []).map((pid) => tierMap.get(pid) ?? -1)
      );
      tierMap.set(t.id, maxParentTier + 1);
    }
  }

  // Group into tiers and sort within each tier by unit_module + order_index
  const tiers = new Map<number, TopicRow[]>();
  for (const t of topics) {
    const tier = tierMap.get(t.id) ?? 0;
    const list = tiers.get(tier) || [];
    list.push(t);
    tiers.set(tier, list);
  }

  const tierNumbers = Array.from(tiers.keys()).sort((a, b) => a - b);
  let maxRows = 1;
  for (const list of tiers.values()) {
    list.sort((a, b) => {
      const ua = a.unit_module || "";
      const ub = b.unit_module || "";
      if (ua !== ub) return ua.localeCompare(ub);
      return (a.order_index || 0) - (b.order_index || 0);
    });
    if (list.length > maxRows) maxRows = list.length;
  }

  const totalWidth =
    CANVAS_PAD_X * 2 +
    tierNumbers.length * NODE_WIDTH +
    Math.max(0, tierNumbers.length - 1) * COL_GAP;
  const totalHeight =
    CANVAS_PAD_Y * 2 +
    maxRows * NODE_HEIGHT +
    Math.max(0, maxRows - 1) * ROW_GAP;

  const nodes: LayoutNode[] = [];
  tierNumbers.forEach((tierNum, colIdx) => {
    const list = tiers.get(tierNum) || [];
    const colContentHeight =
      list.length * NODE_HEIGHT + Math.max(0, list.length - 1) * ROW_GAP;
    const startY = Math.round((totalHeight - colContentHeight) / 2);
    const x = CANVAS_PAD_X + colIdx * (NODE_WIDTH + COL_GAP);

    list.forEach((topic, rowIdx) => {
      nodes.push({
        topic,
        tier: tierNum,
        x,
        y: startY + rowIdx * (NODE_HEIGHT + ROW_GAP),
      });
    });
  });

  return {
    nodes,
    width: Math.max(totalWidth, 620),
    height: Math.max(totalHeight, 360),
  };
}

function statusMeta(classification: string | null | undefined): {
  label: string;
  dot: string;
  text: string;
  bg: string;
  barVariant: "success" | "warning" | "danger" | "accent";
} {
  switch (classification) {
    case "strong":
      return {
        label: "Strong",
        dot: "bg-status-success",
        text: "text-status-success",
        bg: "bg-status-successSoft",
        barVariant: "success",
      };
    case "medium":
      return {
        label: "Developing",
        dot: "bg-status-warning",
        text: "text-status-warning",
        bg: "bg-status-warningSoft",
        barVariant: "warning",
      };
    case "weak":
      return {
        label: "Needs work",
        dot: "bg-status-danger",
        text: "text-status-danger",
        bg: "bg-status-dangerSoft",
        barVariant: "danger",
      };
    default:
      return {
        label: "Not assessed",
        dot: "bg-brandText-muted",
        text: "text-brandText-muted",
        bg: "bg-surface-subtle",
        barVariant: "accent",
      };
  }
}

export function PrerequisiteGraph({
  topics,
  prerequisites,
  className,
  onSelectTopic,
  onAddPrerequisite,
  onRemovePrerequisite,
}: PrerequisiteGraphProps) {
  const prefersReducedMotion = useReducedMotion();
  const { openCopilot } = useWorkspace();

  const [selectedId, setSelectedId] = useState<string | null>(topics[0]?.id ?? null);
  const [newPrereqId, setNewPrereqId] = useState<string>("");
  const [savingEdge, setSavingEdge] = useState(false);
  const [edgeError, setEdgeError] = useState<string | null>(null);

  // Camera state: defaults to 2D flat if user prefers reduced motion
  const [is3D, setIs3D] = useState<boolean>(true);
  const [tool, setTool] = useState<"orbit" | "pan">("orbit");
  const [pitch, setPitch] = useState<number>(DEFAULT_3D_PITCH);
  const [yaw, setYaw] = useState<number>(DEFAULT_3D_YAW);
  const [zoom, setZoom] = useState<number>(0.88);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    pitch: number;
    yaw: number;
    panX: number;
    panY: number;
    mode: "orbit" | "pan";
    moved: boolean;
  } | null>(null);

  // Sync camera mode if user toggles OS reduced-motion preference
  useEffect(() => {
    if (prefersReducedMotion) {
      setIs3D(false);
      setPitch(0);
      setYaw(0);
    }
  }, [prefersReducedMotion]);

  // Keep selectedId synchronized when workspace topics change
  useEffect(() => {
    if (topics.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !topics.some((t) => t.id === selectedId)) {
      setSelectedId(topics[0].id);
    }
  }, [topics, selectedId]);

  const layout = useMemo(
    () => computeTopologicalLayout(topics, prerequisites),
    [topics, prerequisites]
  );

  const nodeMap = useMemo(
    () => new Map(layout.nodes.map((n) => [n.topic.id, n])),
    [layout.nodes]
  );

  const selectedTopic = useMemo(
    () => topics.find((t) => t.id === selectedId) || null,
    [topics, selectedId]
  );

  // Direct prerequisites & dependents
  const directPrereqIds = useMemo(() => {
    if (!selectedId) return new Set<string>();
    return new Set(
      prerequisites
        .filter((p) => p.topic_id === selectedId)
        .map((p) => p.prerequisite_topic_id)
    );
  }, [prerequisites, selectedId]);

  const directPrereqTopics = useMemo(
    () => topics.filter((t) => directPrereqIds.has(t.id)),
    [topics, directPrereqIds]
  );

  const directDependentTopics = useMemo(() => {
    if (!selectedId) return [];
    const depIds = new Set(
      prerequisites
        .filter((p) => p.prerequisite_topic_id === selectedId)
        .map((p) => p.topic_id)
    );
    return topics.filter((t) => depIds.has(t.id));
  }, [prerequisites, selectedId, topics]);

  // Transitive downstream cascade unblock simulator
  const cascade = useMemo(() => {
    if (!selectedId) {
      return { unlockedIds: new Set<string>(), unlockedTopics: [] as TopicRow[], projectedLift: 0 };
    }
    const visited = new Set<string>();
    const queue = [selectedId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of prerequisites) {
        if (edge.prerequisite_topic_id === curr && !visited.has(edge.topic_id) && edge.topic_id !== selectedId) {
          visited.add(edge.topic_id);
          queue.push(edge.topic_id);
        }
      }
    }
    const unlockedTopics = topics.filter((t) => visited.has(t.id));
    const rootTopic = topics.find((t) => t.id === selectedId);
    const rootGain = rootTopic ? Math.max(0, 85 - (rootTopic.current_mastery ?? 45)) : 0;
    const totalWeight =
      topics.reduce((sum, t) => sum + (t.exam_weight || 1 / Math.max(1, topics.length)), 0) || 1;
    const rootWeight = rootTopic?.exam_weight || 1 / Math.max(1, topics.length);
    const downstreamBoost = unlockedTopics.length * 2.5;
    const projectedLift = Number((rootGain * (rootWeight / totalWeight) + downstreamBoost).toFixed(1));
    return { unlockedIds: visited, unlockedTopics, projectedLift };
  }, [prerequisites, selectedId, topics]);

  const selectNode = (topic: TopicRow) => {
    setSelectedId(topic.id);
    setEdgeError(null);
    if (onSelectTopic) onSelectTopic(topic);
  };

  const toggle3D = (next3D: boolean) => {
    setIs3D(next3D);
    if (next3D && !prefersReducedMotion) {
      setPitch(DEFAULT_3D_PITCH);
      setYaw(DEFAULT_3D_YAW);
    } else {
      setPitch(0);
      setYaw(0);
    }
  };

  const resetView = () => {
    setZoom(0.88);
    setPan({ x: 0, y: 0 });
    if (is3D && !prefersReducedMotion) {
      setPitch(DEFAULT_3D_PITCH);
      setYaw(DEFAULT_3D_YAW);
    } else {
      setPitch(0);
      setYaw(0);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow button clicks to behave normally without hijacking focus
    const target = e.target as HTMLElement;
    if (target.closest("button, select, a")) return;
    const effectiveMode = e.shiftKey || !is3D ? "pan" : tool;
    setIsDragging(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      pitch,
      yaw,
      panX: pan.x,
      panY: pan.y,
      mode: effectiveMode,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      dragStartRef.current.moved = true;
    }

    if (dragStartRef.current.mode === "orbit" && is3D) {
      const nextYaw = Math.max(-32, Math.min(32, dragStartRef.current.yaw + dx * 0.14));
      const nextPitch = Math.max(0, Math.min(50, dragStartRef.current.pitch - dy * 0.14));
      setYaw(nextYaw);
      setPitch(nextPitch);
    } else {
      setPan({
        x: Math.max(-420, Math.min(420, dragStartRef.current.panX + dx)),
        y: Math.max(-280, Math.min(280, dragStartRef.current.panY + dy)),
      });
    }
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (topics.length === 0) return;
    const currentIdx = Math.max(0, layout.nodes.findIndex((n) => n.topic.id === selectedId));
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = layout.nodes[(currentIdx + 1) % layout.nodes.length];
      if (next) selectNode(next.topic);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prev = layout.nodes[(currentIdx - 1 + layout.nodes.length) % layout.nodes.length];
      if (prev) selectNode(prev.topic);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))));
    } else if (e.key === "-") {
      e.preventDefault();
      setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))));
    } else if (e.key === "0") {
      e.preventDefault();
      resetView();
    }
  };

  if (topics.length === 0) {
    return (
      <EmptyState
        icon={GitBranch}
        title="No topic dependency map yet"
        description="Upload a course syllabus and extract curriculum topics to inspect prerequisite pathways and downstream gaps."
        className={className}
      />
    );
  }

  return (
    <Card className={cn("p-0 overflow-hidden", className)}>
      {/* Header & Spatial Controls */}
      <div className="px-5 py-4 border-b border-brandBorder bg-surface flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h3 className="text-base font-medium text-brandText-primary flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-accent" strokeWidth={1.6} />
            <span>Prerequisite dependency map</span>
          </h3>
          <p className="text-xs text-brandText-secondary">
            {is3D
              ? "Drag to orbit in 3D, hold Shift while dragging to pan, or click any topic to inspect blockers. Keyboard: arrow keys move selection."
              : "Drag to pan, zoom to inspect pathways, or click any topic to view prerequisites. Keyboard: arrow keys move selection."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* 3D / 2D Camera Mode */}
          <div
            role="group"
            aria-label="Map view dimension"
            className="inline-flex items-center p-0.5 rounded-control bg-surface-subtle border border-brandBorder"
          >
            <button
              type="button"
              onClick={() => toggle3D(true)}
              aria-pressed={is3D}
              className={cn(
                "h-7 px-2.5 inline-flex items-center gap-1.5 rounded text-xs font-medium transition-colors",
                is3D
                  ? "bg-surface text-brandText-primary shadow-subtle"
                  : "text-brandText-secondary hover:text-brandText-primary"
              )}
            >
              <Box className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>3D spatial</span>
            </button>
            <button
              type="button"
              onClick={() => toggle3D(false)}
              aria-pressed={!is3D}
              className={cn(
                "h-7 px-2.5 inline-flex items-center gap-1.5 rounded text-xs font-medium transition-colors",
                !is3D
                  ? "bg-surface text-brandText-primary shadow-subtle"
                  : "text-brandText-secondary hover:text-brandText-primary"
              )}
            >
              <Square className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>2D flat</span>
            </button>
          </div>

          {/* Orbit / Pan Tool Toggle */}
          {is3D && (
            <div
              role="group"
              aria-label="Pointer interaction mode"
              className="inline-flex items-center p-0.5 rounded-control bg-surface-subtle border border-brandBorder"
            >
              <button
                type="button"
                onClick={() => setTool("orbit")}
                aria-pressed={tool === "orbit"}
                className={cn(
                  "h-7 px-2 inline-flex items-center gap-1 rounded text-xs font-medium transition-colors",
                  tool === "orbit"
                    ? "bg-surface text-brandText-primary shadow-subtle"
                    : "text-brandText-secondary hover:text-brandText-primary"
                )}
              >
                <Move3D className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Orbit</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("pan")}
                aria-pressed={tool === "pan"}
                className={cn(
                  "h-7 px-2 inline-flex items-center gap-1 rounded text-xs font-medium transition-colors",
                  tool === "pan"
                    ? "bg-surface text-brandText-primary shadow-subtle"
                    : "text-brandText-secondary hover:text-brandText-primary"
                )}
              >
                <Hand className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Pan</span>
              </button>
            </div>
          )}

          {/* Zoom Controls */}
          <div className="inline-flex items-center rounded-control border border-brandBorder bg-surface">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
              aria-label="Zoom out"
              className="h-8 w-8 flex items-center justify-center text-brandText-secondary hover:bg-surface-subtle rounded-l-control"
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <span className="px-2 text-xs text-brandText-secondary tabular-nums border-x border-brandBorder h-8 inline-flex items-center min-w-[46px] justify-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
              aria-label="Zoom in"
              className="h-8 w-8 flex items-center justify-center text-brandText-secondary hover:bg-surface-subtle"
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset view"
              title="Reset view (0)"
              className="h-8 w-8 flex items-center justify-center text-brandText-secondary hover:bg-surface-subtle border-l border-brandBorder rounded-r-control"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>

      {/* Legend Strip */}
      <div className="px-5 py-2.5 border-b border-brandBorder bg-surface-subtle/60 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-brandText-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-success" />
          Strong (80%+)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-warning" />
          Developing (55–79%)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-danger" />
          Needs work (&lt;55%)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-brandText-muted" />
          Not assessed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-accent" />
          Prerequisite
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-warm" />
          Unlocks downstream
        </span>
      </div>

      {/* 3D Spatial Viewport */}
      <div
        role="region"
        aria-label="Interactive prerequisite dependency graph"
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleStageKeyDown}
        className={cn(
          "spatial-stage editorial-dot-grid relative overflow-hidden min-h-[440px] flex items-center justify-center select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
          isDragging ? "cursor-grabbing" : is3D && tool === "orbit" ? "cursor-grab" : "cursor-move"
        )}
      >
        <div
          className="spatial-plane relative"
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotateX(${is3D && !prefersReducedMotion ? pitch : 0}deg) rotateY(${is3D && !prefersReducedMotion ? yaw : 0}deg)`,
            transition: isDragging || prefersReducedMotion ? "none" : "transform 300ms ease-out",
          }}
        >
          {/* Base shadow plate for subtle spatial elevation */}
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-panel border border-brandBorder/70 bg-surface/40 pointer-events-none"
            style={{
              transform: is3D && !prefersReducedMotion ? "translateZ(-14px)" : "translateZ(0)",
              boxShadow: is3D && !prefersReducedMotion ? "0 30px 60px rgba(37, 42, 46, 0.08)" : "none",
            }}
          />

          {/* Directed SVG Edges */}
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="absolute inset-0 pointer-events-none overflow-visible"
            aria-hidden="true"
            style={{ transform: "translateZ(4px)" }}
          >
            <defs>
              <marker
                id="gaplens-arrow-neutral"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7" fill="none" stroke="#C7C0B4" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
              <marker
                id="gaplens-arrow-accent"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7" fill="none" stroke="#4C6477" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
              <marker
                id="gaplens-arrow-warm"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7" fill="none" stroke="#85553F" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>

            {prerequisites.map((edge) => {
              const source = nodeMap.get(edge.prerequisite_topic_id);
              const target = nodeMap.get(edge.topic_id);
              if (!source || !target) return null;

              const sx = source.x + NODE_WIDTH;
              const sy = source.y + NODE_HEIGHT / 2;
              const tx = target.x;
              const ty = target.y + NODE_HEIGHT / 2;
              const deltaX = Math.max(48, Math.abs(tx - sx) * 0.5);
              const d =
                tx >= sx
                  ? `M ${sx} ${sy} C ${sx + deltaX} ${sy}, ${tx - deltaX} ${ty}, ${tx - 2} ${ty}`
                  : `M ${source.x + NODE_WIDTH / 2} ${source.y + NODE_HEIGHT} C ${source.x + NODE_WIDTH / 2} ${source.y + NODE_HEIGHT + 44}, ${target.x + NODE_WIDTH / 2} ${target.y - 44}, ${target.x + NODE_WIDTH / 2} ${target.y - 2}`;

              const isIncomingSelected = edge.topic_id === selectedId;
              const isCascadeEdge =
                edge.prerequisite_topic_id === selectedId ||
                (cascade.unlockedIds.has(edge.prerequisite_topic_id) &&
                  cascade.unlockedIds.has(edge.topic_id));

              const stroke = isCascadeEdge
                ? "#85553F"
                : isIncomingSelected
                ? "#4C6477"
                : "#C7C0B4";
              const strokeWidth = isCascadeEdge || isIncomingSelected ? 2.25 : 1.5;
              const marker = isCascadeEdge
                ? "url(#gaplens-arrow-warm)"
                : isIncomingSelected
                ? "url(#gaplens-arrow-accent)"
                : "url(#gaplens-arrow-neutral)";
              const opacity =
                selectedId && !isCascadeEdge && !isIncomingSelected ? 0.35 : 0.95;

              return (
                <path
                  key={edge.id}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  markerEnd={marker}
                  style={{ opacity, transition: prefersReducedMotion ? "none" : "opacity 200ms ease-out" }}
                />
              );
            })}
          </svg>

          {/* Elevated 3D Topic Nodes */}
          {layout.nodes.map(({ topic, x, y }) => {
            const isSelected = topic.id === selectedId;
            const isPrereq = directPrereqIds.has(topic.id);
            const isCascade = cascade.unlockedIds.has(topic.id);
            const isUnrelated = Boolean(selectedId) && !isSelected && !isPrereq && !isCascade;
            const status = statusMeta(topic.classification);
            const isAssessed = (topic.total_attempts || 0) > 0 && topic.classification !== "unassessed";
            const mastery = Math.round(topic.current_mastery ?? 0);

            const depthZ =
              !is3D || prefersReducedMotion
                ? 0
                : isSelected
                ? 36
                : isCascade
                ? 22
                : isPrereq
                ? 16
                : 0;

            return (
              <button
                key={topic.id}
                type="button"
                onClick={() => selectNode(topic)}
                aria-pressed={isSelected}
                aria-label={`${topic.title}, ${status.label}${isAssessed ? `, ${mastery}% mastery` : ""}`}
                style={{
                  left: `${x}px`,
                  top: `${y}px`,
                  width: `${NODE_WIDTH}px`,
                  height: `${NODE_HEIGHT}px`,
                  transform: `translateZ(${depthZ}px)`,
                  opacity: isUnrelated ? 0.68 : 1,
                  transition: prefersReducedMotion
                    ? "none"
                    : "transform 240ms ease-out, opacity 200ms ease-out, border-color 150ms ease-out",
                  boxShadow:
                    isSelected
                      ? is3D && !prefersReducedMotion
                        ? "0 22px 34px rgba(37, 42, 46, 0.14)"
                        : "0 6px 18px rgba(37, 42, 46, 0.10)"
                      : isCascade || isPrereq
                      ? "0 12px 24px rgba(37, 42, 46, 0.09)"
                      : "0 2px 8px rgba(37, 42, 46, 0.05)",
                }}
                className={cn(
                  "spatial-node absolute rounded-card border bg-surface p-3 text-left flex flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  isSelected
                    ? "border-accent ring-1 ring-accent"
                    : isCascade
                    ? "border-[#DEC8BD] bg-[#FFFBF9]"
                    : isPrereq
                    ? "border-[#BFCFD9] bg-[#F8FAFB]"
                    : "border-brandBorder hover:border-brandBorder-strong"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] text-brandText-muted truncate">
                    {topic.unit_module || "Core module"}
                  </span>
                  <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium shrink-0", status.text)}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} aria-hidden="true" />
                    <span className="tabular-nums">{isAssessed ? `${mastery}%` : status.label}</span>
                  </span>
                </div>

                <span className="text-xs font-medium text-brandText-primary leading-snug line-clamp-2">
                  {topic.title}
                </span>

                <div className="flex items-center justify-between text-[11px] text-brandText-muted tabular-nums">
                  <span>Weight {topic.exam_weight ? `${Math.round(topic.exam_weight * 100)}%` : "—"}</span>
                  {topic.blind_spot_count && topic.blind_spot_count > 0 ? (
                    <span className="inline-flex items-center gap-1 text-warm font-medium">
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                      <span>{topic.blind_spot_count} gap{topic.blind_spot_count === 1 ? "" : "s"}</span>
                    </span>
                  ) : (
                    <span>{topic.total_attempts || 0} attempt{(topic.total_attempts || 0) === 1 ? "" : "s"}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Subtle camera readout */}
        <div className="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-control bg-surface/90 border border-brandBorder text-[11px] text-brandText-muted tabular-nums">
          {is3D && !prefersReducedMotion
            ? `3D · ${Math.round(pitch)}° pitch · ${Math.round(yaw)}° yaw`
            : "2D flat view"}
        </div>
      </div>

      {/* Selected Topic Inspector */}
      {selectedTopic && (() => {
        const meta = statusMeta(selectedTopic.classification);
        const isAssessed =
          (selectedTopic.total_attempts || 0) > 0 && selectedTopic.classification !== "unassessed";
        const mastery = Math.round(selectedTopic.current_mastery ?? 0);

        return (
          <div className="p-5 sm:p-6 border-t border-brandBorder bg-surface space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-brandText-muted">
                  <span>{selectedTopic.unit_module || "Core module"}</span>
                  <span className="text-brandBorder-strong">·</span>
                  <span className={cn("font-medium", meta.text)}>{meta.label}</span>
                  {!isAssessed && (
                    <span className="text-brandText-muted">(not yet tested)</span>
                  )}
                </div>
                <h4 className="font-serif text-xl font-medium text-brandText-primary">
                  {selectedTopic.title}
                </h4>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {cascade.unlockedTopics.length > 0 && (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-control bg-warm-soft border border-[#DEC8BD] text-warm text-xs font-medium tabular-nums">
                    Unblocks {cascade.unlockedTopics.length} downstream · +{cascade.projectedLift}% est. coverage
                  </span>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => openCopilot({ id: selectedTopic.id, title: selectedTopic.title })}
                >
                  <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>Ask assistant</span>
                </Button>
                <Link href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(selectedTopic.id)}`}>
                  <Button variant="primary" size="sm">
                    <span>Retest topic</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                  </Button>
                </Link>
              </div>
            </div>

            {/* Compact mastery bar & facts */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center rounded-card bg-surface-subtle/60 border border-brandBorder p-4">
              <div className="sm:col-span-2 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-brandText-secondary">Mastery estimate</span>
                  <span className="font-medium text-brandText-primary tabular-nums">
                    {isAssessed ? `${mastery}%` : "No attempts recorded"}
                  </span>
                </div>
                <ProgressBar
                  value={isAssessed ? mastery : 0}
                  label={`${selectedTopic.title} mastery`}
                  variant={meta.barVariant}
                />
              </div>
              <div className="flex sm:flex-col gap-4 sm:gap-1 sm:items-end text-xs text-brandText-secondary tabular-nums">
                <span>Exam weight: {selectedTopic.exam_weight ? `${Math.round(selectedTopic.exam_weight * 100)}%` : "Not weighted"}</span>
                <span>Attempts: {selectedTopic.correct_attempts || 0} of {selectedTopic.total_attempts || 0} correct</span>
              </div>
            </div>

            {edgeError && (
              <InlineNotice variant="danger">{edgeError}</InlineNotice>
            )}

            {/* Direct Prerequisites & Downstream Dependents */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-card border border-brandBorder bg-surface p-4 space-y-3">
                <p className="font-medium text-brandText-primary flex items-center gap-1.5">
                  <ArrowRight className="h-3.5 w-3.5 text-accent rotate-180" strokeWidth={1.6} />
                  <span>Direct prerequisites ({directPrereqTopics.length})</span>
                </p>

                {directPrereqTopics.length === 0 ? (
                  <p className="text-brandText-muted leading-relaxed">
                    Foundational topic with no required prerequisites.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {directPrereqTopics.map((prereq) => {
                      const edge = prerequisites.find(
                        (pr) => pr.topic_id === selectedTopic.id && pr.prerequisite_topic_id === prereq.id
                      );
                      const pm = statusMeta(prereq.classification);
                      return (
                        <li
                          key={prereq.id}
                          className="flex items-center justify-between gap-2 py-1 border-b border-brandBorder/60 last:border-b-0"
                        >
                          <button
                            type="button"
                            onClick={() => selectNode(prereq)}
                            className="flex items-center gap-2 min-w-0 text-left hover:text-accent transition-colors"
                          >
                            <span className={cn("h-2 w-2 rounded-full shrink-0", pm.dot)} />
                            <span className="truncate font-medium text-brandText-primary hover:text-accent">
                              {prereq.title}
                            </span>
                            <span className="text-brandText-muted tabular-nums shrink-0">
                              {(prereq.total_attempts || 0) > 0 ? `${Math.round(prereq.current_mastery ?? 0)}%` : "Unassessed"}
                            </span>
                          </button>
                          {onRemovePrerequisite && edge && (
                            <button
                              type="button"
                              onClick={async () => {
                                setEdgeError(null);
                                try {
                                  await onRemovePrerequisite(edge.id);
                                } catch (err) {
                                  setEdgeError(
                                    err instanceof Error ? err.message : "Could not remove prerequisite link."
                                  );
                                }
                              }}
                              className="h-7 w-7 flex items-center justify-center rounded-control text-brandText-muted hover:text-status-danger hover:bg-status-dangerSoft shrink-0"
                              aria-label={`Remove prerequisite ${prereq.title}`}
                            >
                              <X className="h-3.5 w-3.5" strokeWidth={1.6} />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {onAddPrerequisite && topics.length > 1 && (
                  <div className="pt-2 border-t border-brandBorder flex items-center gap-2">
                    <label htmlFor="add-prereq-select" className="sr-only">
                      Add prerequisite topic
                    </label>
                    <select
                      id="add-prereq-select"
                      value={newPrereqId}
                      onChange={(e) => {
                        setNewPrereqId(e.target.value);
                        setEdgeError(null);
                      }}
                      className="flex-1 min-w-0 h-8 rounded-control border border-brandBorder bg-surface-subtle px-2 text-xs text-brandText-primary focus:border-accent focus:outline-none"
                    >
                      <option value="">Select a prerequisite...</option>
                      {topics
                        .filter(
                          (t) =>
                            t.id !== selectedTopic.id &&
                            !directPrereqIds.has(t.id)
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                    </select>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!newPrereqId || savingEdge}
                      onClick={async () => {
                        if (!newPrereqId) return;
                        setEdgeError(null);
                        setSavingEdge(true);
                        try {
                          await onAddPrerequisite(selectedTopic.id, newPrereqId);
                          setNewPrereqId("");
                        } catch (err) {
                          setEdgeError(
                            err instanceof Error ? err.message : "Could not link prerequisite."
                          );
                        } finally {
                          setSavingEdge(false);
                        }
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span>{savingEdge ? "Linking..." : "Add"}</span>
                    </Button>
                  </div>
                )}
              </div>

              <div className="rounded-card border border-brandBorder bg-surface p-4 space-y-3">
                <p className="font-medium text-brandText-primary flex items-center gap-1.5">
                  <ArrowRight className="h-3.5 w-3.5 text-warm" strokeWidth={1.6} />
                  <span>Downstream topics unlocked ({directDependentTopics.length})</span>
                </p>

                {directDependentTopics.length === 0 ? (
                  <p className="text-brandText-muted leading-relaxed">
                    No downstream topics depend on this concept yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {directDependentTopics.map((dep) => {
                      const dm = statusMeta(dep.classification);
                      return (
                        <li
                          key={dep.id}
                          className="flex items-center justify-between gap-2 py-1 border-b border-brandBorder/60 last:border-b-0"
                        >
                          <button
                            type="button"
                            onClick={() => selectNode(dep)}
                            className="flex items-center gap-2 min-w-0 text-left hover:text-warm transition-colors"
                          >
                            <span className={cn("h-2 w-2 rounded-full shrink-0", dm.dot)} />
                            <span className="truncate font-medium text-brandText-primary hover:text-warm">
                              {dep.title}
                            </span>
                            <span className="text-brandText-muted tabular-nums shrink-0">
                              {(dep.total_attempts || 0) > 0 ? `${Math.round(dep.current_mastery ?? 0)}%` : "Unassessed"}
                            </span>
                          </button>
                          <ArrowRight className="h-3.5 w-3.5 text-brandText-muted shrink-0" strokeWidth={1.6} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </Card>
  );
}
