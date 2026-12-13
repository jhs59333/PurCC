-- Server-side liveness gesture verification: private selfie bucket, ephemeral challenge ledger, and strict RLS

-- 1. Private storage bucket for short-lived liveness selfies (never public)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'liveness-selfies',
  'liveness-selfies',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'liveness_selfies_insert_own'
  ) THEN
    CREATE POLICY "liveness_selfies_insert_own"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'liveness-selfies'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'liveness_selfies_select_own'
  ) THEN
    CREATE POLICY "liveness_selfies_select_own"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'liveness-selfies'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'liveness_selfies_update_own'
  ) THEN
    CREATE POLICY "liveness_selfies_update_own"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'liveness-selfies'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      )
      WITH CHECK (
        bucket_id = 'liveness-selfies'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'liveness_selfies_delete_own'
  ) THEN
    CREATE POLICY "liveness_selfies_delete_own"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'liveness-selfies'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;
END
$$;

-- 2. Ephemeral server-issued liveness challenges ledger (written by verify-liveness Edge Function via service_role)
CREATE TABLE IF NOT EXISTS public.liveness_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  gesture text NOT NULL CHECK (gesture IN ('peace', 'heart', 'thumbs_up')),
  challenge_code text NOT NULL,
  storage_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'passed', 'failed', 'expired')),
  confidence numeric(4,3),
  provider text,
  failure_reason text,
  selfie_deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  verified_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_liveness_challenges_user_created
  ON public.liveness_challenges (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_liveness_challenges_cleanup
  ON public.liveness_challenges (expires_at)
  WHERE storage_path IS NOT NULL;

ALTER TABLE public.liveness_challenges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.liveness_challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.liveness_challenges TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'liveness_challenges' AND policyname = 'liveness_challenges_select_own'
  ) THEN
    CREATE POLICY "liveness_challenges_select_own"
      ON public.liveness_challenges
      FOR SELECT
      TO authenticated
      USING ((SELECT auth.uid()) = user_id);
  END IF;
END
$$;
