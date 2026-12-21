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
