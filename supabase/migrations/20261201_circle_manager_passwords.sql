-- Migration: Store & recover manager login passwords on public.circle_managers
--              with Admin-only SECURITY DEFINER RPC access (no public.customers writes).

ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS login_password text;

-- 1. Backfill original signup passwords from auth.users metadata (including latest managers)
UPDATE public.circle_managers cm
SET login_password = u.raw_user_meta_data ->> 'signup_password'
FROM auth.users u
WHERE cm.id = u.id
  AND COALESCE(cm.login_password, '') = ''
  AND COALESCE(u.raw_user_meta_data ->> 'signup_password', '') <> '';

-- 2. Backfill from any legacy MGR: records in public.customers (read-only migration)
UPDATE public.circle_managers cm
SET login_password = split_part(split_part(c.gstin, 'MGR:', 2), ':', 3)
FROM public.customers c
WHERE COALESCE(cm.login_password, '') = ''
  AND c.gstin LIKE 'MGR:%'
  AND (
    c.circle_manager_id = cm.id
    OR c.phone = cm.phone
    OR split_part(split_part(c.gstin, 'MGR:', 2), ':', 2) = cm.referral_code
  )
  AND COALESCE(split_part(split_part(c.gstin, 'MGR:', 2), ':', 3), '') <> '';

-- 3. Admin-only RPC to read manager passwords across all devices
CREATE OR REPLACE FUNCTION public.get_circle_manager_passwords()
RETURNS TABLE (id uuid, login_password text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  RETURN QUERY
  SELECT
    cm.id,
    COALESCE(
      NULLIF(cm.login_password, ''),
      NULLIF(u.raw_user_meta_data ->> 'signup_password', '')
    ) AS login_password
  FROM public.circle_managers cm
  LEFT JOIN auth.users u ON u.id = cm.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_circle_manager_passwords() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_circle_manager_passwords() TO authenticated;

-- 4. Manager self-sync RPC (updates own login_password safely)
CREATE OR REPLACE FUNCTION public.sync_own_manager_password(new_password text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE public.circle_managers
  SET login_password = new_password
  WHERE id = auth.uid();

  UPDATE auth.users
  SET raw_user_meta_data = jsonb_set(
    COALESCE(raw_user_meta_data, '{}'::jsonb),
    '{signup_password}',
    to_jsonb(new_password)
  )
  WHERE id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.sync_own_manager_password(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_own_manager_password(text) TO authenticated;

-- 5. Admin-only RPC to update a manager's password in both circle_managers & auth.users
CREATE OR REPLACE FUNCTION public.admin_set_circle_manager_password(
  target_manager_id uuid,
  new_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  UPDATE public.circle_managers
  SET login_password = new_password
  WHERE id = target_manager_id;

  BEGIN
    UPDATE auth.users
    SET
      encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
      raw_user_meta_data = jsonb_set(
        COALESCE(raw_user_meta_data, '{}'::jsonb),
        '{signup_password}',
        to_jsonb(new_password)
      )
    WHERE id = target_manager_id;
  EXCEPTION WHEN undefined_function THEN
    UPDATE auth.users
    SET raw_user_meta_data = jsonb_set(
      COALESCE(raw_user_meta_data, '{}'::jsonb),
      '{signup_password}',
      to_jsonb(new_password)
    )
    WHERE id = target_manager_id;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_circle_manager_password(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_circle_manager_password(uuid, text) TO authenticated;
