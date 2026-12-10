-- SIWE nonce storage, verified on-chain membership audit log, and privileged profile column protection

-- 1. Ensure each bound wallet address uniquely maps to at most one PurCC profile (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_wallet_address_lower
  ON public.profiles (lower(wallet_address))
  WHERE wallet_address IS NOT NULL;

-- 2. Single-use SIWE nonces (accessed strictly via service_role in siwe-auth Edge Function)
CREATE TABLE IF NOT EXISTS public.siwe_nonces (
  nonce text PRIMARY KEY,
  address text,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL DEFAULT 'login' CHECK (purpose IN ('login', 'bind')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_siwe_nonces_expires_at
  ON public.siwe_nonces (expires_at);

ALTER TABLE public.siwe_nonces ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.siwe_nonces FROM PUBLIC, anon, authenticated;

-- 3. Auditable on-chain PurCCMembership verification ledger (written by verify-membership Edge Function)
CREATE TABLE IF NOT EXISTS public.membership_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  wallet_address text NOT NULL,
  chain_id integer NOT NULL,
  contract_address text NOT NULL,
  tx_hash text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('Free', 'Basic', 'Premium')),
  expires_at timestamptz NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain_id, tx_hash)
);

CREATE INDEX IF NOT EXISTS idx_membership_verifications_user_verified
  ON public.membership_verifications (user_id, verified_at DESC);

ALTER TABLE public.membership_verifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.membership_verifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.membership_verifications TO authenticated;

DROP POLICY IF EXISTS "Users read own membership verifications" ON public.membership_verifications;
CREATE POLICY "Users read own membership verifications"
  ON public.membership_verifications
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- 4. Guard privileged columns on public.profiles against client-side tampering
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin')
     OR session_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.plan IS DISTINCT FROM 'Free'
       OR NEW.plan_expires_at IS NOT NULL
       OR NEW.verified IS TRUE
       OR NEW.verified_at IS NOT NULL
       OR NEW.wallet_address IS NOT NULL
       OR (NEW.trust IS NOT NULL AND NEW.trust > 90) THEN
      RAISE EXCEPTION 'Privileged profile columns cannot be set directly by client'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.plan IS DISTINCT FROM OLD.plan
       OR NEW.plan_expires_at IS DISTINCT FROM OLD.plan_expires_at
       OR NEW.verified IS DISTINCT FROM OLD.verified
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.trust IS DISTINCT FROM OLD.trust
       OR NEW.wallet_address IS DISTINCT FROM OLD.wallet_address THEN
      RAISE EXCEPTION 'Privileged profile columns cannot be modified by client'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_profile_privileged_columns() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_restrict_owner_insert" ON public.profiles;
CREATE POLICY "profiles_restrict_owner_insert"
  ON public.profiles
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "profiles_restrict_owner_update" ON public.profiles;
CREATE POLICY "profiles_restrict_owner_update"
  ON public.profiles
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);
