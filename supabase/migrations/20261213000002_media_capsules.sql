-- Bidirectional-turn unlocked private media capsules: private storage bucket, table, RLS, and Realtime

-- 1. Private storage bucket for private photo & voice capsules (never public)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'private-capsules',
  'private-capsules',
  false,
  8388608,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'audio/webm',
    'audio/mp4',
    'audio/ogg',
    'audio/mpeg',
    'audio/wav'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 8388608,
      allowed_mime_types = ARRAY[
        'image/jpeg',
        'image/png',
        'image/webp',
        'audio/webm',
        'audio/mp4',
        'audio/ogg',
        'audio/mpeg',
        'audio/wav'
      ];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_capsules_insert_own'
  ) THEN
    CREATE POLICY "private_capsules_insert_own"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'private-capsules'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_capsules_select_own'
  ) THEN
    CREATE POLICY "private_capsules_select_own"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'private-capsules'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_capsules_update_own'
  ) THEN
    CREATE POLICY "private_capsules_update_own"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'private-capsules'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      )
      WITH CHECK (
        bucket_id = 'private-capsules'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_capsules_delete_own'
  ) THEN
    CREATE POLICY "private_capsules_delete_own"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'private-capsules'
        AND (storage.foldername(name))[1] = ((SELECT auth.uid())::text)
      );
  END IF;
END
$$;

-- 2. Private media capsules metadata table
CREATE TABLE IF NOT EXISTS public.media_capsules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('photo', 'voice')),
  storage_path text NOT NULL,
  caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 120),
  duration_sec integer CHECK (duration_sec IS NULL OR (duration_sec >= 1 AND duration_sec <= 15)),
  required_turns integer NOT NULL DEFAULT 3 CHECK (required_turns >= 1 AND required_turns <= 10),
  unlocked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_capsules_match_created
  ON public.media_capsules (match_id, created_at DESC);

ALTER TABLE public.media_capsules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.media_capsules FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON TABLE public.media_capsules TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'media_capsules' AND policyname = 'media_capsules_select_participant'
  ) THEN
    CREATE POLICY "media_capsules_select_participant"
      ON public.media_capsules
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.matches m
          WHERE m.id = match_id
            AND ((SELECT auth.uid()) = m.user_a OR (SELECT auth.uid()) = m.user_b)
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'media_capsules' AND policyname = 'media_capsules_insert_owner'
  ) THEN
    CREATE POLICY "media_capsules_insert_owner"
      ON public.media_capsules
      FOR INSERT
      TO authenticated
      WITH CHECK (
        (SELECT auth.uid()) = owner_id
        AND unlocked_at IS NULL
        AND storage_path LIKE (((SELECT auth.uid())::text) || '/%')
        AND EXISTS (
          SELECT 1
          FROM public.matches m
          WHERE m.id = match_id
            AND ((SELECT auth.uid()) = m.user_a OR (SELECT auth.uid()) = m.user_b)
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'media_capsules' AND policyname = 'media_capsules_delete_owner'
  ) THEN
    CREATE POLICY "media_capsules_delete_owner"
      ON public.media_capsules
      FOR DELETE
      TO authenticated
      USING ((SELECT auth.uid()) = owner_id);
  END IF;
END
$$;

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
      AND tablename = 'media_capsules'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.media_capsules;
  END IF;

  ALTER TABLE public.media_capsules REPLICA IDENTITY FULL;
END
$$;
