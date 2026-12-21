-- ==============================================================================
-- GapLens AI — Atomic Supabase bootstrap (GENERATED, do not edit by hand)
-- Regenerate with: node scripts/build-supabase-bootstrap.mjs
--
-- For a project with NO GapLens tables yet. Runs every migration below in one
-- transaction: if any statement fails, nothing is applied. It creates objects
-- only; it deletes no data. The preflight aborts if GapLens tables/types exist
-- (apply individual migrations instead in that case).
--
-- Included migrations (sha256):
--   20261118000001_create_schema.sql  91039d6f06b4058d
--   20261118000002_hybrid_search_rpc.sql  ba2de9109a0a0882
--   20261118000003_rls_and_storage.sql  d0ee4b460d2682b8
--   20261221000001_tenant_integrity_hardening.sql  9efbddfe06ac6bd5
--   20261221000002_study_hub_sync.sql  f0b1690629b0ace6
-- ==============================================================================

BEGIN;

SET LOCAL search_path = public, extensions;

-- Preflight: refuse to run over an existing (partial) GapLens schema.
DO $preflight$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('profiles', 'workspaces', 'documents', 'document_chunks', 'topics', 'topic_prerequisites', 'paper_questions', 'quizzes', 'quiz_questions', 'answers', 'mastery_snapshots', 'revision_plans', 'revision_tasks', 'study_hub_states'))
       OR EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                  WHERE n.nspname = 'public' AND t.typname IN ('document_type', 'document_status', 'question_type', 'confidence_level', 'mastery_classification', 'evidence_strength', 'task_type', 'task_status')) THEN
        RAISE EXCEPTION 'GapLens bootstrap aborted: GapLens tables or types already exist in schema public. Nothing was changed.';
    END IF;
END
$preflight$;

-- Keep extensions out of the public schema where Supabase provides one.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- >>>>>>>>>> 20261118000001_create_schema.sql
-- ==============================================================================
-- GapLens AI Migration 1: Extensions, Enums, and 13 Core Tables
-- ==============================================================================

-- 1. Enable Required Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 2. Domain Enums
CREATE TYPE document_type AS ENUM ('syllabus', 'material', 'past_paper');
CREATE TYPE document_status AS ENUM (
    'uploaded',
    'extracting',
    'chunking',
    'embedding',
    'indexed',
    'needs_ocr',
    'failed',
    'cancelled'
);
CREATE TYPE question_type AS ENUM ('mcq', 'short_answer');
CREATE TYPE confidence_level AS ENUM ('low', 'medium', 'high');
CREATE TYPE mastery_classification AS ENUM ('unassessed', 'weak', 'medium', 'strong');
CREATE TYPE evidence_strength AS ENUM ('early_signal', 'developing_evidence', 'strong_evidence');
CREATE TYPE task_type AS ENUM ('read_source', 'copilot_lesson', 'practice_drill', 'retest', 'spaced_review');
CREATE TYPE task_status AS ENUM ('pending', 'completed', 'skipped');

-- 3. Core Tables

-- 3.1 profiles (User metadata linked to Supabase Auth)
CREATE TABLE profiles (
    id UUID PRIMARY KEY, -- references auth.users(id) on Supabase
    email TEXT NOT NULL,
    full_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.2 workspaces (Subject/course container per student)
CREATE TABLE workspaces (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    exam_date DATE,
    daily_study_minutes INTEGER NOT NULL DEFAULT 60,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_workspaces_user ON workspaces(user_id);

-- 3.3 documents (Uploaded course files and ingestion state machine)
CREATE TABLE documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    file_type TEXT NOT NULL,
    declared_size_bytes BIGINT NOT NULL,
    doc_type document_type NOT NULL,
    status document_status NOT NULL DEFAULT 'uploaded',
    page_count INTEGER DEFAULT 0,
    extracted_char_count INTEGER DEFAULT 0,
    chunk_count INTEGER DEFAULT 0,
    current_checkpoint JSONB DEFAULT '{}'::jsonb,
    error_message TEXT,
    parser_version TEXT DEFAULT '1.0',
    index_version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_documents_workspace ON documents(workspace_id);
CREATE INDEX idx_documents_user ON documents(user_id);
CREATE INDEX idx_documents_status ON documents(status);

-- 3.4 document_chunks (768d vector embeddings and full-text search)
CREATE TABLE document_chunks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    index_version INTEGER NOT NULL DEFAULT 1,
    page_start INTEGER NOT NULL,
    page_end INTEGER NOT NULL,
    section_heading TEXT,
    content TEXT NOT NULL,
    embedding VECTOR(768) NOT NULL,
    embedding_model TEXT NOT NULL DEFAULT 'gemini-embedding-001',
    embedding_dimensions INTEGER NOT NULL DEFAULT 768,
    fts TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_document_chunk UNIQUE (document_id, chunk_index, index_version)
);
CREATE INDEX idx_chunks_workspace ON document_chunks(workspace_id);
CREATE INDEX idx_chunks_document ON document_chunks(document_id);
CREATE INDEX idx_chunks_fts ON document_chunks USING GIN(fts);
CREATE INDEX idx_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);

-- 3.5 topics (Syllabus topic hierarchy, exam signals, and cached mastery)
CREATE TABLE topics (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES topics(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    unit_module TEXT,
    order_index INTEGER NOT NULL DEFAULT 0,
    learning_objectives TEXT[],
    source_chunk_id UUID REFERENCES document_chunks(id) ON DELETE SET NULL,
    extraction_confidence NUMERIC(4,3) DEFAULT 1.0,
    exam_frequency INTEGER DEFAULT 0,
    exam_total_marks INTEGER DEFAULT 0,
    exam_weight NUMERIC(5,4) DEFAULT 0.0,
    current_mastery NUMERIC(5,2) DEFAULT 0.0,
    classification mastery_classification NOT NULL DEFAULT 'unassessed',
    evidence_level evidence_strength NOT NULL DEFAULT 'early_signal',
    total_attempts INTEGER DEFAULT 0,
    correct_attempts INTEGER DEFAULT 0,
    blind_spot_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_topics_workspace ON topics(workspace_id);
CREATE INDEX idx_topics_parent ON topics(parent_id);

-- 3.6 topic_prerequisites (Directed prerequisite edges)
CREATE TABLE topic_prerequisites (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    prerequisite_topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    is_inferred BOOLEAN NOT NULL DEFAULT false,
    confidence NUMERIC(4,3) DEFAULT 1.0,
    source_rationale TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_prerequisite UNIQUE (topic_id, prerequisite_topic_id)
);
CREATE INDEX idx_prereq_workspace ON topic_prerequisites(workspace_id);
CREATE INDEX idx_prereq_topic ON topic_prerequisites(topic_id);
CREATE INDEX idx_prereq_target ON topic_prerequisites(prerequisite_topic_id);

-- 3.7 paper_questions (Past exam questions mapped to syllabus topics)
CREATE TABLE paper_questions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    paper_year INTEGER,
    paper_name TEXT,
    question_number TEXT NOT NULL,
    question_text TEXT NOT NULL,
    marks INTEGER NOT NULL DEFAULT 1,
    mapped_topic_id UUID REFERENCES topics(id) ON DELETE SET NULL,
    mapping_confidence NUMERIC(4,3) NOT NULL DEFAULT 0.0,
    needs_review BOOLEAN NOT NULL DEFAULT false,
    supporting_chunk_id UUID REFERENCES document_chunks(id) ON DELETE SET NULL,
    mapping_rationale TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_paper_questions_workspace ON paper_questions(workspace_id);
CREATE INDEX idx_paper_questions_topic ON paper_questions(mapped_topic_id);

-- 3.8 quizzes (Diagnostic and drill assessment sessions)
CREATE TABLE quizzes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    quiz_mode TEXT NOT NULL DEFAULT 'diagnostic',
    target_topic_ids UUID[] NOT NULL DEFAULT '{}',
    is_completed BOOLEAN NOT NULL DEFAULT false,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    total_score NUMERIC(5,2),
    max_possible_score NUMERIC(5,2)
);
CREATE INDEX idx_quizzes_workspace ON quizzes(workspace_id);
CREATE INDEX idx_quizzes_user ON quizzes(user_id);

-- 3.9 quiz_questions (Grounded generated questions with pinned source citations)
CREATE TABLE quiz_questions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    question_type question_type NOT NULL,
    difficulty NUMERIC(3,2) NOT NULL DEFAULT 1.0,
    question_text TEXT NOT NULL,
    options JSONB,
    answer_key TEXT NOT NULL,
    explanation TEXT NOT NULL,
    rubric JSONB,
    source_chunk_id UUID NOT NULL REFERENCES document_chunks(id) ON DELETE CASCADE,
    citation_document_name TEXT NOT NULL,
    citation_page_start INTEGER NOT NULL,
    citation_page_end INTEGER NOT NULL,
    citation_section TEXT,
    citation_quote TEXT,
    is_quote_verified BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_quiz_questions_quiz ON quiz_questions(quiz_id);
CREATE INDEX idx_quiz_questions_topic ON quiz_questions(topic_id);

-- 3.10 answers (Student submissions, confidence, rubric evaluation, blind spot flag)
CREATE TABLE answers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    quiz_question_id UUID NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    student_response TEXT NOT NULL,
    confidence confidence_level NOT NULL,
    is_correct BOOLEAN,
    score NUMERIC(4,3) NOT NULL,
    rubric_evaluation JSONB,
    feedback TEXT NOT NULL,
    is_blind_spot BOOLEAN NOT NULL DEFAULT false,
    answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_quiz_question_answer UNIQUE (quiz_id, quiz_question_id)
);
CREATE INDEX idx_answers_quiz ON answers(quiz_id);
CREATE INDEX idx_answers_topic ON answers(topic_id);
CREATE INDEX idx_answers_user ON answers(user_id);

-- 3.11 mastery_snapshots (Immutable historical mastery logs)
CREATE TABLE mastery_snapshots (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    quiz_id UUID REFERENCES quizzes(id) ON DELETE SET NULL,
    mastery_score NUMERIC(5,2) NOT NULL,
    classification mastery_classification NOT NULL,
    evidence_level evidence_strength NOT NULL,
    effective_attempts INTEGER NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_snapshots_workspace_topic ON mastery_snapshots(workspace_id, topic_id);
CREATE INDEX idx_snapshots_recorded ON mastery_snapshots(recorded_at);

-- 3.12 revision_plans (Revision plan metadata and parameters)
CREATE TABLE revision_plans (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1,
    exam_date DATE,
    daily_minutes INTEGER NOT NULL,
    total_days INTEGER NOT NULL,
    total_allocated_minutes INTEGER NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_revision_plans_workspace ON revision_plans(workspace_id);

-- 3.13 revision_tasks (Discrete, time-budgeted study tasks)
CREATE TABLE revision_tasks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    plan_id UUID NOT NULL REFERENCES revision_plans(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    day_number INTEGER NOT NULL,
    task_order INTEGER NOT NULL,
    task_type task_type NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    allocated_minutes INTEGER NOT NULL,
    priority_score NUMERIC(5,2) NOT NULL,
    status task_status NOT NULL DEFAULT 'pending',
    source_chunk_id UUID REFERENCES document_chunks(id) ON DELETE SET NULL,
    citation_reference TEXT,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_revision_tasks_plan ON revision_tasks(plan_id);
CREATE INDEX idx_revision_tasks_topic ON revision_tasks(topic_id);
CREATE INDEX idx_revision_tasks_day ON revision_tasks(plan_id, day_number);
CREATE INDEX idx_revision_tasks_workspace ON revision_tasks(workspace_id);
-- <<<<<<<<<< 20261118000001_create_schema.sql

-- >>>>>>>>>> 20261118000002_hybrid_search_rpc.sql
-- ==============================================================================
-- GapLens AI Migration 2: Reciprocal Rank Fusion (RRF) Hybrid Search RPC
-- ==============================================================================

-- Stored procedure combining dense vector cosine similarity (pgvector)
-- and sparse keyword BM25/full-text ranking (tsvector) using Reciprocal Rank Fusion.
CREATE OR REPLACE FUNCTION match_documents_hybrid(
    p_workspace_id UUID,
    p_query_text TEXT,
    p_query_embedding VECTOR(768),
    p_match_count INT DEFAULT 10,
    p_allowed_doc_types document_type[] DEFAULT ARRAY['syllabus', 'material']::document_type[],
    p_rrf_k INT DEFAULT 60
)
RETURNS TABLE (
    id UUID,
    document_id UUID,
    chunk_index INT,
    page_start INT,
    page_end INT,
    section_heading TEXT,
    content TEXT,
    document_name TEXT,
    doc_type document_type,
    similarity FLOAT,
    rrf_score FLOAT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
BEGIN
    RETURN QUERY
    WITH vector_matches AS (
        SELECT 
            dc.id,
            (1.0 - (dc.embedding <=> p_query_embedding))::FLOAT AS sim,
            ROW_NUMBER() OVER (ORDER BY dc.embedding <=> p_query_embedding ASC) AS rank
        FROM document_chunks dc
        JOIN documents d ON dc.document_id = d.id
        WHERE dc.workspace_id = p_workspace_id
          AND d.doc_type = ANY(p_allowed_doc_types)
          AND d.status = 'indexed'
        LIMIT GREATEST(p_match_count * 2, 20)
    ),
    fts_matches AS (
        SELECT 
            dc.id,
            ts_rank_cd(dc.fts, websearch_to_tsquery('english', p_query_text))::FLOAT AS rank_score,
            ROW_NUMBER() OVER (ORDER BY ts_rank_cd(dc.fts, websearch_to_tsquery('english', p_query_text)) DESC) AS rank
        FROM document_chunks dc
        JOIN documents d ON dc.document_id = d.id
        WHERE dc.workspace_id = p_workspace_id
          AND d.doc_type = ANY(p_allowed_doc_types)
          AND d.status = 'indexed'
          AND dc.fts @@ websearch_to_tsquery('english', p_query_text)
        LIMIT GREATEST(p_match_count * 2, 20)
    ),
    combined AS (
        SELECT 
            COALESCE(v.id, f.id) AS chunk_id,
            COALESCE(v.sim, 0.0)::FLOAT AS sim,
            (COALESCE(1.0 / (p_rrf_k + v.rank), 0.0) + COALESCE(1.0 / (p_rrf_k + f.rank), 0.0))::FLOAT AS score
        FROM vector_matches v
        FULL OUTER JOIN fts_matches f ON v.id = f.id
    )
    SELECT 
        dc.id,
        dc.document_id,
        dc.chunk_index,
        dc.page_start,
        dc.page_end,
        dc.section_heading,
        dc.content,
        d.filename AS document_name,
        d.doc_type,
        c.sim::FLOAT AS similarity,
        c.score::FLOAT AS rrf_score
    FROM combined c
    JOIN document_chunks dc ON c.chunk_id = dc.id
    JOIN documents d ON dc.document_id = d.id
    ORDER BY c.score DESC
    LIMIT p_match_count;
END;
$$;

-- Wrapper alias providing identical signature under hybrid_search_chunks
CREATE OR REPLACE FUNCTION hybrid_search_chunks(
    p_workspace_id UUID,
    p_query_text TEXT,
    p_query_embedding VECTOR(768),
    p_match_count INT DEFAULT 10,
    p_allowed_doc_types document_type[] DEFAULT ARRAY['syllabus', 'material']::document_type[],
    p_rrf_k INT DEFAULT 60
)
RETURNS TABLE (
    id UUID,
    document_id UUID,
    chunk_index INT,
    page_start INT,
    page_end INT,
    section_heading TEXT,
    content TEXT,
    document_name TEXT,
    doc_type document_type,
    similarity FLOAT,
    rrf_score FLOAT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
BEGIN
    RETURN QUERY
    SELECT * FROM match_documents_hybrid(
        p_workspace_id,
        p_query_text,
        p_query_embedding,
        p_match_count,
        p_allowed_doc_types,
        p_rrf_k
    );
END;
$$;
-- <<<<<<<<<< 20261118000002_hybrid_search_rpc.sql

-- >>>>>>>>>> 20261118000003_rls_and_storage.sql
-- ==============================================================================
-- GapLens AI Migration 3: Row Level Security (RLS) and Storage Policies
-- ==============================================================================

-- 1. Enable Row Level Security on all 13 tables
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE topic_prerequisites ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE revision_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE revision_tasks ENABLE ROW LEVEL SECURITY;

-- 2. Table-Specific RLS Policies

-- 2.1 profiles: Users can manage their own profile record
CREATE POLICY "Users can view own profile" ON profiles
    FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON profiles
    FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can insert own profile" ON profiles
    FOR INSERT WITH CHECK (auth.uid() = id);

-- 2.2 workspaces: Strict student isolation
CREATE POLICY "Users can manage own workspaces" ON workspaces
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.3 documents: Strict user isolation
CREATE POLICY "Users can manage own documents" ON documents
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.4 document_chunks: Strict user isolation
CREATE POLICY "Users can access own document chunks" ON document_chunks
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.5 topics: Strict user isolation
CREATE POLICY "Users can manage own topics" ON topics
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.6 topic_prerequisites: Governed by workspace ownership
CREATE POLICY "Users can view and manage topic prerequisites" ON topic_prerequisites
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = topic_prerequisites.workspace_id AND w.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = topic_prerequisites.workspace_id AND w.user_id = auth.uid()
        )
    );

-- 2.7 paper_questions: Governed by workspace ownership
CREATE POLICY "Users can view and manage paper questions" ON paper_questions
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = paper_questions.workspace_id AND w.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = paper_questions.workspace_id AND w.user_id = auth.uid()
        )
    );

-- 2.8 quizzes: Strict user isolation
CREATE POLICY "Users can manage own quizzes" ON quizzes
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.9 quiz_questions: Governed by quiz creator ownership
CREATE POLICY "Users can view and manage quiz questions" ON quiz_questions
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM quizzes q
            WHERE q.id = quiz_questions.quiz_id AND q.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM quizzes q
            WHERE q.id = quiz_questions.quiz_id AND q.user_id = auth.uid()
        )
    );

-- 2.10 answers: Strict user isolation
CREATE POLICY "Users can manage own quiz answers" ON answers
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.11 mastery_snapshots: Strict user isolation (Read + Insert, immutable log)
CREATE POLICY "Users can view own mastery snapshots" ON mastery_snapshots
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can record own mastery snapshots" ON mastery_snapshots
    FOR INSERT WITH CHECK (auth.uid() = user_id);

-- 2.12 revision_plans: Strict user isolation
CREATE POLICY "Users can manage own revision plans" ON revision_plans
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 2.13 revision_tasks: Governed by workspace ownership
CREATE POLICY "Users can manage own revision tasks" ON revision_tasks
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = revision_tasks.workspace_id AND w.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM workspaces w
            WHERE w.id = revision_tasks.workspace_id AND w.user_id = auth.uid()
        )
    );

-- 3. Supabase Storage Configuration (Private 'documents' Bucket)
-- Setup the private documents bucket if storage schema exists
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES (
            'documents',
            'documents',
            false,
            52428800, -- 50 MB limit
            ARRAY['application/pdf', 'text/plain', 'text/markdown']
        )
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 52428800,
            allowed_mime_types = ARRAY['application/pdf', 'text/plain', 'text/markdown'];
    END IF;
END $$;

-- Storage object policies for user-isolated path prefix: `<user_id>/<workspace_id>/<file>`
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
        -- Allow users to upload files to their own prefix
        DROP POLICY IF EXISTS "Users can upload course documents" ON storage.objects;
        CREATE POLICY "Users can upload course documents" ON storage.objects
            FOR INSERT
            WITH CHECK (
                bucket_id = 'documents' 
                AND (storage.foldername(name))[1] = auth.uid()::text
            );

        -- Allow users to read their own files
        DROP POLICY IF EXISTS "Users can read own course documents" ON storage.objects;
        CREATE POLICY "Users can read own course documents" ON storage.objects
            FOR SELECT
            USING (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
            );

        -- Allow users to update their own files (for upsert support)
        DROP POLICY IF EXISTS "Users can update own course documents" ON storage.objects;
        CREATE POLICY "Users can update own course documents" ON storage.objects
            FOR UPDATE
            USING (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
            )
            WITH CHECK (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
            );

        -- Allow users to delete their own files
        DROP POLICY IF EXISTS "Users can delete own course documents" ON storage.objects;
        CREATE POLICY "Users can delete own course documents" ON storage.objects
            FOR DELETE
            USING (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
            );
    END IF;
END $$;
-- <<<<<<<<<< 20261118000003_rls_and_storage.sql

-- >>>>>>>>>> 20261221000001_tenant_integrity_hardening.sql
-- ==============================================================================
-- GapLens AI Migration 4: Tenant integrity hardening
--
-- Closes cross-tenant reference injection found in review: RLS in migration 3
-- checks only the row's own user_id / workspace_id, never the IDs a row points
-- at, and the server writes with the service role (which bypasses RLS). These
-- BEFORE INSERT/UPDATE triggers therefore enforce, for every writer:
--   * a child row's workspace belongs to the same user as the row, and
--   * every referenced document / topic / chunk / quiz / question / plan lives
--     in that same workspace (and user).
-- Also: documents.storage_path must stay inside `<user_id>/<workspace_id>/`,
-- students can no longer write grading tables or read answer keys directly,
-- and Storage uploads must target a workspace folder the uploader owns.
--
-- Safe to apply to a database with existing data: it deletes nothing, triggers
-- only check rows as they are written (UPDATEs only when a reference changes), and new CHECK constraints are NOT VALID
-- (enforced for new/updated rows without rescanning existing ones).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Shared assertion helper (internal; not callable by API roles)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gl_require(ok BOOLEAN, msg TEXT)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF ok IS NOT TRUE THEN
        RAISE EXCEPTION 'tenant integrity violation: %', msg USING ERRCODE = '23514';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.gl_require(BOOLEAN, TEXT) FROM PUBLIC;

-- ------------------------------------------------------------------------------
-- 2. Per-table reference checks (SECURITY DEFINER so results do not depend on
--    the caller's RLS visibility; they only read and raise, never write)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gl_check_documents()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) OR (NEW.storage_path IS DISTINCT FROM OLD.storage_path AND NEW.storage_path IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id
    ), 'documents.workspace_id must belong to documents.user_id');
    PERFORM public.gl_require(
        NEW.storage_path LIKE NEW.user_id::text || '/' || NEW.workspace_id::text || '/_%'
        AND position('..' IN NEW.storage_path) = 0
        AND position(E'\\' IN NEW.storage_path) = 0
        AND position('//' IN NEW.storage_path) = 0,
        'documents.storage_path must be inside <user_id>/<workspace_id>/');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_document_chunks()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.document_id IS DISTINCT FROM OLD.document_id AND NEW.document_id IS NOT NULL) OR (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM documents d
        WHERE d.id = NEW.document_id AND d.workspace_id = NEW.workspace_id AND d.user_id = NEW.user_id
    ), 'document_chunks.document_id must be in the same workspace and user');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_topics()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) OR (NEW.parent_id IS DISTINCT FROM OLD.parent_id AND NEW.parent_id IS NOT NULL) OR (NEW.source_chunk_id IS DISTINCT FROM OLD.source_chunk_id AND NEW.source_chunk_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id
    ), 'topics.workspace_id must belong to topics.user_id');
    PERFORM public.gl_require(NEW.parent_id IS NULL OR (NEW.parent_id <> NEW.id AND EXISTS (
        SELECT 1 FROM topics p WHERE p.id = NEW.parent_id AND p.workspace_id = NEW.workspace_id
    )), 'topics.parent_id must be another topic in the same workspace');
    PERFORM public.gl_require(NEW.source_chunk_id IS NULL OR EXISTS (
        SELECT 1 FROM document_chunks c WHERE c.id = NEW.source_chunk_id AND c.workspace_id = NEW.workspace_id
    ), 'topics.source_chunk_id must be in the same workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_topic_prerequisites()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.topic_id IS DISTINCT FROM OLD.topic_id AND NEW.topic_id IS NOT NULL) OR (NEW.prerequisite_topic_id IS DISTINCT FROM OLD.prerequisite_topic_id AND NEW.prerequisite_topic_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require((
        SELECT count(*) FROM topics t
        WHERE t.workspace_id = NEW.workspace_id AND t.id IN (NEW.topic_id, NEW.prerequisite_topic_id)
    ) = 2, 'topic_prerequisites topics must be two distinct topics in the same workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_paper_questions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.document_id IS DISTINCT FROM OLD.document_id AND NEW.document_id IS NOT NULL) OR (NEW.mapped_topic_id IS DISTINCT FROM OLD.mapped_topic_id AND NEW.mapped_topic_id IS NOT NULL) OR (NEW.supporting_chunk_id IS DISTINCT FROM OLD.supporting_chunk_id AND NEW.supporting_chunk_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM documents d WHERE d.id = NEW.document_id AND d.workspace_id = NEW.workspace_id
    ), 'paper_questions.document_id must be in the same workspace');
    PERFORM public.gl_require(NEW.mapped_topic_id IS NULL OR EXISTS (
        SELECT 1 FROM topics t WHERE t.id = NEW.mapped_topic_id AND t.workspace_id = NEW.workspace_id
    ), 'paper_questions.mapped_topic_id must be in the same workspace');
    PERFORM public.gl_require(NEW.supporting_chunk_id IS NULL OR EXISTS (
        SELECT 1 FROM document_chunks c WHERE c.id = NEW.supporting_chunk_id AND c.workspace_id = NEW.workspace_id
    ), 'paper_questions.supporting_chunk_id must be in the same workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_quizzes()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) OR (NEW.target_topic_ids IS DISTINCT FROM OLD.target_topic_ids AND NEW.target_topic_ids IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id
    ), 'quizzes.workspace_id must belong to quizzes.user_id');
    PERFORM public.gl_require(NOT EXISTS (
        SELECT 1 FROM unnest(COALESCE(NEW.target_topic_ids, '{}'::uuid[])) AS tt(id)
        WHERE NOT EXISTS (SELECT 1 FROM topics t WHERE t.id = tt.id AND t.workspace_id = NEW.workspace_id)
    ), 'quizzes.target_topic_ids must all be topics in the same workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_quiz_questions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    ws UUID;
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.quiz_id IS DISTINCT FROM OLD.quiz_id AND NEW.quiz_id IS NOT NULL) OR (NEW.topic_id IS DISTINCT FROM OLD.topic_id AND NEW.topic_id IS NOT NULL) OR (NEW.source_chunk_id IS DISTINCT FROM OLD.source_chunk_id AND NEW.source_chunk_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    SELECT q.workspace_id INTO ws FROM quizzes q WHERE q.id = NEW.quiz_id;
    PERFORM public.gl_require(ws IS NOT NULL, 'quiz_questions.quiz_id must exist');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM topics t WHERE t.id = NEW.topic_id AND t.workspace_id = ws
    ), 'quiz_questions.topic_id must be in the quiz workspace');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM document_chunks c WHERE c.id = NEW.source_chunk_id AND c.workspace_id = ws
    ), 'quiz_questions.source_chunk_id must be in the quiz workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_answers()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    ws UUID;
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.quiz_id IS DISTINCT FROM OLD.quiz_id AND NEW.quiz_id IS NOT NULL) OR (NEW.quiz_question_id IS DISTINCT FROM OLD.quiz_question_id AND NEW.quiz_question_id IS NOT NULL) OR (NEW.topic_id IS DISTINCT FROM OLD.topic_id AND NEW.topic_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    SELECT q.workspace_id INTO ws FROM quizzes q WHERE q.id = NEW.quiz_id AND q.user_id = NEW.user_id;
    PERFORM public.gl_require(ws IS NOT NULL, 'answers.quiz_id must be a quiz owned by answers.user_id');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM quiz_questions qq WHERE qq.id = NEW.quiz_question_id AND qq.quiz_id = NEW.quiz_id
    ), 'answers.quiz_question_id must belong to answers.quiz_id');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM topics t WHERE t.id = NEW.topic_id AND t.workspace_id = ws
    ), 'answers.topic_id must be in the quiz workspace');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_mastery_snapshots()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.topic_id IS DISTINCT FROM OLD.topic_id AND NEW.topic_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) OR (NEW.quiz_id IS DISTINCT FROM OLD.quiz_id AND NEW.quiz_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id
    ), 'mastery_snapshots.workspace_id must belong to mastery_snapshots.user_id');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM topics t WHERE t.id = NEW.topic_id AND t.workspace_id = NEW.workspace_id
    ), 'mastery_snapshots.topic_id must be in the same workspace');
    PERFORM public.gl_require(NEW.quiz_id IS NULL OR EXISTS (
        SELECT 1 FROM quizzes q WHERE q.id = NEW.quiz_id AND q.workspace_id = NEW.workspace_id AND q.user_id = NEW.user_id
    ), 'mastery_snapshots.quiz_id must be in the same workspace and user');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_revision_plans()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id
    ), 'revision_plans.workspace_id must belong to revision_plans.user_id');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.gl_check_revision_tasks()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    -- On UPDATE, only re-check when a reference changes to a new non-null value
    -- (ON DELETE SET NULL cascades and unrelated updates pass through).
    IF TG_OP = 'UPDATE' AND NOT ((NEW.plan_id IS DISTINCT FROM OLD.plan_id AND NEW.plan_id IS NOT NULL) OR (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL) OR (NEW.topic_id IS DISTINCT FROM OLD.topic_id AND NEW.topic_id IS NOT NULL) OR (NEW.source_chunk_id IS DISTINCT FROM OLD.source_chunk_id AND NEW.source_chunk_id IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM revision_plans p WHERE p.id = NEW.plan_id AND p.workspace_id = NEW.workspace_id
    ), 'revision_tasks.plan_id must be in the same workspace');
    PERFORM public.gl_require(EXISTS (
        SELECT 1 FROM topics t WHERE t.id = NEW.topic_id AND t.workspace_id = NEW.workspace_id
    ), 'revision_tasks.topic_id must be in the same workspace');
    PERFORM public.gl_require(NEW.source_chunk_id IS NULL OR EXISTS (
        SELECT 1 FROM document_chunks c WHERE c.id = NEW.source_chunk_id AND c.workspace_id = NEW.workspace_id
    ), 'revision_tasks.source_chunk_id must be in the same workspace');
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'documents', 'document_chunks', 'topics', 'topic_prerequisites', 'paper_questions',
        'quizzes', 'quiz_questions', 'answers', 'mastery_snapshots', 'revision_plans', 'revision_tasks'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.gl_check_%s() FROM PUBLIC', t);
        EXECUTE format('DROP TRIGGER IF EXISTS gl_tenant_integrity ON public.%I', t);
        EXECUTE format(
            'CREATE TRIGGER gl_tenant_integrity BEFORE INSERT OR UPDATE ON public.%I '
            'FOR EACH ROW EXECUTE FUNCTION public.gl_check_%s()', t, t);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Cheap structural constraints (NOT VALID: new/updated rows only)
-- ------------------------------------------------------------------------------
ALTER TABLE public.topic_prerequisites DROP CONSTRAINT IF EXISTS chk_prerequisite_not_self;
ALTER TABLE public.topic_prerequisites
    ADD CONSTRAINT chk_prerequisite_not_self CHECK (topic_id <> prerequisite_topic_id) NOT VALID;
ALTER TABLE public.topics DROP CONSTRAINT IF EXISTS chk_topic_parent_not_self;
ALTER TABLE public.topics
    ADD CONSTRAINT chk_topic_parent_not_self CHECK (parent_id IS NULL OR parent_id <> id) NOT VALID;

-- ------------------------------------------------------------------------------
-- 4. Assessment integrity: grading tables are written by the server only, and
--    answer keys are never readable through the student-facing API.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view and manage quiz questions" ON public.quiz_questions;
DROP POLICY IF EXISTS "Users can view own quiz questions" ON public.quiz_questions;
CREATE POLICY "Users can view own quiz questions" ON public.quiz_questions
    FOR SELECT TO authenticated USING (
        EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = quiz_questions.quiz_id AND q.user_id = auth.uid())
    );
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.quiz_questions FROM anon, authenticated;
GRANT SELECT (
    id, quiz_id, topic_id, question_type, difficulty, question_text, options, source_chunk_id,
    citation_document_name, citation_page_start, citation_page_end, citation_section,
    citation_quote, is_quote_verified, created_at
) ON public.quiz_questions TO authenticated;

DROP POLICY IF EXISTS "Users can manage own quiz answers" ON public.answers;
DROP POLICY IF EXISTS "Users can view own quiz answers" ON public.answers;
CREATE POLICY "Users can view own quiz answers" ON public.answers
    FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can record own mastery snapshots" ON public.mastery_snapshots;

DROP POLICY IF EXISTS "Users can manage own quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Users can view own quizzes" ON public.quizzes;
CREATE POLICY "Users can view own quizzes" ON public.quizzes
    FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 5. Storage: uploads/updates must target `<own user_id>/<own workspace_id>/...`
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
        DROP POLICY IF EXISTS "Users can upload course documents" ON storage.objects;
        CREATE POLICY "Users can upload course documents" ON storage.objects
            FOR INSERT TO authenticated
            WITH CHECK (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
                AND EXISTS (
                    SELECT 1 FROM public.workspaces w
                    WHERE w.id::text = (storage.foldername(name))[2] AND w.user_id = auth.uid()
                )
            );

        DROP POLICY IF EXISTS "Users can update own course documents" ON storage.objects;
        CREATE POLICY "Users can update own course documents" ON storage.objects
            FOR UPDATE TO authenticated
            USING (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
            )
            WITH CHECK (
                bucket_id = 'documents'
                AND (storage.foldername(name))[1] = auth.uid()::text
                AND EXISTS (
                    SELECT 1 FROM public.workspaces w
                    WHERE w.id::text = (storage.foldername(name))[2] AND w.user_id = auth.uid()
                )
            );

        DROP POLICY IF EXISTS "Users can read own course documents" ON storage.objects;
        CREATE POLICY "Users can read own course documents" ON storage.objects
            FOR SELECT TO authenticated
            USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text);

        DROP POLICY IF EXISTS "Users can delete own course documents" ON storage.objects;
        CREATE POLICY "Users can delete own course documents" ON storage.objects
            FOR DELETE TO authenticated
            USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text);
    END IF;
END $$;

-- Ask PostgREST to pick up the new schema immediately.
NOTIFY pgrst, 'reload schema';
-- <<<<<<<<<< 20261221000001_tenant_integrity_hardening.sql

-- >>>>>>>>>> 20261221000002_study_hub_sync.sql
-- ==============================================================================
-- GapLens AI — Study Hub cross-device sync (additive)
-- One row per (user, course workspace) holding a merge-friendly JSON document:
--   focus   : { <deviceId>: { <YYYY-MM-DD>: seconds } }   (grow-only per device)
--   cards   : { <cardId>: CardReviewState }                (most-reviewed wins)
--   settings: presets, goals, saved/dismissed thoughts     (last writer wins)
-- Writes go through /api/study-hub/sync (server merges, then compare-and-swap on
-- `revision`). Students can read their own row; they cannot write it directly.
-- Requires 20261221000001_tenant_integrity_hardening.sql (public.gl_require).
-- Creates one table, one function, two triggers, one policy. Touches no
-- existing row.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.study_hub_states (
    id UUID PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
    state JSONB NOT NULL DEFAULT '{}'::jsonb,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_study_hub_state_user_workspace UNIQUE (user_id, workspace_id),
    CONSTRAINT chk_study_hub_state_object CHECK (jsonb_typeof(state) = 'object'),
    CONSTRAINT chk_study_hub_state_size CHECK (pg_column_size(state) <= 1048576),
    CONSTRAINT chk_study_hub_revision_positive CHECK (revision >= 1)
);

CREATE INDEX IF NOT EXISTS idx_study_hub_states_workspace ON public.study_hub_states(workspace_id);

-- Tenant integrity: the workspace must belong to the row's user, identity
-- columns never move, and the revision only ever advances by one.
CREATE OR REPLACE FUNCTION public.gl_check_study_hub_states()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        PERFORM public.gl_require(NEW.user_id = OLD.user_id AND NEW.workspace_id = OLD.workspace_id,
            'study_hub_states.user_id and workspace_id cannot change');
        PERFORM public.gl_require(NEW.revision = OLD.revision + 1,
            'study_hub_states.revision must advance by exactly one');
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;
    PERFORM public.gl_require(
        EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id),
        'study_hub_states.workspace_id must belong to study_hub_states.user_id');
    NEW.revision := 1;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gl_check_study_hub_states() FROM PUBLIC;

DROP TRIGGER IF EXISTS gl_tenant_integrity ON public.study_hub_states;
CREATE TRIGGER gl_tenant_integrity
    BEFORE INSERT OR UPDATE ON public.study_hub_states
    FOR EACH ROW EXECUTE FUNCTION public.gl_check_study_hub_states();

ALTER TABLE public.study_hub_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own study hub state" ON public.study_hub_states;
CREATE POLICY "Users can view own study hub state"
    ON public.study_hub_states FOR SELECT TO authenticated
    USING (
        user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = workspace_id AND w.user_id = auth.uid())
    );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.study_hub_states FROM anon, authenticated;
REVOKE ALL ON public.study_hub_states FROM anon;
GRANT SELECT ON public.study_hub_states TO authenticated;

NOTIFY pgrst, 'reload schema';
-- <<<<<<<<<< 20261221000002_study_hub_sync.sql

COMMIT;
