#!/usr/bin/env node
// ==============================================================================
// GapLens AI — Build the one-shot atomic Supabase bootstrap
// Concatenates supabase/migrations/*.sql (in filename order) into
// supabase/bootstrap/gaplens_bootstrap.sql wrapped in BEGIN/COMMIT with a
// preflight guard. Usage: node scripts/build-supabase-bootstrap.mjs [--check]
// --check exits 1 if the committed bootstrap is out of date (used by tests).
// ==============================================================================

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "supabase", "migrations");
const outFile = path.join(root, "supabase", "bootstrap", "gaplens_bootstrap.sql");
const upgradeFile = path.join(root, "supabase", "bootstrap", "study_hub_sync_upgrade.sql");
const SYNC_MIGRATION = "20261221000002_study_hub_sync.sql";

const TABLES = [
  "profiles", "workspaces", "documents", "document_chunks", "topics", "topic_prerequisites",
  "paper_questions", "quizzes", "quiz_questions", "answers", "mastery_snapshots",
  "revision_plans", "revision_tasks", "study_hub_states",
];
const TYPES = [
  "document_type", "document_status", "question_type", "confidence_level",
  "mastery_classification", "evidence_strength", "task_type", "task_status",
];

export function buildBootstrap() {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const list = (xs) => xs.map((x) => `'${x}'`).join(", ");
  const parts = [
    "-- ==============================================================================",
    "-- GapLens AI — Atomic Supabase bootstrap (GENERATED, do not edit by hand)",
    "-- Regenerate with: node scripts/build-supabase-bootstrap.mjs",
    "--",
    "-- For a project with NO GapLens tables yet. Runs every migration below in one",
    "-- transaction: if any statement fails, nothing is applied. It creates objects",
    "-- only; it deletes no data. The preflight aborts if GapLens tables/types exist",
    "-- (apply individual migrations instead in that case).",
    "--",
    "-- Included migrations (sha256):",
    ...files.map((f) => {
      const sha = crypto.createHash("sha256").update(fs.readFileSync(path.join(migrationsDir, f))).digest("hex");
      return `--   ${f}  ${sha.slice(0, 16)}`;
    }),
    "-- ==============================================================================",
    "",
    "BEGIN;",
    "",
    "SET LOCAL search_path = public, extensions;",
    "",
    "-- Preflight: refuse to run over an existing (partial) GapLens schema.",
    "DO $preflight$",
    "BEGIN",
    `    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename IN (${list(TABLES)}))`,
    `       OR EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace`,
    `                  WHERE n.nspname = 'public' AND t.typname IN (${list(TYPES)})) THEN`,
    "        RAISE EXCEPTION 'GapLens bootstrap aborted: GapLens tables or types already exist in schema public. Nothing was changed.';",
    "    END IF;",
    "END",
    "$preflight$;",
    "",
    "-- Keep extensions out of the public schema where Supabase provides one.",
    "CREATE SCHEMA IF NOT EXISTS extensions;",
    "CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions;",
    "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;",
    "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;",
    "",
  ];
  for (const f of files) {
    parts.push(`-- >>>>>>>>>> ${f}`, fs.readFileSync(path.join(migrationsDir, f), "utf8").trimEnd(), `-- <<<<<<<<<< ${f}`, "");
  }
  parts.push("COMMIT;", "");
  return parts.join("\n");
}

/** One-transaction upgrade for a project that already ran the bootstrap without Study Hub sync. */
export function buildStudyHubSyncUpgrade() {
  const body = fs.readFileSync(path.join(migrationsDir, SYNC_MIGRATION), "utf8");
  const sha = crypto.createHash("sha256").update(body).digest("hex").slice(0, 16);
  return [
    "-- ==============================================================================",
    "-- GapLens AI — Study Hub sync upgrade (GENERATED, do not edit by hand)",
    "-- Regenerate with: node scripts/build-supabase-bootstrap.mjs",
    "--",
    "-- For a project where gaplens_bootstrap.sql (or migrations up to",
    "-- 20261221000001) was already applied. Additive: creates one table, one",
    "-- function, one trigger and one read policy; changes and deletes no data.",
    "-- Runs in one transaction; the preflight aborts without changes if the",
    "-- prerequisites are missing or the table already exists.",
    `--   ${SYNC_MIGRATION}  ${sha}`,
    "-- ==============================================================================",
    "",
    "BEGIN;",
    "",
    "SET LOCAL search_path = public, extensions;",
    "",
    "DO $preflight$",
    "BEGIN",
    "    IF to_regclass('public.workspaces') IS NULL OR to_regclass('public.profiles') IS NULL",
    "       OR to_regprocedure('public.gl_require(boolean,text)') IS NULL THEN",
    "        RAISE EXCEPTION 'Study Hub sync upgrade aborted: apply gaplens_bootstrap.sql (through 20261221000001) first. Nothing was changed.';",
    "    END IF;",
    "    IF to_regclass('public.study_hub_states') IS NOT NULL THEN",
    "        RAISE EXCEPTION 'Study Hub sync upgrade aborted: public.study_hub_states already exists. Nothing was changed.';",
    "    END IF;",
    "END",
    "$preflight$;",
    "",
    `-- >>>>>>>>>> ${SYNC_MIGRATION}`,
    body.trimEnd(),
    `-- <<<<<<<<<< ${SYNC_MIGRATION}`,
    "",
    "COMMIT;",
    "",
  ].join("\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const outputs = [[outFile, buildBootstrap()], [upgradeFile, buildStudyHubSyncUpgrade()]];
  if (process.argv.includes("--check")) {
    for (const [file, sql] of outputs) {
      const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (current !== sql) {
        console.error(`${path.relative(root, file)} is out of date. Run: node scripts/build-supabase-bootstrap.mjs`);
        process.exit(1);
      }
    }
    console.log("bootstrap up to date");
  } else {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    for (const [file, sql] of outputs) {
      fs.writeFileSync(file, sql);
      console.log(`wrote ${path.relative(root, file)} (${sql.length} bytes)`);
    }
  }
}
