-- Migration: Allow Managers to View Their Referred Managers via Non-Recursive RLS & Normalize Codes
-- Safe to re-run (idempotent)

-- 1. Ensure referred_by_id and referred_by_code exist alongside referred_by on public.circle_managers
ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS referred_by_id uuid,
  ADD COLUMN IF NOT EXISTS referred_by_code text;

-- Normalize existing referral_code, referred_by, and referred_by_code values to UPPER(TRIM(...))
UPDATE public.circle_managers
SET
  referral_code = upper(trim(referral_code)),
  referred_by = CASE
    WHEN COALESCE(trim(referred_by), trim(referred_by_code), '') = '' THEN NULL
    ELSE upper(trim(COALESCE(NULLIF(trim(referred_by), ''), trim(referred_by_code))))
  END,
  referred_by_code = CASE
    WHEN COALESCE(trim(referred_by), trim(referred_by_code), '') = '' THEN NULL
    ELSE upper(trim(COALESCE(NULLIF(trim(referred_by), ''), trim(referred_by_code))))
  END;

-- Backfill referred_by_id from matching sponsor referral_code (excluding root 1001 & self)
UPDATE public.circle_managers down
SET referred_by_id = up.id
FROM public.circle_managers up
WHERE down.referred_by_id IS NULL
  AND COALESCE(trim(down.referred_by), '') <> ''
  AND upper(trim(down.referred_by)) NOT IN ('1001', 'ROOT', 'ADMIN')
  AND up.id <> down.id
  AND upper(trim(up.referral_code)) = upper(trim(down.referred_by));

-- Normalize referred_by & referral_code on every insert/update and link referred_by_id automatically
CREATE OR REPLACE FUNCTION public.trg_fn_normalize_and_link_manager_referral()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref_code text := upper(trim(COALESCE(NULLIF(trim(NEW.referred_by), ''), NULLIF(trim(NEW.referred_by_code), ''), '')));
  v_ref_id uuid;
BEGIN
  IF NEW.referral_code IS NOT NULL AND trim(NEW.referral_code) <> '' THEN
    NEW.referral_code := upper(trim(NEW.referral_code));
  END IF;

  IF v_ref_code = '' THEN
    NEW.referred_by := NULL;
    NEW.referred_by_code := NULL;
    NEW.referred_by_id := NULL;
    RETURN NEW;
  END IF;

  NEW.referred_by := v_ref_code;
  NEW.referred_by_code := v_ref_code;

  IF v_ref_code IN ('1001', 'ROOT', 'ADMIN') THEN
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

DROP TRIGGER IF EXISTS trg_normalize_and_link_manager_referral ON public.circle_managers;
CREATE TRIGGER trg_normalize_and_link_manager_referral
  BEFORE INSERT OR UPDATE ON public.circle_managers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_normalize_and_link_manager_referral();

-- 2. Non-recursive SECURITY DEFINER helper returning the logged-in manager's normalized referral_code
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

-- 3. Update SELECT RLS policy on public.circle_managers:
--    Managers can read:
--      (a) their own row (id = auth.uid()), AND
--      (b) any manager row they directly referred (UPPER(TRIM(referred_by)) = my referral_code OR referred_by_id = auth.uid())
--    Admin System reads all rows.
ALTER TABLE IF EXISTS public.circle_managers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_managers_select_policy" ON public.circle_managers;
DROP POLICY IF EXISTS "Allow authenticated read circle_managers" ON public.circle_managers;
DROP POLICY IF EXISTS "Managers can read own profile" ON public.circle_managers;
DROP POLICY IF EXISTS "circle_managers_select_own" ON public.circle_managers;

CREATE POLICY "circle_managers_select_policy"
  ON public.circle_managers
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = id
    OR (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      id <> auth.uid()
      AND (
        referred_by_id = auth.uid()
        OR (
          COALESCE(trim(COALESCE(referred_by_code, referred_by)), '') <> ''
          AND COALESCE(public.get_circle_manager_referral_code(auth.uid()), '') <> ''
          AND upper(trim(COALESCE(referred_by_code, referred_by))) = public.get_circle_manager_referral_code(auth.uid())
        )
      )
    )
  );

-- 4. RPC returning all managers referred directly by the currently authenticated manager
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
    AND cm.id <> auth.uid()
    AND (
      cm.referred_by_id = auth.uid()
      OR (
        COALESCE(trim(COALESCE(cm.referred_by_code, cm.referred_by)), '') <> ''
        AND COALESCE(public.get_circle_manager_referral_code(auth.uid()), '') <> ''
        AND upper(trim(COALESCE(cm.referred_by_code, cm.referred_by))) = public.get_circle_manager_referral_code(auth.uid())
      )
    )
  ORDER BY cm.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_referred_managers() TO authenticated;
