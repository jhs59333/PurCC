-- Lightweight mutual-consent "+1" post invite flow ("想同頻 +1")

CREATE TABLE IF NOT EXISTS public.post_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  post_author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 140),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  match_id uuid REFERENCES public.matches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  UNIQUE (post_id, requester_id),
  CHECK (post_author_id <> requester_id)
);

CREATE INDEX IF NOT EXISTS idx_post_invites_author_status
  ON public.post_invites (post_author_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_post_invites_requester
  ON public.post_invites (requester_id, created_at DESC);

ALTER TABLE public.post_invites ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.post_invites FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.post_invites TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'post_invites' AND policyname = 'post_invites_select_participant'
  ) THEN
    CREATE POLICY "post_invites_select_participant"
      ON public.post_invites
      FOR SELECT
      TO authenticated
      USING ((SELECT auth.uid()) = requester_id OR (SELECT auth.uid()) = post_author_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'post_invites' AND policyname = 'post_invites_insert_requester'
  ) THEN
    CREATE POLICY "post_invites_insert_requester"
      ON public.post_invites
      FOR INSERT
      TO authenticated
      WITH CHECK (
        (SELECT auth.uid()) = requester_id
        AND status = 'pending'
        AND match_id IS NULL
        AND responded_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.posts p
          WHERE p.id = post_id
            AND p.author_id = post_author_id
            AND p.author_id <> (SELECT auth.uid())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'post_invites' AND policyname = 'post_invites_update_author'
  ) THEN
    CREATE POLICY "post_invites_update_author"
      ON public.post_invites
      FOR UPDATE
      TO authenticated
      USING ((SELECT auth.uid()) = post_author_id AND status = 'pending')
      WITH CHECK ((SELECT auth.uid()) = post_author_id AND status IN ('accepted', 'declined'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'post_invites' AND policyname = 'post_invites_delete_requester'
  ) THEN
    CREATE POLICY "post_invites_delete_requester"
      ON public.post_invites
      FOR DELETE
      TO authenticated
      USING ((SELECT auth.uid()) = requester_id AND status = 'pending');
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.respond_to_post_invite(
  p_invite_id uuid,
  p_decision text
)
RETURNS TABLE (
  invite_id uuid,
  status text,
  match_id uuid,
  post_id uuid,
  requester_id uuid
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_inv public.post_invites%ROWTYPE;
  v_user_a uuid;
  v_user_b uuid;
  v_match_id uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Invalid decision: %', p_decision USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_inv
  FROM public.post_invites
  WHERE id = p_invite_id
    AND post_author_id = v_caller
    AND public.post_invites.status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending post invite not found or unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_decision = 'accepted' THEN
    v_user_a := LEAST(v_inv.post_author_id, v_inv.requester_id);
    v_user_b := GREATEST(v_inv.post_author_id, v_inv.requester_id);

    SELECT m.id
    INTO v_match_id
    FROM public.matches m
    WHERE m.user_a = v_user_a
      AND m.user_b = v_user_b
    LIMIT 1;

    IF v_match_id IS NULL THEN
      BEGIN
        INSERT INTO public.matches (user_a, user_b, mode, is_blind)
        VALUES (v_user_a, v_user_b, 'normal', false)
        RETURNING id INTO v_match_id;
      EXCEPTION WHEN unique_violation THEN
        SELECT m.id
        INTO v_match_id
        FROM public.matches m
        WHERE m.user_a = v_user_a
          AND m.user_b = v_user_b
        LIMIT 1;
      END;
    END IF;

    UPDATE public.post_invites
    SET status = 'accepted',
        match_id = v_match_id,
        responded_at = now()
    WHERE id = v_inv.id;
  ELSE
    v_match_id := NULL;
    UPDATE public.post_invites
    SET status = 'declined',
        responded_at = now()
    WHERE id = v_inv.id;
  END IF;

  RETURN QUERY
  SELECT v_inv.id, p_decision, v_match_id, v_inv.post_id, v_inv.requester_id;
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_post_invite(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_post_invite(uuid, text) TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'post_invites'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.post_invites;
  END IF;

  ALTER TABLE public.post_invites REPLICA IDENTITY FULL;
END
$$;
