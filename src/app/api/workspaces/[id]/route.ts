// ==============================================================================
// GapLens AI — Workspace Settings & Updates API Route
// PATCH /api/workspaces/[id]
// Updates title, exam date, and daily study minutes for a workspace.
// ==============================================================================

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "@/lib/supabase/admin";
import { authorizeWorkspace } from "@/lib/supabase/auth";
import { isOwnedStoragePath } from "@/lib/supabase/storage-path";
import { isMissingSchemaError } from "@/lib/supabase/errors";
import { DEMO_WORKSPACE } from "@/lib/demo/os-cs301-fixture";

const PatchWorkspaceSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  description: z.string().nullable().optional(),
  examDate: z.string().nullable().optional(),
  exam_date: z.string().nullable().optional(),
  dailyStudyMinutes: z.number().int().min(15).max(1440).optional(),
  daily_study_minutes: z.number().int().min(15).max(1440).optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const workspaceId = params.id;
    const json = await request.json();
    const parsed = PatchWorkspaceSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid workspace settings", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const auth = await authorizeWorkspace(workspaceId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { title, description } = parsed.data;
    const examDate = parsed.data.examDate !== undefined ? parsed.data.examDate : parsed.data.exam_date;
    const dailyStudyMinutes = parsed.data.dailyStudyMinutes ?? parsed.data.daily_study_minutes;

    if (auth.isDemo || !isSupabaseAdminConfigured()) {
      return NextResponse.json({
        success: true,
        workspace: {
          ...DEMO_WORKSPACE,
          title: title ?? DEMO_WORKSPACE.title,
          description: description !== undefined ? description : DEMO_WORKSPACE.description,
          exam_date: examDate !== undefined ? examDate : DEMO_WORKSPACE.exam_date,
          daily_study_minutes: dailyStudyMinutes ?? DEMO_WORKSPACE.daily_study_minutes,
          updated_at: new Date().toISOString(),
        },
        isDemo: true,
      });
    }

    const admin = getSupabaseAdmin();

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (title !== undefined) updatePayload.title = title;
    if (description !== undefined) updatePayload.description = description;
    if (examDate !== undefined) updatePayload.exam_date = examDate;
    if (dailyStudyMinutes !== undefined) updatePayload.daily_study_minutes = dailyStudyMinutes;

    const { data: updatedWorkspace, error: updateErr } = await admin
      .from("workspaces")
      .update(updatePayload as any)
      .eq("id", workspaceId)
      .eq("user_id", auth.userId)
      .select()
      .single();

    if (updateErr) {
      if (isMissingSchemaError(updateErr)) {
        return NextResponse.json({
          success: true,
          isOffline: true,
          workspace: {
            id: workspaceId,
            title: title ?? "My Course Workspace",
            description: description ?? null,
            exam_date: examDate ?? null,
            daily_study_minutes: dailyStudyMinutes ?? 60,
            updated_at: new Date().toISOString(),
          },
        });
      }
      return NextResponse.json(
        { error: "Failed to update workspace", details: updateErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      workspace: updatedWorkspace,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Internal workspace update error", details: err?.message || String(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const workspaceId = params.id;

    if (workspaceId === DEMO_WORKSPACE.id) {
      return NextResponse.json(
        { error: "The sample course workspace cannot be deleted." },
        { status: 400 }
      );
    }

    const auth = await authorizeWorkspace(workspaceId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json({
        success: true,
        workspaceId,
        isOffline: true,
      });
    }

    const admin = getSupabaseAdmin();

    // Best-effort cleanup of owned Storage objects before cascading workspace delete
    const { data: docs, error: docsErr } = await admin
      .from("documents")
      .select("storage_path")
      .eq("workspace_id", workspaceId)
      .eq("user_id", auth.userId);

    if (docsErr && !isMissingSchemaError(docsErr)) {
      return NextResponse.json(
        { error: "Failed to verify workspace documents", details: docsErr.message },
        { status: 500 }
      );
    }

    if (!docsErr && Array.isArray(docs) && docs.length > 0) {
      const ownedPaths = docs
        .map((d) => d.storage_path)
        .filter((p): p is string => isOwnedStoragePath(p, auth.userId, workspaceId));

      if (ownedPaths.length > 0) {
        try {
          await admin.storage.from("documents").remove(ownedPaths);
        } catch (storageErr) {
          console.warn("[Workspace Delete] Storage removal notice:", storageErr);
        }
      }
    }

    const { error: deleteErr } = await admin
      .from("workspaces")
      .delete()
      .eq("id", workspaceId)
      .eq("user_id", auth.userId);

    if (deleteErr) {
      if (isMissingSchemaError(deleteErr)) {
        return NextResponse.json({
          success: true,
          workspaceId,
          isOffline: true,
        });
      }
      return NextResponse.json(
        { error: "Failed to delete workspace", details: deleteErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      workspaceId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Internal workspace delete error", details: err?.message || String(err) },
      { status: 500 }
    );
  }
}
