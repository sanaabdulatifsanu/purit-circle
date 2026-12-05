-- Migration: Global Multi-Level Referral Chain & RLS Recursion Fix
-- Safe to re-run (idempotent)

-- 1. Add referred_by_id column to public.circle_managers and backfill from existing referral_code links
ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS referred_by_id uuid;

CREATE INDEX IF NOT EXISTS idx_circle_managers_referred_by_upper
  ON public.circle_managers ((upper(trim(COALESCE(referred_by, '')))));

CREATE INDEX IF NOT EXISTS idx_circle_managers_referred_by_id
  ON public.circle_managers (referred_by_id);

UPDATE public.circle_managers down
SET referred_by_id = up.id
FROM public.circle_managers up
WHERE down.referred_by_id IS NULL
  AND COALESCE(trim(down.referred_by), '') <> ''
  AND upper(trim(down.referred_by)) NOT IN ('1001', 'ROOT', 'ADMIN')
  AND up.id <> down.id
  AND upper(trim(up.referral_code)) = upper(trim(down.referred_by));

-- Auto-populate referred_by_id on insert/update when referred_by matches an existing manager
CREATE OR REPLACE FUNCTION public.trg_fn_sync_circle_manager_referrer_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref_code text := upper(trim(COALESCE(NEW.referred_by, '')));
  v_ref_id uuid;
BEGIN
  IF v_ref_code = '' OR v_ref_code IN ('1001', 'ROOT', 'ADMIN') THEN
    NEW.referred_by_id := NULL;
    RETURN NEW;
  END IF;

  IF NEW.referred_by_id IS NULL THEN
    SELECT cm.id
    INTO v_ref_id
    FROM public.circle_managers cm
    WHERE cm.id <> NEW.id
      AND upper(trim(cm.referral_code)) = v_ref_code
    LIMIT 1;
    NEW.referred_by_id := v_ref_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_circle_manager_referrer_id ON public.circle_managers;
CREATE TRIGGER trg_sync_circle_manager_referrer_id
  BEFORE INSERT OR UPDATE ON public.circle_managers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_sync_circle_manager_referrer_id();

-- 2. SECURITY DEFINER helpers (prevent Postgres 42P17 RLS recursion on circle_managers)
CREATE OR REPLACE FUNCTION public.get_circle_manager_referral_code(uid uuid DEFAULT auth.uid())
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT upper(trim(cm.referral_code))
  FROM public.circle_managers cm
  WHERE cm.id = uid
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_circle_manager_referral_code(uuid) TO authenticated;

-- Rebuild circle_managers SELECT policy without self-referential query recursion
DROP POLICY IF EXISTS "circle_managers_select_policy" ON public.circle_managers;
CREATE POLICY "circle_managers_select_policy"
  ON public.circle_managers
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = id
    OR (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      public.is_active_circle_manager(auth.uid())
      AND id <> auth.uid()
      AND (
        referred_by_id = auth.uid()
        OR (
          COALESCE(trim(referred_by), '') <> ''
          AND COALESCE(public.get_circle_manager_referral_code(auth.uid()), '') <> ''
          AND upper(trim(referred_by)) = public.get_circle_manager_referral_code(auth.uid())
        )
      )
    )
  );

-- 3. Unique referral code generator RPC (accessible during anon Sign Up)
CREATE OR REPLACE FUNCTION public.generate_unique_circle_referral_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_num integer := 1001;
  v_num integer;
  v_candidate text;
  r record;
BEGIN
  FOR r IN
    SELECT upper(trim(referral_code)) AS code
    FROM public.circle_managers
    WHERE referral_code ~* '^A[0-9]+$'
  LOOP
    v_num := substring(r.code FROM '^A([0-9]+)$')::integer;
    IF v_num > v_max_num THEN
      v_max_num := v_num;
    END IF;
  END LOOP;

  v_num := GREATEST(v_max_num + 1, 1002);
  LOOP
    v_candidate := 'A' || v_num::text;
    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.circle_managers cm
      WHERE upper(trim(cm.referral_code)) = v_candidate
    );
    v_num := v_num + 1;
  END LOOP;

  RETURN v_candidate;
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_unique_circle_referral_code() TO anon, authenticated;

-- 4. Resolve full referrer identity (id, name, referral_code) during Sign Up
CREATE OR REPLACE FUNCTION public.resolve_circle_referrer(code_input text)
RETURNS TABLE (id uuid, name text, referral_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  clean_code text := lower(trim(COALESCE(code_input, '')));
BEGIN
  IF clean_code = '' THEN
    RETURN;
  END IF;

  IF clean_code IN ('1001', 'root', 'admin') THEN
    RETURN QUERY SELECT NULL::uuid, 'Initial System Manager'::text, '1001'::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT cm.id, cm.name, cm.referral_code
  FROM public.circle_managers cm
  WHERE lower(trim(cm.referral_code)) = clean_code
    AND COALESCE(cm.is_active, true) = true
    AND COALESCE(cm.status, 'active') = 'active'
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_circle_referrer(text) TO anon, authenticated;

-- 5. Global downline query RPC for the authenticated manager (never returns self or peers)
CREATE OR REPLACE FUNCTION public.get_my_referred_managers()
RETURNS SETOF public.circle_managers
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT cm.*
  FROM public.circle_managers cm
  WHERE auth.uid() IS NOT NULL
    AND public.is_active_circle_manager(auth.uid())
    AND cm.id <> auth.uid()
    AND (
      cm.referred_by_id = auth.uid()
      OR (
        COALESCE(trim(cm.referred_by), '') <> ''
        AND COALESCE(public.get_circle_manager_referral_code(auth.uid()), '') <> ''
        AND upper(trim(cm.referred_by)) = public.get_circle_manager_referral_code(auth.uid())
      )
    )
  ORDER BY cm.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_referred_managers() TO authenticated;
