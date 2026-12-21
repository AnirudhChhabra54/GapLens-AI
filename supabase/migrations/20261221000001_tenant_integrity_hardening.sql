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
