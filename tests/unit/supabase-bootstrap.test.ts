// ==============================================================================
// GapLens AI — Supabase bootstrap/migration structure guards
// The bootstrap must match the migrations exactly and stay a single atomic
// transaction; the hardening migration must cover every tenant-scoped table.
// ==============================================================================

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildBootstrap } from "../../scripts/build-supabase-bootstrap.mjs";

const root = process.cwd();
const bootstrapPath = path.join(root, "supabase/bootstrap/gaplens_bootstrap.sql");
const hardening = fs.readFileSync(path.join(root, "supabase/migrations/20261221000001_tenant_integrity_hardening.sql"), "utf8");

describe("Supabase bootstrap", () => {
  it("is regenerated from the current migrations (no drift)", () => {
    expect(fs.readFileSync(bootstrapPath, "utf8")).toBe(buildBootstrap());
  });

  it("is one transaction with a preflight guard and no nested transaction control", () => {
    const sql = fs.readFileSync(bootstrapPath, "utf8");
    // Strip dollar-quoted bodies (PL/pgSQL BEGIN/END blocks), then look for
    // top-level transaction control (END; at top level would mean COMMIT).
    const topLevel = sql.replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "$$body$$").replace(/--[^\n]*/g, "");
    const control = topLevel
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION|SAVEPOINT|RELEASE)\b/i.test(l));
    expect(control).toEqual(["BEGIN;", "COMMIT;"]);
    expect(sql.indexOf("$preflight$")).toBeLessThan(sql.indexOf("CREATE TABLE"));
    expect(sql).toMatch(/bootstrap aborted/);
    // No data-destroying statements (a REVOKE ... TRUNCATE privilege list is fine).
    expect(sql).not.toMatch(/^\s*(DROP TABLE|TRUNCATE|DELETE FROM)\b/im);
  });
});

describe("Tenant integrity hardening migration", () => {
  const tables = [
    "documents", "document_chunks", "topics", "topic_prerequisites", "paper_questions",
    "quizzes", "quiz_questions", "answers", "mastery_snapshots", "revision_plans", "revision_tasks",
  ];

  it("defines a SECURITY DEFINER check with an update guard for every tenant-scoped table", () => {
    for (const t of tables) {
      const fn = hardening.slice(hardening.indexOf(`FUNCTION public.gl_check_${t}()`));
      expect(fn, t).toMatch(/^FUNCTION public\.gl_check_\w+\(\)\s+RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/);
      expect(fn.slice(0, fn.indexOf("END;\n$$;")), t).toContain("IF TG_OP = 'UPDATE' AND NOT (");
      expect(hardening).toContain(`'${t}'`);
    }
  });

  it("removes student write access to grading tables and hides answer keys", () => {
    expect(hardening).toContain('DROP POLICY IF EXISTS "Users can manage own quiz answers" ON public.answers;');
    expect(hardening).toContain('DROP POLICY IF EXISTS "Users can record own mastery snapshots" ON public.mastery_snapshots;');
    expect(hardening).toMatch(/REVOKE SELECT, INSERT, UPDATE, DELETE ON public\.quiz_questions FROM anon, authenticated;/);
    const grant = hardening.slice(hardening.indexOf("GRANT SELECT ("), hardening.indexOf("ON public.quiz_questions TO authenticated"));
    expect(grant).not.toMatch(/answer_key|explanation|rubric/);
  });

  it("requires Storage uploads to target an owned workspace folder", () => {
    const insertPolicy = hardening.slice(hardening.indexOf('CREATE POLICY "Users can upload course documents"'));
    expect(insertPolicy.slice(0, 600)).toMatch(/\(storage\.foldername\(name\)\)\[2\] AND w\.user_id = auth\.uid\(\)/);
  });

  it("never deletes data or validates existing rows", () => {
    expect(hardening).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE)\b/i);
    expect(hardening.match(/ADD CONSTRAINT[^;]+;/g)?.every((c) => c.includes("NOT VALID"))).toBe(true);
  });
});

describe("Study Hub sync upgrade", () => {
  const upgrade = fs.readFileSync(path.join(root, "supabase/bootstrap/study_hub_sync_upgrade.sql"), "utf8");

  it("is generated, atomic, additive and guarded", async () => {
    const { buildStudyHubSyncUpgrade } = await import("../../scripts/build-supabase-bootstrap.mjs");
    expect(upgrade).toBe(buildStudyHubSyncUpgrade());
    expect(upgrade.trimEnd().startsWith("--")).toBe(true);
    expect(upgrade).toMatch(/^BEGIN;$/m);
    expect(upgrade.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(upgrade).toMatch(/to_regclass\('public\.study_hub_states'\) IS NOT NULL/);
    expect(upgrade).not.toMatch(/^\s*(DROP TABLE|TRUNCATE|DELETE FROM|ALTER TABLE public\.(?!study_hub_states))/im);
  });

  it("lets students read only their own state and write nothing directly", () => {
    expect(upgrade).toMatch(/FOR SELECT TO authenticated\s+USING \(\s+user_id = auth\.uid\(\)/);
    expect(upgrade).toContain("REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.study_hub_states FROM anon, authenticated;");
    expect(upgrade).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)/);
  });
});
