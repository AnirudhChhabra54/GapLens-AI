// ==============================================================================
// GapLens AI — Authorization must fail closed when ownership cannot be verified
// Regression for live QA finding: with the public schema missing (or a stale
// PostgREST schema cache during migrations), authorizeWorkspace() previously
// returned ok for ANY signed-in user and ANY workspace id.
// ==============================================================================

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  userId: "user-b" as string | null,
  lookup: { data: null as unknown, error: null as unknown },
};

const chain = () => {
  const q: any = {
    select: () => q,
    eq: () => q,
    in: () => Promise.resolve(state.lookup),
    maybeSingle: () => Promise.resolve(state.lookup),
  };
  return q;
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.userId ? { id: state.userId } : null } }) },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  isSupabaseAdminConfigured: () => true,
  getSupabaseAdmin: () => ({ from: () => chain() }),
}));

import { authorizeWorkspace, verifyQuizQuestionOwnership } from "@/lib/supabase/auth";

const SCHEMA_CACHE_ERROR = {
  code: "PGRST205",
  message: "Could not find the table 'public.workspaces' in the schema cache",
};
const WS = "11111111-1111-4111-8111-111111111111";

describe("authorizeWorkspace fails closed", () => {
  beforeEach(() => {
    state.userId = "user-b";
    state.lookup = { data: null, error: null };
  });

  it("rejects with 503 when the ownership lookup hits a missing schema", async () => {
    state.lookup = { data: null, error: SCHEMA_CACHE_ERROR };
    const result = await authorizeWorkspace(WS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(503);
      expect(result.error).toMatch(/schema is not initialized/i);
    }
  });

  it("still rejects other users' workspaces with 403 and allows the owner", async () => {
    state.lookup = { data: { id: WS, user_id: "user-a" }, error: null };
    expect(await authorizeWorkspace(WS)).toMatchObject({ ok: false, status: 403 });
    state.userId = "user-a";
    expect(await authorizeWorkspace(WS)).toMatchObject({ ok: true, userId: "user-a", isDemo: false });
  });

  it("requires a session before any lookup", async () => {
    state.userId = null;
    expect(await authorizeWorkspace(WS)).toMatchObject({ ok: false, status: 401 });
  });

  it("quiz ownership check also fails closed on a missing schema", async () => {
    state.lookup = { data: null, error: SCHEMA_CACHE_ERROR };
    const r = await verifyQuizQuestionOwnership({ quizId: "q", workspaceId: WS, questionIds: ["a"] });
    expect(r).toMatchObject({ ok: false, status: 503 });
  });
});
