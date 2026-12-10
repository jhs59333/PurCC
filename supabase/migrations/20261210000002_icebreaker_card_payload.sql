-- Persist revealed Sync Icebreaker Cards on messages
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS card_payload jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'messages_card_payload_is_object'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_card_payload_is_object
      CHECK (card_payload IS NULL OR jsonb_typeof(card_payload) = 'object');
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_messages_match_card_payload
  ON public.messages (match_id, created_at DESC)
  WHERE card_payload IS NOT NULL;

-- Authorize Private Channel Broadcast for unrevealed icebreaker choices among match participants only
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'realtime'
      AND table_name = 'messages'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'realtime'
        AND tablename = 'messages'
        AND policyname = 'match_participants_icebreaker_broadcast'
    ) THEN
      CREATE POLICY "match_participants_icebreaker_broadcast"
        ON realtime.messages
        FOR ALL
        TO authenticated
        USING (
          realtime.messages.extension = 'broadcast'
          AND EXISTS (
            SELECT 1
            FROM public.matches m
            WHERE realtime.topic() = ('match:' || m.id::text || ':icebreaker')
              AND ((SELECT auth.uid()) = m.user_a OR (SELECT auth.uid()) = m.user_b)
          )
        )
        WITH CHECK (
          realtime.messages.extension = 'broadcast'
          AND EXISTS (
            SELECT 1
            FROM public.matches m
            WHERE realtime.topic() = ('match:' || m.id::text || ':icebreaker')
              AND ((SELECT auth.uid()) = m.user_a OR (SELECT auth.uid()) = m.user_b)
          )
        );
    END IF;
  END IF;
END
$$;
