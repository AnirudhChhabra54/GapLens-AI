// ==============================================================================
// GapLens AI — Auth, Storage & Multi-Tenant Isolation Regression Tests
// Covers storage path guards, cross-tenant API rejection, >4 MB direct Storage
// ingestion, crash-safe schema-valid reindex, workspace DELETE/auth enforcement,
// uploadToken issuance, and dynamic /api/health reporting.
// ==============================================================================

import { describe, it, expect, vi, beforeEach } from "vitest";
import { isOwnedStoragePath } from "@/lib/supabase/storage-path";

const USER_A = "aaaaaaaa-0000-0000-0000-000000000001";
const USER_B = "bbbbbbbb-0000-0000-0000-000000000002";
const WS_A = "11111111-0000-0000-0000-000000000001";
const WS_B = "22222222-0000-0000-0000-000000000002";
const DOC_A = "33333333-0000-0000-0000-000000000001";
const TOPIC_A = "44444444-0000-0000-0000-000000000001";
const TOPIC_B = "44444444-0000-0000-0000-000000000002";
const DEMO_WS = "10000000-0000-0000-0000-000000000001";

const mocks = vi.hoisted(() => ({
  isSupabaseAdminConfigured: vi.fn(() => true),
  getSupabaseAdmin: vi.fn(),
  authorizeWorkspace: vi.fn(),
  getAuthenticatedUserId: vi.fn(),
  embedBatch: vi.fn(async (texts: string[]) =>
    texts.map(() => ({
      embedding: new Array(768).fill(0.01),
      dimensions: 768,
      model: "jina-embeddings-v5-text-nano",
      isMock: true,
    }))
  ),
}));

vi.mock("@/lib/supabase/admin", () => ({
  isSupabaseAdminConfigured: () => mocks.isSupabaseAdminConfigured(),
  getSupabaseAdmin: () => mocks.getSupabaseAdmin(),
}));

vi.mock("@/lib/supabase/auth", () => ({
  authorizeWorkspace: (wsId: string) => mocks.authorizeWorkspace(wsId),
  getAuthenticatedUserId: () => mocks.getAuthenticatedUserId(),
}));

vi.mock("@/lib/ai/gemini", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/gemini")>("@/lib/ai/gemini");
  return {
    ...actual,
    embedBatch: (texts: string[]) => mocks.embedBatch(texts),
  };
});

import { POST as processDocument } from "@/app/api/documents/process/route";
import { POST as reindexDocument } from "@/app/api/documents/[id]/reindex/route";
import { DELETE as deleteDocument } from "@/app/api/documents/[id]/route";
import { POST as addPrerequisite } from "@/app/api/topics/prerequisites/route";
import { POST as createWorkspace } from "@/app/api/workspaces/route";
import { PATCH as patchWorkspace, DELETE as deleteWorkspace } from "@/app/api/workspaces/[id]/route";
import { POST as signUpload } from "@/app/api/upload/sign/route";
import { GET as getHealth, dynamic as healthDynamic } from "@/app/api/health/route";

describe("Storage path ownership guard (isOwnedStoragePath)", () => {
  it("allows valid user/workspace-prefixed paths", () => {
    expect(isOwnedStoragePath(`${USER_A}/${WS_A}/123_notes.pdf`, USER_A, WS_A)).toBe(true);
    expect(isOwnedStoragePath(`${USER_A}/${WS_A}/sub/notes.md`, USER_A, WS_A)).toBe(true);
  });

  it("rejects cross-user, cross-workspace, traversal, and malformed paths", () => {
    expect(isOwnedStoragePath(`${USER_A}/${WS_A}/secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_A}/secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_B}/../${WS_A}/secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_B}/./secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`/${USER_B}/${WS_B}/secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}\\${WS_B}\\secret.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_B}/`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_B}`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(`${USER_B}/${WS_B}/bad\0.pdf`, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath(null, USER_B, WS_B)).toBe(false);
    expect(isOwnedStoragePath("", USER_B, WS_B)).toBe(false);
  });
});

describe("API Multi-Tenant Security & Live-DB Schema Regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isSupabaseAdminConfigured.mockReturnValue(true);
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_B, isDemo: false });
    mocks.getAuthenticatedUserId.mockResolvedValue(USER_B);
  });

  it("POST /api/documents/process rejects cross-tenant storagePath without downloading", async () => {
    const downloadSpy = vi.fn();
    mocks.getSupabaseAdmin.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
      storage: {
        from: () => ({ download: downloadSpy }),
      },
    });

    const req = new Request("http://localhost:3000/api/documents/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: DOC_A,
        workspaceId: WS_B,
        filename: "secret.pdf",
        storagePath: `${USER_A}/${WS_A}/secret.pdf`,
      }),
    });

    const res = await processDocument(req);
    expect(res.status).toBe(403);
    expect(downloadSpy).not.toHaveBeenCalled();
  });

  it("POST /api/documents/process rejects existing document owned by another user", async () => {
    const downloadSpy = vi.fn();
    mocks.getSupabaseAdmin.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: DOC_A,
                workspace_id: WS_B,
                user_id: USER_A,
                filename: "owned_by_a.pdf",
                storage_path: `${USER_A}/${WS_A}/owned_by_a.pdf`,
                doc_type: "material",
              },
              error: null,
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({ download: downloadSpy }),
      },
    });

    const req = new Request("http://localhost:3000/api/documents/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: DOC_A,
        workspaceId: WS_B,
      }),
    });

    const res = await processDocument(req);
    expect(res.status).toBe(403);
    expect(downloadSpy).not.toHaveBeenCalled();
  });

  it("POST /api/documents/process never reads Storage for the public demo workspace (live QA regression)", async () => {
    // Previously: demo auth + unknown documentId + victim storagePath -> service-role
    // download of the victim's file and its text returned as extractedText.
    const downloadSpy = vi.fn(async () => ({
      data: new Blob(["VICTIM PRIVATE NOTES: operating systems exam answers"]),
      error: null,
    }));
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_B, isDemo: true });
    mocks.getSupabaseAdmin.mockReturnValue({
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      }),
      storage: { from: () => ({ download: downloadSpy }) },
    });

    const req = new Request("http://localhost:3000/api/documents/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: "99999999-0000-4000-8000-000000000009",
        workspaceId: DEMO_WS,
        filename: "notes.txt",
        storagePath: `${USER_A}/${WS_A}/1700000000000_notes.txt`,
      }),
    });

    const res = await processDocument(req);
    expect(downloadSpy).not.toHaveBeenCalled();
    const body = await res.text();
    expect(body).not.toContain("VICTIM PRIVATE NOTES");
  });

  it("POST /api/documents/process downloads and indexes >4 MB file directly from Storage without base64", async () => {
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    const contentPrefix = "# Operating Systems Large Notes\n\n## Virtual Memory\nTLB misses traverse multi-level page tables in DRAM before raising a page fault.\n\n";
    const bigText = contentPrefix + "Page table entry validation details. ".repeat(120_000); // >4.2 MB
    expect(Buffer.byteLength(bigText, "utf-8")).toBeGreaterThan(4 * 1024 * 1024);

    const downloadSpy = vi.fn(async () => ({
      data: new Blob([bigText], { type: "text/markdown" }),
      error: null,
    }));
    const insertedChunks: any[] = [];

    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: DOC_A,
                    workspace_id: WS_A,
                    user_id: USER_A,
                    filename: "large_notes.md",
                    storage_path: `${USER_A}/${WS_A}/large_notes.md`,
                    doc_type: "material",
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
            upsert: async () => ({ error: null }),
          };
        }
        return {
          delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          insert: async (rows: any[]) => {
            insertedChunks.push(...rows);
            return { error: null };
          },
        };
      },
      storage: { from: () => ({ download: downloadSpy }) },
    });

    const req = new Request("http://localhost:3000/api/documents/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: DOC_A,
        workspaceId: WS_A,
        filename: "large_notes.md",
        storagePath: `${USER_A}/${WS_A}/large_notes.md`,
        maxChunks: 2,
      }),
    });

    const res = await processDocument(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.status).toBe("indexed");
    expect(data.chunkCount).toBe(2);
    expect(downloadSpy).toHaveBeenCalledWith(`${USER_A}/${WS_A}/large_notes.md`);
    expect(insertedChunks.length).toBe(2);
  });

  it("POST /api/documents/process transitions scanned PDF to needs_ocr and resolves via ocrText", async () => {
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    const scannedPdfStream =
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length 18>>stream\nBT /F1 12 Tf ET\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000105 00000 n \n0000000188 00000 n \ntrailer<</Size 5/Root 1 0 R>>\nstartxref\n256\n%%EOF";

    const downloadSpy = vi.fn(async () => ({
      data: new Blob([scannedPdfStream], { type: "application/pdf" }),
      error: null,
    }));

    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: DOC_A,
                    workspace_id: WS_A,
                    user_id: USER_A,
                    filename: "scanned.pdf",
                    storage_path: `${USER_A}/${WS_A}/scanned.pdf`,
                    doc_type: "material",
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
            upsert: async () => ({ error: null }),
          };
        }
        return {
          delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          insert: async () => ({ error: null }),
        };
      },
      storage: { from: () => ({ download: downloadSpy }) },
    });

    const scanRes = await processDocument(
      new Request("http://localhost:3000/api/documents/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: DOC_A, workspaceId: WS_A }),
      })
    );
    const scanData = await scanRes.json();
    expect(scanRes.status).toBe(200);
    expect(scanData.status).toBe("needs_ocr");

    const ocrRes = await processDocument(
      new Request("http://localhost:3000/api/documents/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: DOC_A,
          workspaceId: WS_A,
          ocrText: "# Transcribed Notes\n\nPeterson algorithm needs memory barriers on multicore CPUs.",
        }),
      })
    );
    const ocrData = await ocrRes.json();
    expect(ocrRes.status).toBe(200);
    expect(ocrData.success).toBe(true);
    expect(ocrData.status).toBe("indexed");
    expect(ocrData.chunkCount).toBeGreaterThanOrEqual(1);
  });

  it("POST /api/documents/[id]/reindex omits invalid columns, inserts v2 before deleting old, and blocks cross-user", async () => {
    const ops: string[] = [];
    let insertedRows: any[] = [];

    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: DOC_A,
                      workspace_id: WS_A,
                      user_id: USER_A,
                      filename: "notes.md",
                      storage_path: `${USER_A}/${WS_A}/notes.md`,
                      index_version: 1,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => ({ data: { id: DOC_A, index_version: 2, status: "indexed" }, error: null }),
                }),
              }),
            }),
          };
        }
        return {
          delete: () => ({
            eq: () => ({
              eq: async () => {
                ops.push("delete_next_version");
                return { error: null };
              },
              neq: async () => {
                ops.push("delete_old_versions");
                return { error: null };
              },
            }),
          }),
          insert: async (rows: any[]) => {
            ops.push("insert_new_version");
            insertedRows = rows;
            return { error: null };
          },
        };
      },
      storage: {
        from: () => ({
          download: async () => ({
            data: new Blob(["# Deadlock\n\nMutual exclusion, hold and wait, no preemption, circular wait."], {
              type: "text/markdown",
            }),
            error: null,
          }),
        }),
      },
    });

    const okRes = await reindexDocument(
      new Request(`http://localhost:3000/api/documents/${DOC_A}/reindex`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: WS_A }),
      }),
      { params: { id: DOC_A } }
    );
    expect(okRes.status).toBe(200);
    expect(insertedRows.length).toBeGreaterThan(0);
    expect(insertedRows[0].token_count).toBeUndefined();
    expect(insertedRows[0].char_count).toBeUndefined();
    expect(insertedRows[0].index_version).toBe(2);
    expect(ops).toEqual(["delete_next_version", "insert_new_version", "delete_old_versions"]);

    // Cross-user rejection
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_B, isDemo: false });
    const crossRes = await reindexDocument(
      new Request(`http://localhost:3000/api/documents/${DOC_A}/reindex`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: WS_A }),
      }),
      { params: { id: DOC_A } }
    );
    expect(crossRes.status).toBe(403);
  });

  it("DELETE /api/documents/[id] checks user_id and storage ownership before removing", async () => {
    const removeSpy = vi.fn(async () => ({ error: null }));
    const eqCalls: Array<[string, string]> = [];

    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => {
              const chain: any = {
                eq: (col: string, val: string) => {
                  eqCalls.push([col, val]);
                  return chain;
                },
                maybeSingle: async () => ({
                  data: {
                    id: DOC_A,
                    user_id: USER_A,
                    workspace_id: WS_A,
                    storage_path: `${USER_B}/${WS_B}/foreign.pdf`,
                  },
                  error: null,
                }),
              };
              return chain;
            },
            delete: () => {
              const chain: any = {
                eq: () => chain,
                then: (resolve: any) => resolve({ error: null }),
              };
              return chain;
            },
          };
        }
        return {
          delete: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        };
      },
      storage: { from: () => ({ remove: removeSpy }) },
    });

    const res = await deleteDocument(
      new Request(`http://localhost:3000/api/documents/${DOC_A}?workspaceId=${WS_A}`, { method: "DELETE" }),
      { params: { id: DOC_A } }
    );
    expect(res.status).toBe(200);
    expect(eqCalls).toContainEqual(["user_id", USER_A]);
    // Foreign storage path must NOT be passed to storage.remove()
    expect(removeSpy).not.toHaveBeenCalled();

    // Cross-tenant workspace denied by authorizeWorkspace
    mocks.authorizeWorkspace.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    const denied = await deleteDocument(
      new Request(`http://localhost:3000/api/documents/${DOC_A}?workspaceId=${WS_A}`, { method: "DELETE" }),
      { params: { id: DOC_A } }
    );
    expect(denied.status).toBe(403);
  });

  it("POST /api/topics/prerequisites rejects cross-workspace topics with 404", async () => {
    const upsertSpy = vi.fn();
    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "topics") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ id: TOPIC_B }], // TOPIC_A missing from workspace WS_B
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          upsert: upsertSpy,
        };
      },
    });

    const res = await addPrerequisite(
      new Request("http://localhost:3000/api/topics/prerequisites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: WS_B,
          topicId: TOPIC_B,
          prerequisiteTopicId: TOPIC_A,
        }),
      })
    );
    expect(res.status).toBe(404);
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("workspace POST never reports success when the schema is missing (live QA regression)", async () => {
    mocks.getAuthenticatedUserId.mockResolvedValue(USER_A);
    mocks.getSupabaseAdmin.mockReturnValue({
      from: () => ({
        insert: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: { code: "PGRST205", message: "Could not find the table 'public.workspaces' in the schema cache" },
            }),
          }),
        }),
      }),
    });
    const res = await createWorkspace(
      new Request("http://localhost:3000/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Not saved" }),
      })
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBeUndefined();
    expect(body.workspace).toBeUndefined();
    expect(body.code).toBe("SCHEMA_MISSING");
  });

  it("workspace POST requires auth when live; PATCH/DELETE enforce ownership and protect demo", async () => {
    mocks.getAuthenticatedUserId.mockResolvedValue(null);
    const unauthPost = await createWorkspace(
      new Request("http://localhost:3000/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Unauthorized Course" }),
      })
    );
    expect(unauthPost.status).toBe(401);

    // Demo workspace cannot be deleted
    const demoDelete = await deleteWorkspace(
      new Request(`http://localhost:3000/api/workspaces/${DEMO_WS}`, { method: "DELETE" }),
      { params: { id: DEMO_WS } }
    );
    expect(demoDelete.status).toBe(400);

    // Cross-tenant PATCH rejected
    mocks.authorizeWorkspace.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    const crossPatch = await patchWorkspace(
      new Request(`http://localhost:3000/api/workspaces/${WS_A}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hijacked" }),
      }),
      { params: { id: WS_A } }
    );
    expect(crossPatch.status).toBe(403);

    // Owned DELETE cleans up owned storage objects and skips foreign ones
    const removeSpy = vi.fn(async () => ({ error: null }));
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    mocks.getSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [
                    { storage_path: `${USER_A}/${WS_A}/mine.pdf` },
                    { storage_path: `${USER_B}/${WS_B}/foreign.pdf` },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          delete: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        };
      },
      storage: { from: () => ({ remove: removeSpy }) },
    });

    const ownedDelete = await deleteWorkspace(
      new Request(`http://localhost:3000/api/workspaces/${WS_A}`, { method: "DELETE" }),
      { params: { id: WS_A } }
    );
    expect(ownedDelete.status).toBe(200);
    expect(removeSpy).toHaveBeenCalledWith([`${USER_A}/${WS_A}/mine.pdf`]);
  });

  it("POST /api/upload/sign returns uploadToken for live signed uploads (>4 MB)", async () => {
    mocks.authorizeWorkspace.mockResolvedValue({ ok: true, userId: USER_A, isDemo: false });
    mocks.getSupabaseAdmin.mockReturnValue({
      storage: {
        from: () => ({
          createSignedUploadUrl: async (storagePath: string) => ({
            data: {
              signedUrl: `https://example.supabase.co/storage/v1/upload/sign/${storagePath}`,
              token: "signed-upload-token-123",
              path: storagePath,
            },
            error: null,
          }),
        }),
      },
      from: () => ({
        insert: () => ({
          select: () => ({
            single: async () => ({ data: { id: DOC_A }, error: null }),
          }),
        }),
      }),
    });

    const res = await signUpload(
      new Request("http://localhost:3000/api/upload/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: WS_A,
          filename: "big-lecture.pdf",
          fileType: "application/pdf",
          declaredSizeBytes: 5 * 1024 * 1024,
          docType: "material",
        }),
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.uploadToken).toBe("signed-upload-token-123");
    expect(data.storagePath).toContain(`${USER_A}/${WS_A}/`);
  });

  it("GET /api/health is force-dynamic and reports storage and database errors", async () => {
    expect(healthDynamic).toBe("force-dynamic");
    mocks.getSupabaseAdmin.mockReturnValue({
      from: () => ({
        select: () => ({
          limit: async () => ({ error: { message: "TypeError: fetch failed" } }),
        }),
      }),
      storage: {
        listBuckets: async () => ({ data: null, error: { message: "fetch failed" } }),
      },
    });

    const res = await getHealth();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("degraded");
    expect(data.database.error).toBe("TypeError: fetch failed");
    expect(data.storage.error).toBe("fetch failed");
    expect(data.storage.documentsBucketReady).toBe(false);
  });
});
