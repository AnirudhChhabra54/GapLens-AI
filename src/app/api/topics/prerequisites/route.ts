// ==============================================================================
// GapLens AI — Interactive Prerequisite DAG Edge API Route
// POST /api/topics/prerequisites — links a prerequisite edge (with cycle check).
// DELETE /api/topics/prerequisites?id=...&workspaceId=... — removes an edge.
// ==============================================================================

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "@/lib/supabase/admin";
import { authorizeWorkspace } from "@/lib/supabase/auth";
import { isMissingSchemaError, SCHEMA_MISSING_MESSAGE } from "@/lib/supabase/errors";
import { wouldCreateCycle } from "@/lib/algorithms/prerequisite-graph";

const AddPrerequisiteSchema = z.object({
  workspaceId: z.string().uuid("Invalid workspace ID"),
  topicId: z.string().min(1),
  prerequisiteTopicId: z.string().min(1),
  rationale: z.string().optional(),
  existingEdges: z
    .array(
      z.object({
        topic_id: z.string(),
        prerequisite_topic_id: z.string(),
      })
    )
    .optional(),
});

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const parsed = AddPrerequisiteSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid prerequisite parameters", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { workspaceId, topicId, prerequisiteTopicId, rationale, existingEdges } = parsed.data;

    if (topicId === prerequisiteTopicId) {
      return NextResponse.json(
        { error: "A topic cannot depend on itself." },
        { status: 400 }
      );
    }

    const auth = await authorizeWorkspace(workspaceId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let workspaceEdges: Array<{ topic_id: string; prerequisite_topic_id: string }> =
      existingEdges || [];

    if (!auth.isDemo && isSupabaseAdminConfigured()) {
      const admin = getSupabaseAdmin();
      const { data: matchedTopics, error: topicCheckErr } = await admin
        .from("topics")
        .select("id")
        .eq("workspace_id", workspaceId)
        .in("id", [topicId, prerequisiteTopicId]);

      if (topicCheckErr) {
        // Fail closed: never create an edge whose topics could not be verified.
        return NextResponse.json(
          isMissingSchemaError(topicCheckErr)
            ? { error: SCHEMA_MISSING_MESSAGE }
            : { error: "Failed to verify topic ownership.", details: topicCheckErr.message },
          { status: isMissingSchemaError(topicCheckErr) ? 503 : 500 }
        );
      }

      if (!topicCheckErr) {
        const distinctIds = new Set((matchedTopics || []).map((t) => t.id));
        if (distinctIds.size < 2) {
          return NextResponse.json(
            { error: "One or both topics were not found in this workspace." },
            { status: 404 }
          );
        }
      }

      const { data: liveEdges, error: edgesErr } = await admin
        .from("topic_prerequisites")
        .select("topic_id, prerequisite_topic_id")
        .eq("workspace_id", workspaceId);
      if (!edgesErr && Array.isArray(liveEdges)) {
        workspaceEdges = liveEdges;
      } else if (edgesErr && !isMissingSchemaError(edgesErr)) {
        return NextResponse.json(
          { error: "Failed to validate existing prerequisites.", details: edgesErr.message },
          { status: 500 }
        );
      }
    }

    if (wouldCreateCycle(workspaceEdges, topicId, prerequisiteTopicId)) {
      return NextResponse.json(
        { error: "Adding this prerequisite would create a circular dependency." },
        { status: 400 }
      );
    }

    const edge = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      topic_id: topicId,
      prerequisite_topic_id: prerequisiteTopicId,
      is_inferred: false,
      confidence: 1.0,
      source_rationale: rationale || "Added manually in curriculum dependency editor.",
      created_at: new Date().toISOString(),
    };

    if (auth.isDemo || !isSupabaseAdminConfigured()) {
      return NextResponse.json({ success: true, prerequisite: edge, isOffline: true });
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("topic_prerequisites")
      .upsert(edge, { onConflict: "topic_id,prerequisite_topic_id", ignoreDuplicates: false })
      .select()
      .single();

    if (error) {
      if (isMissingSchemaError(error)) {
        return NextResponse.json({ success: true, prerequisite: edge, isOffline: true });
      }
      return NextResponse.json(
        { error: "Failed to save prerequisite link", details: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, prerequisite: data || edge });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to link prerequisite", details: err?.message || String(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const workspaceId = searchParams.get("workspaceId");

    if (!id || !workspaceId) {
      return NextResponse.json(
        { error: "Query parameters 'id' and 'workspaceId' are required." },
        { status: 400 }
      );
    }

    const auth = await authorizeWorkspace(workspaceId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    if (auth.isDemo || !isSupabaseAdminConfigured()) {
      return NextResponse.json({ success: true, id, isOffline: true });
    }

    const admin = getSupabaseAdmin();
    const { error } = await admin
      .from("topic_prerequisites")
      .delete()
      .eq("id", id)
      .eq("workspace_id", workspaceId);

    if (error && !isMissingSchemaError(error)) {
      return NextResponse.json(
        { error: "Failed to remove prerequisite link", details: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to remove prerequisite", details: err?.message || String(err) },
      { status: 500 }
    );
  }
}
