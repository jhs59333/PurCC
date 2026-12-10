-- Composite indexes to accelerate 14-day message turn-latency scans
CREATE INDEX IF NOT EXISTS idx_messages_match_created_at
  ON public.messages (match_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_created_at_sender
  ON public.messages (created_at DESC, sender_id);

-- Privacy-preserving RPC returning only discrete 14-day reply-pace quantiles (never message content or raw counts)
CREATE OR REPLACE FUNCTION public.get_reply_pace_percentiles(
  target_user_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  user_id uuid,
  pace_tier text,
  pace_quantile smallint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ordered_msgs AS (
    SELECT
      m.match_id,
      m.sender_id,
      m.created_at,
      CASE
        WHEN m.sender_id = mt.user_a THEN mt.user_b
        ELSE mt.user_a
      END AS recipient_id,
      LAG(m.sender_id) OVER (
        PARTITION BY m.match_id
        ORDER BY m.created_at ASC, m.id ASC
      ) AS prev_sender_id
    FROM public.messages m
    INNER JOIN public.matches mt ON mt.id = m.match_id
    WHERE m.created_at >= (now() - interval '14 days')
      AND (m.sender_id = mt.user_a OR m.sender_id = mt.user_b)
  ),
  turn_starts AS (
    SELECT
      match_id,
      sender_id,
      recipient_id,
      created_at
    FROM ordered_msgs
    WHERE prev_sender_id IS DISTINCT FROM sender_id
  ),
  turn_outcomes AS (
    SELECT
      recipient_id,
      created_at,
      LEAD(sender_id) OVER (
        PARTITION BY match_id
        ORDER BY created_at ASC
      ) AS next_sender_id,
      LEAD(created_at) OVER (
        PARTITION BY match_id
        ORDER BY created_at ASC
      ) AS next_created_at
    FROM turn_starts
  ),
  recipient_stats AS (
    SELECT
      recipient_id AS user_id,
      COUNT(*)::integer AS prompts_received,
      COUNT(*) FILTER (
        WHERE next_sender_id = recipient_id
          AND next_created_at <= (created_at + interval '24 hours')
      )::integer AS replied_24h,
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY EXTRACT(EPOCH FROM (next_created_at - created_at))
      ) FILTER (
        WHERE next_sender_id = recipient_id
          AND next_created_at <= (created_at + interval '24 hours')
      ) AS median_reply_sec
    FROM turn_outcomes
    GROUP BY recipient_id
  ),
  active_cohort AS (
    SELECT
      user_id,
      NTILE(4) OVER (
        ORDER BY (
          (replied_24h::double precision / prompts_received::double precision) * 0.7
          + (1.0 / (1.0 + COALESCE(median_reply_sec, 86400.0) / 3600.0)) * 0.3
        ) ASC
      )::smallint AS pace_quantile
    FROM recipient_stats
    WHERE prompts_received >= 3
  ),
  requested_ids AS (
    SELECT DISTINCT u.user_id
    FROM unnest(target_user_ids) AS u(user_id)
    WHERE target_user_ids IS NOT NULL
      AND u.user_id IS NOT NULL
    LIMIT 100
  ),
  fallback_ids AS (
    SELECT p.id AS user_id
    FROM public.profiles p
    WHERE target_user_ids IS NULL
    ORDER BY p.updated_at DESC
    LIMIT 100
  ),
  target_pool AS (
    SELECT user_id FROM requested_ids
    UNION ALL
    SELECT user_id FROM fallback_ids
  )
  SELECT
    tp.user_id,
    CASE ac.pace_quantile
      WHEN 1 THEN 'steady'
      WHEN 2 THEN 'warm'
      WHEN 3 THEN 'active'
      WHEN 4 THEN 'fast'
      ELSE 'new'
    END AS pace_tier,
    COALESCE(ac.pace_quantile, 0)::smallint AS pace_quantile
  FROM target_pool tp
  LEFT JOIN active_cohort ac ON ac.user_id = tp.user_id
  WHERE auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_reply_pace_percentiles(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_reply_pace_percentiles(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_reply_pace_percentiles(uuid[]) TO authenticated;
