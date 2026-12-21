// ==============================================================================
// GapLens AI — Study Hub cross-device sync
// GET  /api/study-hub/sync?workspaceId=…   -> { doc, revision, updatedAt }
// PUT  /api/study-hub/sync { workspaceId, doc } -> merged { doc, revision, … }
//
// The caller's identity comes only from the session cookie; the workspace must
// be theirs (authorizeWorkspace fails closed). The server merges the upload
// into the stored document (see src/lib/study-hub/sync.ts) and saves it with a
// compare-and-swap on `revision`, retrying on a concurrent write, so racing
// devices or tabs never overwrite each other's progress.
// ==============================================================================

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "@/lib/supabase/admin";
import { authorizeWorkspace } from "@/lib/supabase/auth";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import {
  canonicalJson,
  emptySyncDoc,
  mergeSyncDocs,
  sanitizeSyncDoc,
  SYNC_LIMITS,
  type StudyHubSyncDoc,
} from "@/lib/study-hub/sync";

export const dynamic = "force-dynamic";

const MAX_ATTEMPTS = 5;
const UNAVAILABLE = {
  error: "Cloud sync is not set up on this server yet. Progress is saved on this device.",
  code: "SYNC_UNAVAILABLE",
} as const;

const WorkspaceIdSchema = z.string().uuid("Invalid workspace ID");
const PutSchema = z.object({ workspaceId: WorkspaceIdSchema, doc: z.unknown() });

type Authorized = { userId: string; workspaceId: string };

async function authorize(workspaceId: string): Promise<Authorized | NextResponse> {
  const auth = await authorizeWorkspace(workspaceId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.isDemo) {
    return NextResponse.json(
      { error: "The sample course keeps progress in this browser only.", code: "DEMO_LOCAL_ONLY" },
      { status: 400 }
    );
  }
  if (!isSupabaseAdminConfigured()) return NextResponse.json(UNAVAILABLE, { status: 503 });
  return { userId: auth.userId, workspaceId };
}

function dbFailure(error: { message?: string; code?: string } | null) {
  if (isMissingSchemaError(error)) return NextResponse.json(UNAVAILABLE, { status: 503 });
  return NextResponse.json({ error: "Study Hub sync failed. Your progress is still saved on this device.", code: "SYNC_FAILED" }, { status: 500 });
}

const noStore = { "Cache-Control": "no-store" };

async function readRow({ userId, workspaceId }: Authorized) {
  return getSupabaseAdmin()
    .from("study_hub_states")
    .select("id, state, revision, updated_at")
    .eq("user_id", userId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
}

export async function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "";
  if (!WorkspaceIdSchema.safeParse(workspaceId).success) {
    return NextResponse.json({ error: "Invalid workspace ID" }, { status: 400 });
  }
  const who = await authorize(workspaceId);
  if (who instanceof NextResponse) return who;

  const { data, error } = await readRow(who);
  if (error) return dbFailure(error);
  return NextResponse.json(
    {
      success: true,
      doc: (data && sanitizeSyncDoc(data.state)) ?? emptySyncDoc(),
      revision: data?.revision ?? 0,
      updatedAt: data?.updated_at ?? null,
    },
    { headers: noStore }
  );
}

export async function PUT(request: Request) {
  const text = await request.text();
  if (text.length > SYNC_LIMITS.bytes) {
    return NextResponse.json({ error: "Study Hub data is too large to sync.", code: "SYNC_TOO_LARGE" }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = PutSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request parameters" }, { status: 400 });
  const incoming = sanitizeSyncDoc(parsed.data.doc);
  if (!incoming) return NextResponse.json({ error: "Unsupported Study Hub document", code: "SYNC_BAD_DOC" }, { status: 400 });

  const who = await authorize(parsed.data.workspaceId);
  if (who instanceof NextResponse) return who;
  const admin = getSupabaseAdmin();

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data: row, error } = await readRow(who);
    if (error) return dbFailure(error);

    if (!row) {
      const doc = mergeSyncDocs(emptySyncDoc(), incoming);
      const { data: created, error: insertError } = await admin
        .from("study_hub_states")
        .insert({ user_id: who.userId, workspace_id: who.workspaceId, state: doc as unknown as Record<string, unknown> })
        .select("revision, updated_at")
        .single();
      if (insertError?.code === "23505") continue; // another device created it first: merge into theirs
      if (insertError || !created) return dbFailure(insertError);
      return NextResponse.json({ success: true, doc, revision: created.revision, updatedAt: created.updated_at, created: true }, { headers: noStore });
    }

    const stored: StudyHubSyncDoc = sanitizeSyncDoc(row.state) ?? emptySyncDoc();
    const doc = mergeSyncDocs(stored, incoming);
    const serialized = canonicalJson(doc);
    if (serialized === canonicalJson(stored)) {
      return NextResponse.json({ success: true, doc, revision: row.revision, updatedAt: row.updated_at, unchanged: true }, { headers: noStore });
    }
    if (serialized.length > SYNC_LIMITS.bytes) {
      return NextResponse.json({ error: "Study Hub data is too large to sync.", code: "SYNC_TOO_LARGE" }, { status: 413 });
    }
    const { data: updated, error: updateError } = await admin
      .from("study_hub_states")
      .update({ state: doc as unknown as Record<string, unknown>, revision: row.revision + 1 })
      .eq("id", row.id)
      .eq("revision", row.revision)
      .select("revision, updated_at");
    if (updateError) return dbFailure(updateError);
    if (updated && updated.length === 1) {
      return NextResponse.json({ success: true, doc, revision: updated[0].revision, updatedAt: updated[0].updated_at }, { headers: noStore });
    }
    // Lost a race with another device: re-read and merge again.
  }
  return NextResponse.json(
    { error: "Another device is syncing right now. Retrying shortly.", code: "SYNC_CONFLICT" },
    { status: 409 }
  );
}
