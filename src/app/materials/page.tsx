"use client";

// ==============================================================================
// GapLens AI — Screen 3: Course Materials & 3D Prerequisite Map
// Real drag-and-drop uploads via /api/upload/sign -> /api/documents/process,
// zero simulated fake-progress timers, two-step delete confirmation,
// past-paper mapping review, OCR text resolution, and 3D/Outline curriculum views.
// ==============================================================================

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  FileText,
  FileUp,
  GitBranch,
  Layers,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { PrerequisiteGraph } from "@/components/prerequisite-graph";
import { computeTopicExamWeights } from "@/lib/algorithms/topic-mapper";
import { supabase } from "@/lib/supabase/client";
import { readJsonResponse } from "@/lib/http";
import type { DocumentRow } from "@/types/database";
import {
  Button,
  Card,
  EmptyState,
  InlineNotice,
  PageHeader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui/design-system";
import { cn } from "@/lib/utils";

const SAFE_BASE64_FALLBACK_BYTES = 4 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const SAMPLE_MARKDOWN_NOTE = `# Operating Systems: Memory Barriers & TLB Summary

## 1. Store-Buffer Reordering and Peterson's Algorithm
On modern superscalar multicore processors, compilers and hardware may reorder independent store and load instructions. Without explicit memory fences (memory barriers) or atomic hardware instructions such as test-and-set or compare-and-swap, Peterson's algorithm cannot guarantee mutual exclusion.

## 2. TLB Miss vs Page Fault
A TLB miss occurs when the virtual-to-physical translation is absent from the Translation Lookaside Buffer. The hardware page-table walker resolves a TLB miss by traversing multi-level page tables in DRAM. A page fault occurs only when the page table entry valid bit is 0, trapping into the OS kernel to fetch the missing page from secondary storage.
`;

type PipelineStage =
  | "idle"
  | "uploaded"
  | "extracting"
  | "chunking"
  | "embedding"
  | "indexed"
  | "needs_ocr"
  | "failed";

const PIPELINE_STEPS: Array<{ id: PipelineStage; label: string; desc: string }> = [
  { id: "uploaded", label: "Upload", desc: "Transferring file" },
  { id: "extracting", label: "Extract text", desc: "Preserving pages" },
  { id: "chunking", label: "Split sections", desc: "Heading-aware chunks" },
  { id: "embedding", label: "Index vectors", desc: "Search preparation" },
  { id: "indexed", label: "Ready", desc: "Available for assessments" },
];

export default function MaterialsPage() {
  const {
    workspace,
    profile,
    documents: contextDocs,
    topics,
    prerequisites,
    setWorkspaceTopics,
    setWorkspaceDocuments,
    setWorkspacePrerequisites,
    isDemo,
  } = useWorkspace();

  const [documents, setDocuments] = useState<DocumentRow[]>(contextDocs || []);
  const [docFilter, setDocFilter] = useState<"all" | "syllabus" | "material" | "past_paper">("all");
  const [activeTab, setActiveTab] = useState<"dag" | "outline">("dag");
  const [showUploadArea, setShowUploadArea] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);

  const [isExtractingTopics, setIsExtractingTopics] = useState(false);
  const [isMappingPapers, setIsMappingPapers] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // OCR resolution modal state
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [ocrTargetDoc, setOcrTargetDoc] = useState<{ id: string; filename: string } | null>(null);
  const [ocrInputText, setOcrInputText] = useState("");
  const [isResolvingOcr, setIsResolvingOcr] = useState(false);

  // Topic tree outline state
  const [topicTree, setTopicTree] = useState<any[] | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);

  // Past-paper mapping verification state
  const [mappedQuestionsReview, setMappedQuestionsReview] = useState<any[]>([]);
  const [showReviewPanel, setShowReviewPanel] = useState(false);

  // Real upload state
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [stateMachineStage, setStateMachineStage] = useState<PipelineStage>("idle");
  const [uploadFilename, setUploadFilename] = useState("");
  const lastFailedFileRef = useRef<File | null>(null);

  useEffect(() => {
    setDocuments(contextDocs || []);
  }, [contextDocs]);

  // Default narrow mobile viewports to accessible outline view (map remains one tap away)
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (window.location.hash === "#dependency-map") {
        setActiveTab("dag");
      } else if (window.innerWidth < 768) {
        setActiveTab("outline");
      }
    }
  }, []);

  // Escape closes OCR modal
  useEffect(() => {
    if (!ocrModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOcrModalOpen(false);
        setOcrTargetDoc(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ocrModalOpen]);

  const filteredDocs = documents.filter((d) =>
    docFilter === "all" ? true : d.doc_type === docFilter
  );

  const handleRealFileUpload = async (file: File) => {
    if (!file) return;

    const allowedTypes = ["application/pdf", "text/plain", "text/markdown"];
    const ext = file.name.split(".").pop()?.toLowerCase();
    const isAllowedExt = ext === "pdf" || ext === "txt" || ext === "md";
    const mime =
      file.type ||
      (ext === "pdf" ? "application/pdf" : ext === "md" ? "text/markdown" : "text/plain");

    if (!isAllowedExt && !allowedTypes.includes(mime)) {
      setShowUploadArea(true);
      setUploadError("Unsupported file type. Upload a PDF, TXT, or Markdown (.md) file.");
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setShowUploadArea(true);
      setUploadError("File exceeds the 50 MB size limit.");
      return;
    }

    lastFailedFileRef.current = file;
    setShowUploadArea(true);
    setIsUploading(true);
    setUploadProgress(15);
    setUploadFilename(file.name);
    setUploadError(null);
    setActionSuccess(null);
    setStateMachineStage("uploaded");

    try {
      const docType = file.name.toLowerCase().includes("syllabus")
        ? "syllabus"
        : file.name.toLowerCase().includes("exam") || file.name.toLowerCase().includes("paper")
        ? "past_paper"
        : "material";

      // Step 1: Request signed storage upload path
      const signRes = await fetch("/api/upload/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          filename: file.name,
          fileType: mime,
          declaredSizeBytes: file.size,
          docType,
        }),
      });

      const signData = await readJsonResponse(signRes);
      if (!signRes.ok || !signData.success) {
        throw new Error(signData.error || "Storage upload authorization failed.");
      }

      setUploadProgress(35);
      setStateMachineStage("extracting");

      // Step 2: Direct storage upload via signed token (preferred) or signed PUT URL
      let uploadedDirectly = false;
      let directUploadError: string | null = null;
      if (signData.uploadUrl && !String(signData.uploadUrl).includes("mock-storage")) {
        if (signData.uploadToken && signData.storagePath) {
          try {
            const { error: signedErr } = await supabase.storage
              .from(signData.bucket || "documents")
              .uploadToSignedUrl(signData.storagePath, signData.uploadToken, file, {
                contentType: mime,
              });
            if (!signedErr) {
              uploadedDirectly = true;
            } else {
              directUploadError = signedErr.message;
            }
          } catch (err) {
            directUploadError = err instanceof Error ? err.message : String(err);
          }
        }

        if (!uploadedDirectly) {
          try {
            const uploadRes = await fetch(signData.uploadUrl, {
              method: "PUT",
              headers: { "Content-Type": mime },
              body: file,
            });
            if (uploadRes.ok) {
              uploadedDirectly = true;
              directUploadError = null;
            } else {
              const errBody = await uploadRes.text().catch(() => "");
              directUploadError = `HTTP ${uploadRes.status}${errBody ? `: ${errBody.slice(0, 140)}` : ""}`;
            }
          } catch (err) {
            directUploadError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      let base64Data: string | undefined;
      if (!uploadedDirectly && file.size > SAFE_BASE64_FALLBACK_BYTES) {
        throw new Error(
          `Direct storage upload did not succeed for this file (>4 MB)${directUploadError ? ` (${directUploadError})` : ""}. Check storage configuration and retry.`
        );
      }
      if (!uploadedDirectly && file.size <= SAFE_BASE64_FALLBACK_BYTES) {
        base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            resolve(result.includes(",") ? result.split(",")[1] : result);
          };
          reader.onerror = () => reject(new Error("Could not read the selected file."));
          reader.readAsDataURL(file);
        });
      }

      setUploadProgress(65);
      setStateMachineStage("chunking");

      // Step 3: Run real text extraction, chunking, and embedding
      const processRes = await fetch("/api/documents/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: signData.documentId,
          workspaceId: workspace.id,
          filename: file.name,
          storagePath: signData.storagePath,
          docType,
          fileBase64: base64Data,
          indexVersion: 1,
        }),
      });

      const processData = await readJsonResponse(processRes);

      if (processData.status === "needs_ocr") {
        setUploadProgress(100);
        setStateMachineStage("needs_ocr");
        setUploadError(
          processData.ocrReason ||
            "This PDF appears to contain scanned images without selectable text. Paste OCR text to index it."
        );
        const ocrDoc: DocumentRow = {
          id: signData.documentId,
          workspace_id: workspace.id,
          user_id: profile.id,
          filename: file.name,
          storage_path: signData.storagePath || `uploads/${file.name}`,
          file_type: mime,
          declared_size_bytes: file.size,
          doc_type: docType,
          status: "needs_ocr",
          page_count: processData.pageCount || 1,
          extracted_char_count: processData.extractedCharCount || 0,
          chunk_count: 0,
          current_checkpoint: { step: "needs_ocr" },
          error_message: processData.ocrReason || null,
          parser_version: "unpdf-v2.2",
          index_version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        setDocuments((prev) => {
          const nextDocs = [ocrDoc, ...prev.filter((d) => d.id !== ocrDoc.id)];
          setWorkspaceDocuments(nextDocs);
          return nextDocs;
        });
        return;
      }

      if (!processRes.ok || !processData.success) {
        throw new Error(processData.error || "Document processing failed.");
      }

      setUploadProgress(100);
      setStateMachineStage("indexed");
      lastFailedFileRef.current = null;

      const newDoc: DocumentRow = {
        id: processData.documentId || signData.documentId,
        workspace_id: workspace.id,
        user_id: profile.id,
        filename: file.name,
        storage_path: signData.storagePath || `uploads/${file.name}`,
        file_type: mime,
        declared_size_bytes: file.size,
        doc_type: docType,
        status: "indexed",
        page_count: processData.pageCount || 1,
        extracted_char_count: processData.extractedCharCount || 0,
        chunk_count: processData.chunkCount || 1,
        current_checkpoint: { step: "indexed", timestamp: new Date().toISOString() },
        error_message: null,
        parser_version: "unpdf-v2.2",
        index_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...({ extracted_text: processData.extractedText } as any),
      };

      setDocuments((prev) => {
        const nextDocs = [newDoc, ...prev.filter((d) => d.id !== newDoc.id)];
        setWorkspaceDocuments(nextDocs);
        return nextDocs;
      });
      setActionSuccess(
        `Indexed "${file.name}" (${newDoc.page_count} page${newDoc.page_count === 1 ? "" : "s"}, ${newDoc.chunk_count} chunk${newDoc.chunk_count === 1 ? "" : "s"}).`
      );
    } catch (err) {
      setStateMachineStage("failed");
      setUploadProgress(0);
      setUploadError(
        err instanceof Error ? err.message : "Failed to upload and process the document."
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleExtractTopics = async (docId?: string) => {
    setIsExtractingTopics(true);
    setActionSuccess(null);
    setUploadError(null);
    try {
      const targetDoc = documents.find((d) => d.id === docId);
      const res = await fetch("/api/topics/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          documentId: docId,
          syllabusText: (targetDoc as any)?.extracted_text || undefined,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to extract syllabus topics.");
      }
      if (Array.isArray(data.topics) && data.topics.length > 0) {
        setWorkspaceTopics(data.topics);
        if (Array.isArray(data.prerequisites)) {
          setWorkspacePrerequisites(data.prerequisites);
        }
        setActionSuccess(
          `Extracted ${data.topics.length} topic${data.topics.length === 1 ? "" : "s"} and ${data.prerequisites?.length || 0} prerequisite link${(data.prerequisites?.length || 0) === 1 ? "" : "s"}.`
        );
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to extract syllabus topics.");
    } finally {
      setIsExtractingTopics(false);
    }
  };

  const handleMapPastPaper = async (paperDoc: DocumentRow) => {
    setIsMappingPapers(true);
    setActionSuccess(null);
    setUploadError(null);
    try {
      const res = await fetch("/api/papers/map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          documentId: paperDoc.id,
          topics,
          paperText: (paperDoc as any)?.extracted_text || undefined,
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to map past-paper questions.");
      }
      if (Array.isArray(data.examWeights)) {
        const weightMap = new Map<string, { examFrequency: number; examTotalMarks: number; examWeight: number }>(
          data.examWeights.map((w: any) => [w.topicId, w])
        );
        const updatedTopics = topics.map((t) => {
          const w = weightMap.get(t.id);
          return w
            ? {
                ...t,
                exam_frequency: w.examFrequency,
                exam_total_marks: w.examTotalMarks,
                exam_weight: w.examWeight,
              }
            : t;
        });
        setWorkspaceTopics(updatedTopics);
      }
      if (Array.isArray(data.mappedQuestions) && data.mappedQuestions.length > 0) {
        setMappedQuestionsReview(data.mappedQuestions);
        if (data.needsReviewCount > 0) {
          setShowReviewPanel(true);
        }
      }
      setActionSuccess(
        data.needsReviewCount > 0
          ? `Mapped ${data.mappedCount} question${data.mappedCount === 1 ? "" : "s"} (${data.needsReviewCount} flagged for manual review).`
          : `Mapped ${data.mappedCount} past-paper question${data.mappedCount === 1 ? "" : "s"} and updated topic weights.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to map past paper.");
    } finally {
      setIsMappingPapers(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    setUploadError(null);
    if (!isDemo && workspace?.id) {
      try {
        const res = await fetch(
          `/api/documents/${encodeURIComponent(id)}?workspaceId=${encodeURIComponent(workspace.id)}`,
          { method: "DELETE" }
        );
        if (!res.ok) {
          const data = await readJsonResponse(res);
          setUploadError(data.error || "Failed to delete document.");
          return;
        }
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : "Failed to delete document.");
        return;
      }
    }
    const nextDocs = documents.filter((d) => d.id !== id);
    setDocuments(nextDocs);
    setWorkspaceDocuments(nextDocs);
    setConfirmDeleteId(null);
    setActionSuccess("Document removed.");
  };

  const handleReindexDoc = async (id: string) => {
    setUploadError(null);
    if (!isDemo && workspace?.id) {
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(id)}/reindex`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId: workspace.id }),
        });
        const data = await readJsonResponse(res);
        if (!res.ok || !data.success) {
          setUploadError(data.error || "Failed to re-index document.");
          return;
        }
        const nextDocs = documents.map((d) =>
          d.id === id
            ? {
                ...d,
                status: "indexed" as const,
                index_version: (data.indexVersion as number) ?? d.index_version + 1,
                chunk_count: data.chunkCount ?? d.chunk_count,
                updated_at: new Date().toISOString(),
              }
            : d
        );
        setDocuments(nextDocs);
        setWorkspaceDocuments(nextDocs);
        setActionSuccess("Document re-indexed.");
        return;
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : "Failed to re-index document.");
        return;
      }
    }
    const nextDocs = documents.map((d) =>
      d.id === id ? { ...d, status: "indexed" as const, updated_at: new Date().toISOString() } : d
    );
    setDocuments(nextDocs);
    setWorkspaceDocuments(nextDocs);
    setActionSuccess("Sample document marked indexed locally.");
  };

  const handleResolveOcr = async () => {
    if (!ocrTargetDoc || !ocrInputText.trim()) return;
    setIsResolvingOcr(true);
    setUploadError(null);
    try {
      const res = await fetch("/api/documents/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          documentId: ocrTargetDoc.id,
          filename: ocrTargetDoc.filename,
          ocrText: ocrInputText.trim(),
        }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to process OCR text.");
      }
      const nextDocs = documents.map((d) =>
        d.id === ocrTargetDoc.id
          ? {
              ...d,
              status: "indexed" as const,
              chunk_count: data.chunkCount || d.chunk_count,
              extracted_char_count: ocrInputText.trim().length,
              page_count: data.pageCount || d.page_count,
              error_message: null,
              updated_at: new Date().toISOString(),
              ...({ extracted_text: ocrInputText.trim() } as any),
            }
          : d
      );
      setDocuments(nextDocs);
      setWorkspaceDocuments(nextDocs);
      setStateMachineStage("indexed");
      setActionSuccess(`OCR text indexed with ${data.chunkCount || 0} chunk${data.chunkCount === 1 ? "" : "s"}.`);
      setOcrModalOpen(false);
      setOcrTargetDoc(null);
      setOcrInputText("");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to process OCR text.");
    } finally {
      setIsResolvingOcr(false);
    }
  };

  const fetchTopicTree = async () => {
    if (!workspace?.id) return;
    setLoadingTree(true);
    try {
      const res = await fetch(`/api/topics/tree?workspaceId=${encodeURIComponent(workspace.id)}`);
      const data = await readJsonResponse(res);
      if (res.ok && Array.isArray(data.tree)) {
        setTopicTree(data.tree);
      }
    } catch {
      // Fallback to flat unit outline
    } finally {
      setLoadingTree(false);
    }
  };

  useEffect(() => {
    if (activeTab === "outline") {
      fetchTopicTree();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, workspace?.id, topics.length]);

  const unitsMap = new Map<string, typeof topics>();
  for (const t of topics) {
    const unit = t.unit_module || workspace?.title || "Core curriculum";
    if (!unitsMap.has(unit)) unitsMap.set(unit, []);
    unitsMap.get(unit)!.push(t);
  }

  const showPipeline = isUploading || (stateMachineStage !== "idle" && stateMachineStage !== "failed");

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-brandBorder">
        <PageHeader
          title="Course materials"
          description="Manage the notes, syllabus, and past papers used to build your prerequisite map and source-backed assessments."
          action={
            <Button
              type="button"
              variant={showUploadArea ? "secondary" : "primary"}
              onClick={() => setShowUploadArea((prev) => !prev)}
            >
              <FileUp className="h-4 w-4" strokeWidth={1.6} />
              <span>{showUploadArea ? "Hide uploader" : "Upload material"}</span>
            </Button>
          }
        />
      </div>

      {/* Notifications */}
      {actionSuccess && (
        <InlineNotice
          variant="success"
          action={
            <div className="flex items-center gap-3">
              {mappedQuestionsReview.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowReviewPanel((p) => !p)}
                  className="text-xs font-medium underline"
                >
                  {showReviewPanel ? "Hide review" : `Review mappings (${mappedQuestionsReview.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setActionSuccess(null)}
                aria-label="Dismiss notification"
                className="text-xs hover:opacity-75"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          }
        >
          {actionSuccess}
        </InlineNotice>
      )}

      {uploadError && !showUploadArea && (
        <InlineNotice variant="danger">{uploadError}</InlineNotice>
      )}

      {/* Compact Expandable Upload Panel with Real Drag-and-Drop */}
      {showUploadArea && (
        <Card className={cn("space-y-5", isDragActive && "border-accent bg-accent-soft/20")}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragActive(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file && !isUploading) {
                handleRealFileUpload(file);
              }
            }}
            className={cn(
              "rounded-card border-2 border-dashed p-6 sm:p-8 text-center transition-colors space-y-3",
              isDragActive
                ? "border-accent bg-accent-soft/40"
                : "border-brandBorder-strong bg-surface-subtle/40"
            )}
          >
            <div className="h-10 w-10 rounded-full bg-surface border border-brandBorder text-accent flex items-center justify-center mx-auto">
              {isUploading ? (
                <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.6} />
              ) : (
                <UploadCloud className="h-5 w-5" strokeWidth={1.6} />
              )}
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-brandText-primary">
                {isDragActive
                  ? "Drop your file to start processing"
                  : isUploading
                  ? `Processing ${uploadFilename}...`
                  : "Drop a file here or choose a file"}
              </p>
              <p className="text-xs text-brandText-secondary">
                Accepts PDF, TXT, and Markdown (.md) files up to 50 MB. Files are extracted, split by heading, and indexed on the server.
              </p>
            </div>

            <input
              type="file"
              id="file-upload-input"
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              className="sr-only"
              disabled={isUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleRealFileUpload(file);
                e.target.value = "";
              }}
            />

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <label
                htmlFor="file-upload-input"
                className={cn(
                  "cursor-pointer inline-flex items-center gap-1.5 h-8 px-3 rounded-control text-xs font-medium bg-accent text-white hover:bg-accent-hover transition-colors",
                  isUploading && "opacity-50 pointer-events-none"
                )}
              >
                <FileUp className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Choose file</span>
              </label>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isUploading}
                onClick={() => {
                  const sampleFile = new File(
                    [SAMPLE_MARKDOWN_NOTE],
                    "OS_Memory_Barriers_Sample_Note.md",
                    { type: "text/markdown" }
                  );
                  handleRealFileUpload(sampleFile);
                }}
              >
                Upload sample note (.md)
              </Button>
            </div>

            {isUploading && (
              <div className="max-w-sm mx-auto pt-2 space-y-1.5">
                <ProgressBar value={uploadProgress} label={`Upload progress for ${uploadFilename}`} />
                <p className="text-xs text-brandText-muted tabular-nums">
                  Stage: {stateMachineStage} · {uploadProgress}%
                </p>
              </div>
            )}
          </div>

          {uploadError && (
            <InlineNotice
              variant={stateMachineStage === "needs_ocr" ? "warning" : "danger"}
              action={
                stateMachineStage === "needs_ocr" ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const doc = documents.find((d) => d.status === "needs_ocr") || {
                        id: crypto.randomUUID(),
                        filename: uploadFilename || "Scanned_Document.pdf",
                      };
                      setOcrTargetDoc({ id: doc.id, filename: doc.filename });
                      setOcrModalOpen(true);
                    }}
                  >
                    Paste OCR text
                  </Button>
                ) : lastFailedFileRef.current ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      if (lastFailedFileRef.current) {
                        handleRealFileUpload(lastFailedFileRef.current);
                      }
                    }}
                  >
                    Retry
                  </Button>
                ) : undefined
              }
            >
              {uploadError}
            </InlineNotice>
          )}

          {/* Processing details only when an upload is active or just completed */}
          {showPipeline && (
            <div className="pt-3 border-t border-brandBorder">
              <p className="text-xs font-medium text-brandText-secondary mb-2.5">
                Processing details for {uploadFilename}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {PIPELINE_STEPS.map((step, idx) => {
                  const stageOrder = PIPELINE_STEPS.map((s) => s.id);
                  const currentIdx = stageOrder.indexOf(stateMachineStage);
                  const isDone = currentIdx > idx || stateMachineStage === "indexed";
                  const isCurrent = currentIdx === idx && stateMachineStage !== "indexed";

                  return (
                    <div
                      key={step.id}
                      className={cn(
                        "rounded-control border p-2.5 text-xs space-y-0.5",
                        isDone
                          ? "bg-status-successSoft/60 border-[#C3DCCF] text-brandText-primary"
                          : isCurrent
                          ? "bg-accent-soft border-[#C8D6DE] text-accent font-medium"
                          : "bg-surface-subtle/50 border-brandBorder text-brandText-muted"
                      )}
                    >
                      <p className="font-medium truncate">
                        {idx + 1}. {step.label}
                      </p>
                      <p className="text-[11px] opacity-80 truncate">{step.desc}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Document Repository */}
      <Card className="p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-brandBorder flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-brandText-primary">
              Your documents ({filteredDocs.length})
            </h2>
            <p className="text-xs text-brandText-secondary mt-0.5">
              Indexed files supply source quotes for diagnostics and the study assistant.
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter documents by type"
            className="flex flex-wrap items-center gap-1 bg-surface-subtle p-1 rounded-control border border-brandBorder"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "syllabus", label: "Syllabus" },
                { id: "material", label: "Notes" },
                { id: "past_paper", label: "Past papers" },
              ] as const
            ).map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={docFilter === filter.id}
                onClick={() => setDocFilter(filter.id)}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                  docFilter === filter.id
                    ? "bg-surface text-brandText-primary shadow-subtle"
                    : "text-brandText-secondary hover:text-brandText-primary"
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {filteredDocs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FileText}
              title={documents.length === 0 ? "No course materials yet" : "No documents match this filter"}
              description={
                documents.length === 0
                  ? "Upload a syllabus, lecture notes, or past paper to build your topic map and evidence-backed diagnostics."
                  : "Try selecting All to view every document in this workspace."
              }
              action={
                documents.length === 0 ? (
                  <Button variant="primary" size="sm" onClick={() => setShowUploadArea(true)}>
                    Upload material
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setDocFilter("all")}>
                    Show all documents
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-brandBorder bg-surface-subtle/50 text-brandText-muted font-medium">
                    <th className="py-2.5 px-5">Document</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3 text-right">Pages</th>
                    <th className="py-2.5 px-3 text-right">Chunks</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brandBorder">
                  {filteredDocs.map((doc) => {
                    const confirmingDelete = confirmDeleteId === doc.id;
                    return (
                      <tr key={doc.id} className="hover:bg-surface-subtle/40 transition-colors">
                        <td className="py-3 px-5 font-medium text-brandText-primary">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className="h-4 w-4 text-brandText-muted shrink-0" strokeWidth={1.6} />
                            <span className="truncate max-w-xs lg:max-w-md" title={doc.filename}>
                              {doc.filename.replace(/_/g, " ")}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-brandText-secondary whitespace-nowrap">
                          {doc.doc_type === "past_paper"
                            ? "Past paper"
                            : doc.doc_type === "syllabus"
                            ? "Syllabus"
                            : "Notes"}
                        </td>
                        <td className="py-3 px-3 text-right text-brandText-secondary tabular-nums">
                          {doc.page_count ?? "—"}
                        </td>
                        <td className="py-3 px-3 text-right text-brandText-secondary tabular-nums">
                          {doc.chunk_count ?? "—"}
                        </td>
                        <td className="py-3 px-3">
                          {doc.status === "indexed" ? (
                            <StatusBadge variant="success" label="Indexed" />
                          ) : doc.status === "needs_ocr" ? (
                            <StatusBadge variant="warm" label="Needs OCR" />
                          ) : doc.status === "failed" ? (
                            <StatusBadge variant="danger" label="Failed" />
                          ) : (
                            <StatusBadge variant="neutral" label="Processing" />
                          )}
                        </td>
                        <td className="py-3 px-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {doc.doc_type === "syllabus" && doc.status === "indexed" && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => handleExtractTopics(doc.id)}
                                disabled={isExtractingTopics}
                              >
                                {isExtractingTopics ? "Extracting..." : "Extract topics"}
                              </Button>
                            )}
                            {doc.doc_type === "past_paper" && doc.status === "indexed" && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => handleMapPastPaper(doc)}
                                disabled={isMappingPapers}
                              >
                                {isMappingPapers ? "Mapping..." : "Analyze weights"}
                              </Button>
                            )}
                            {doc.status === "needs_ocr" && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setOcrTargetDoc({ id: doc.id, filename: doc.filename });
                                  setOcrModalOpen(true);
                                }}
                              >
                                Resolve OCR
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleReindexDoc(doc.id)}
                              title="Re-index document"
                              aria-label={`Re-index ${doc.filename}`}
                              className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-secondary hover:bg-surface-subtle hover:text-brandText-primary"
                            >
                              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
                            </button>

                            {confirmingDelete ? (
                              <div className="inline-flex items-center gap-1 pl-1">
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  onClick={() => handleDeleteDoc(doc.id)}
                                >
                                  Delete
                                </Button>
                                <Button
                                  type="button"
                                  variant="quiet"
                                  size="sm"
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(doc.id)}
                                title="Remove document"
                                aria-label={`Remove ${doc.filename}`}
                                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-secondary hover:bg-status-dangerSoft hover:text-status-danger"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Document List */}
            <ul className="sm:hidden divide-y divide-brandBorder">
              {filteredDocs.map((doc) => {
                const confirmingDelete = confirmDeleteId === doc.id;
                return (
                  <li key={doc.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-sm font-medium text-brandText-primary leading-snug"
                          title={doc.filename}
                        >
                          {doc.filename.replace(/_/g, " ")}
                        </p>
                        <p className="text-xs text-brandText-muted mt-0.5 tabular-nums">
                          {doc.doc_type === "past_paper"
                            ? "Past paper"
                            : doc.doc_type === "syllabus"
                            ? "Syllabus"
                            : "Notes"}{" "}
                          · {doc.page_count ?? "—"} pages · {doc.chunk_count ?? "—"} chunks
                        </p>
                      </div>
                      {doc.status === "indexed" ? (
                        <StatusBadge variant="success" label="Indexed" />
                      ) : doc.status === "needs_ocr" ? (
                        <StatusBadge variant="warm" label="Needs OCR" />
                      ) : (
                        <StatusBadge variant="neutral" label={doc.status} />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {doc.doc_type === "syllabus" && doc.status === "indexed" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isExtractingTopics}
                          onClick={() => handleExtractTopics(doc.id)}
                        >
                          {isExtractingTopics ? "Extracting..." : "Extract topics"}
                        </Button>
                      )}
                      {doc.doc_type === "past_paper" && doc.status === "indexed" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isMappingPapers}
                          onClick={() => handleMapPastPaper(doc)}
                        >
                          {isMappingPapers ? "Mapping..." : "Analyze weights"}
                        </Button>
                      )}
                      {doc.status === "needs_ocr" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setOcrTargetDoc({ id: doc.id, filename: doc.filename });
                            setOcrModalOpen(true);
                          }}
                        >
                          Resolve OCR
                        </Button>
                      )}
                      <Button variant="quiet" size="sm" onClick={() => handleReindexDoc(doc.id)}>
                        Re-index
                      </Button>
                      {confirmingDelete ? (
                        <>
                          <Button variant="destructive" size="sm" onClick={() => handleDeleteDoc(doc.id)}>
                            Confirm delete
                          </Button>
                          <Button variant="quiet" size="sm" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="quiet"
                          size="sm"
                          className="text-status-danger"
                          onClick={() => setConfirmDeleteId(doc.id)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {/* Past-Paper Low-Confidence Review Panel */}
      {showReviewPanel && mappedQuestionsReview.length > 0 && (
        <Card className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-brandBorder">
            <div>
              <h3 className="text-base font-medium text-brandText-primary flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-status-warning" strokeWidth={1.6} />
                <span>Review past-paper topic mappings</span>
              </h3>
              <p className="text-xs text-brandText-secondary mt-0.5">
                Questions below 60% mapping confidence are flagged. Adjust any topic and apply to recalculate exam weights.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  const weightMap = computeTopicExamWeights(
                    topics,
                    mappedQuestionsReview.map((q) => ({
                      mapped_topic_id: q.mappedTopicId,
                      marks: q.marks || 5,
                    })) as any
                  );
                  const updated = topics.map((t) => {
                    const w = weightMap.get(t.id);
                    return w
                      ? {
                          ...t,
                          exam_frequency: w.examFrequency,
                          exam_total_marks: w.examTotalMarks,
                          exam_weight: w.examWeight,
                        }
                      : t;
                  });
                  setWorkspaceTopics(updated);
                  setActionSuccess("Exam weights updated from reviewed past-paper mappings.");
                  setShowReviewPanel(false);
                }}
              >
                Apply weights
              </Button>
              <Button variant="quiet" size="sm" onClick={() => setShowReviewPanel(false)}>
                Close
              </Button>
            </div>
          </div>

          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {mappedQuestionsReview.map((q, qIdx) => (
              <div
                key={`${q.questionNumber}-${qIdx}`}
                className={cn(
                  "rounded-control border p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                  q.needsReview
                    ? "border-[#E5D7B7] bg-status-warningSoft/50"
                    : "border-brandBorder bg-surface-subtle/50"
                )}
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="font-medium text-brandText-primary">Q{q.questionNumber}</span>
                    <span className="text-brandText-muted">{q.marks} marks</span>
                    <span className="text-brandText-secondary">
                      {Math.round((q.mappingConfidence || 0) * 100)}% confidence
                      {q.needsReview ? " · Needs review" : ""}
                    </span>
                  </div>
                  <p className="text-brandText-secondary line-clamp-2">{q.questionText}</p>
                </div>

                <label className="sr-only" htmlFor={`map-q-${qIdx}`}>
                  Assign topic for question {q.questionNumber}
                </label>
                <select
                  id={`map-q-${qIdx}`}
                  value={q.mappedTopicId || ""}
                  onChange={(e) => {
                    const nextTopicId = e.target.value;
                    setMappedQuestionsReview((prev) =>
                      prev.map((item, idx) =>
                        idx === qIdx
                          ? { ...item, mappedTopicId: nextTopicId, needsReview: false, mappingConfidence: 1.0 }
                          : item
                      )
                    );
                  }}
                  className="h-8 rounded-control border border-brandBorder bg-surface px-2.5 text-xs text-brandText-primary focus:border-accent focus:outline-none sm:w-56 shrink-0"
                >
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Topics & 3D Prerequisite Map Section */}
      <section id="dependency-map" className="space-y-4">
        {topics.length === 0 &&
          documents.some((d) => d.doc_type === "syllabus" && d.status === "indexed") && (
            <InlineNotice
              variant="info"
              title="Syllabus ready for topic extraction"
              action={
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isExtractingTopics}
                  onClick={() => {
                    const syllabusDoc = documents.find(
                      (d) => d.doc_type === "syllabus" && d.status === "indexed"
                    );
                    handleExtractTopics(syllabusDoc?.id);
                  }}
                >
                  {isExtractingTopics ? "Extracting..." : "Extract topics"}
                </Button>
              }
            >
              Extract curriculum units and prerequisite links to unlock your dependency map and diagnostic lab.
            </InlineNotice>
          )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Curriculum view mode"
            className="inline-flex items-center p-1 rounded-control bg-surface-subtle border border-brandBorder"
          >
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === "dag"}
              onClick={() => setActiveTab("dag")}
              className={cn(
                "h-8 px-3 rounded inline-flex items-center gap-1.5 text-xs font-medium transition-colors",
                activeTab === "dag"
                  ? "bg-surface text-brandText-primary shadow-subtle"
                  : "text-brandText-secondary hover:text-brandText-primary"
              )}
            >
              <GitBranch className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
              <span>Dependency map</span>
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === "outline"}
              onClick={() => setActiveTab("outline")}
              className={cn(
                "h-8 px-3 rounded inline-flex items-center gap-1.5 text-xs font-medium transition-colors",
                activeTab === "outline"
                  ? "bg-surface text-brandText-primary shadow-subtle"
                  : "text-brandText-secondary hover:text-brandText-primary"
              )}
            >
              <Layers className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
              <span>Curriculum outline</span>
            </button>
          </div>
          <p className="text-xs text-brandText-muted tabular-nums">
            {topics.length} topic{topics.length === 1 ? "" : "s"} · {prerequisites.length} prerequisite link{prerequisites.length === 1 ? "" : "s"}
          </p>
        </div>

        {/* View 1: Interactive 3D Spatial Dependency Map */}
        {activeTab === "dag" && (
          <PrerequisiteGraph
            topics={topics}
            prerequisites={prerequisites}
            onAddPrerequisite={async (topicId, prereqTopicId) => {
              const res = await fetch("/api/topics/prerequisites", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  workspaceId: workspace.id,
                  topicId,
                  prerequisiteTopicId: prereqTopicId,
                  existingEdges: prerequisites.map((p) => ({
                    topic_id: p.topic_id,
                    prerequisite_topic_id: p.prerequisite_topic_id,
                  })),
                }),
              });
              const data = await readJsonResponse(res);
              if (!res.ok || !data.prerequisite) {
                throw new Error(data.error || "Could not add prerequisite link.");
              }
              setWorkspacePrerequisites([...prerequisites, data.prerequisite]);
              setActionSuccess("Prerequisite link added.");
            }}
            onRemovePrerequisite={async (prereqId) => {
              const res = await fetch(
                `/api/topics/prerequisites?id=${encodeURIComponent(prereqId)}&workspaceId=${encodeURIComponent(workspace.id)}`,
                { method: "DELETE" }
              );
              const data = await readJsonResponse(res);
              if (!res.ok) {
                throw new Error(data.error || "Could not remove prerequisite link.");
              }
              setWorkspacePrerequisites(prerequisites.filter((p) => p.id !== prereqId));
              setActionSuccess("Prerequisite link removed.");
            }}
          />
        )}

        {/* View 2: Accessible Hierarchical Outline */}
        {activeTab === "outline" && (
          <Card className="space-y-5">
            <div className="pb-3 border-b border-brandBorder">
              <h3 className="text-base font-medium text-brandText-primary">
                Curriculum outline
              </h3>
              <p className="text-xs text-brandText-secondary mt-0.5">
                Keyboard-friendly hierarchical view of every unit, topic, mastery estimate, and prerequisite.
              </p>
            </div>

            {loadingTree ? (
              <p className="py-8 text-center text-xs text-brandText-muted">
                Loading curriculum outline...
              </p>
            ) : topics.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No curriculum topics extracted yet"
                description="Upload a course syllabus above and extract topics to populate this outline."
              />
            ) : (
              <div className="space-y-4">
                {(topicTree && topicTree.length > 0
                  ? topicTree.map((rootNode: any, idx: number) => ({
                      key: rootNode.id || String(idx),
                      title:
                        rootNode.children && rootNode.children.length > 0
                          ? rootNode.title
                          : rootNode.unit_module || rootNode.title,
                      children:
                        rootNode.children && rootNode.children.length > 0
                          ? rootNode.children
                          : [rootNode],
                    }))
                  : Array.from(unitsMap.entries()).map(([unitName, unitTopics]) => ({
                      key: unitName,
                      title: unitName,
                      children: unitTopics,
                    }))
                ).map((group) => {
                  const totalWeight = group.children.reduce(
                    (sum: number, t: any) => sum + (t.exam_weight || 0),
                    0
                  );
                  return (
                    <div
                      key={group.key}
                      className="rounded-card border border-brandBorder bg-surface-subtle/40 overflow-hidden"
                    >
                      <div className="px-4 py-2.5 border-b border-brandBorder bg-surface-subtle flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-brandText-primary">{group.title}</span>
                        <span className="text-brandText-muted tabular-nums shrink-0">
                          {group.children.length} topic{group.children.length === 1 ? "" : "s"}
                          {totalWeight > 0 ? ` · ${Math.round(totalWeight * 100)}% weight` : ""}
                        </span>
                      </div>

                      <ul className="divide-y divide-brandBorder bg-surface">
                        {group.children.map((topic: any) => {
                          const attempts = topic.total_attempts || 0;
                          const mastery = Math.round(topic.current_mastery ?? 0);
                          const status =
                            attempts === 0
                              ? { label: "Not assessed", cls: "text-brandText-muted" }
                              : topic.classification === "strong"
                              ? { label: `Strong · ${mastery}%`, cls: "text-status-success" }
                              : topic.classification === "medium"
                              ? { label: `Developing · ${mastery}%`, cls: "text-status-warning" }
                              : { label: `Needs work · ${mastery}%`, cls: "text-status-danger" };

                          return (
                            <li
                              key={topic.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <div className="space-y-1 min-w-0">
                                <p className="text-sm font-medium text-brandText-primary">
                                  {topic.title}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-brandText-muted tabular-nums">
                                  <span className={cn("font-medium", status.cls)}>
                                    {status.label}
                                  </span>
                                  <span>{attempts} attempt{attempts === 1 ? "" : "s"}</span>
                                  {topic.exam_weight > 0 && (
                                    <span>Weight {Math.round(topic.exam_weight * 100)}%</span>
                                  )}
                                  {topic.prerequisites && topic.prerequisites.length > 0 && (
                                    <span>
                                      Requires:{" "}
                                      {topic.prerequisites
                                        .map((p: any) => p.prerequisiteTitle)
                                        .filter(Boolean)
                                        .join(", ")}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <Link
                                href={`/diagnostic?mode=retest&topicId=${encodeURIComponent(topic.id)}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline shrink-0"
                              >
                                <span>Practice</span>
                                <ArrowRight className="h-3 w-3" strokeWidth={1.6} />
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}
      </section>

      {/* OCR Resolution Modal */}
      {ocrModalOpen && ocrTargetDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brandText-primary/30 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ocr-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setOcrModalOpen(false);
              setOcrTargetDoc(null);
            }
          }}
        >
          <div className="w-full max-w-lg rounded-panel border border-brandBorder bg-surface p-6 shadow-dialog space-y-4">
            <div className="flex items-center justify-between border-b border-brandBorder pb-3">
              <h2 id="ocr-modal-title" className="text-base font-medium text-brandText-primary">
                Add OCR text for scanned document
              </h2>
              <button
                type="button"
                onClick={() => {
                  setOcrModalOpen(false);
                  setOcrTargetDoc(null);
                }}
                aria-label="Close OCR modal"
                className="h-8 w-8 flex items-center justify-center rounded-control text-brandText-muted hover:text-brandText-primary hover:bg-surface-subtle"
              >
                <X className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>

            <p className="text-xs text-brandText-secondary leading-relaxed">
              Paste transcribed text for <strong className="text-brandText-primary">{ocrTargetDoc.filename}</strong>, or import a plain text file to split and index it.
            </p>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="ocr-text-input" className="text-xs font-medium text-brandText-primary">
                  Extracted text
                </label>
                <label className="text-xs text-accent hover:underline cursor-pointer">
                  <span>Import .txt or .md</span>
                  <input
                    type="file"
                    accept=".txt,.md,.markdown"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setOcrInputText(await f.text());
                      }
                    }}
                  />
                </label>
              </div>
              <textarea
                id="ocr-text-input"
                value={ocrInputText}
                onChange={(e) => setOcrInputText(e.target.value)}
                rows={8}
                placeholder="Paste text extracted from scanned pages..."
                className="w-full rounded-control border border-brandBorder bg-surface p-3 text-xs leading-relaxed text-brandText-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="pt-3 flex items-center justify-end gap-2 border-t border-brandBorder">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOcrModalOpen(false);
                  setOcrTargetDoc(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={isResolvingOcr || !ocrInputText.trim()}
                onClick={handleResolveOcr}
              >
                {isResolvingOcr ? "Indexing..." : "Process and index"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
