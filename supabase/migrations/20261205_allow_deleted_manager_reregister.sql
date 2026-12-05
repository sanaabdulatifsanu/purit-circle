-- Migration: Allow deleted managers to re-register fresh & clean orphaned auth.users records
-- Safe to re-run (idempotent)

-- 1. Check whether an identifier exists in public.circle_managers or as an orphaned auth.users account
CREATE OR REPLACE FUNCTION public.check_manager_registration_eligibility(identifier_input text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  raw_input text := trim(COALESCE(identifier_input, ''));
  digits_only text := regexp_replace(raw_input, '\D', '', 'g');
  normalized_phone text;
  matched_mgr public.circle_managers%ROWTYPE;
  has_orphan_auth boolean := false;
  v_is_deactivated boolean := false;
BEGIN
  IF raw_input = '' THEN
    RETURN jsonb_build_object(
      'exists_in_managers', false,
      'is_deactivated', false,
      'has_orphaned_auth', false,
      'status', null
    );
  END IF;

  IF length(digits_only) >= 10 THEN
    normalized_phone := right(digits_only, 10);
  ELSE
    normalized_phone := digits_only;
  END IF;

  SELECT cm.*
  INTO matched_mgr
  FROM public.circle_managers cm
  WHERE cm.id::text = raw_input
     OR (
       normalized_phone <> ''
       AND right(regexp_replace(COALESCE(cm.phone, ''), '\D', '', 'g'), 10) = normalized_phone
     )
  ORDER BY cm.created_at DESC NULLS LAST
  LIMIT 1;

  IF matched_mgr.id IS NOT NULL THEN
    v_is_deactivated := (
      COALESCE(matched_mgr.is_active, true) = false
      OR COALESCE(matched_mgr.status, 'active') IN ('deactivated', 'inactive')
    );
    RETURN jsonb_build_object(
      'exists_in_managers', true,
      'is_deactivated', v_is_deactivated,
      'has_orphaned_auth', false,
      'status', COALESCE(matched_mgr.status, CASE WHEN matched_mgr.is_active = false THEN 'deactivated' ELSE 'active' END)
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE lower(COALESCE(u.email, '')) <> 'admin_sys_circle@puritcircle.com'
      AND (
        (raw_input LIKE '%@%' AND lower(u.email) = lower(raw_input))
        OR (
          normalized_phone <> ''
          AND u.email LIKE '%@puritcircle.com'
          AND right(regexp_replace(split_part(u.email, '@', 1), '\D', '', 'g'), 10) = normalized_phone
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.circle_managers cm WHERE cm.id = u.id
      )
  ) INTO has_orphan_auth;

  RETURN jsonb_build_object(
    'exists_in_managers', false,
    'is_deactivated', false,
    'has_orphaned_auth', has_orphan_auth,
    'status', null
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_manager_registration_eligibility(text) TO anon, authenticated;

-- 2. Safely remove an orphaned auth.users entry ONLY when NO matching row exists in public.circle_managers
CREATE OR REPLACE FUNCTION public.cleanup_orphaned_manager_auth_user(phone_or_email_input text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  raw_input text := trim(COALESCE(phone_or_email_input, ''));
  digits_only text := regexp_replace(raw_input, '\D', '', 'g');
  normalized_phone text;
  v_manager_exists boolean := false;
  v_deleted_count integer := 0;
  v_orphan_ids uuid[];
BEGIN
  IF raw_input = '' THEN
    RETURN jsonb_build_object('removed', false, 'reason', 'empty_identifier');
  END IF;

  IF lower(raw_input) = 'admin_sys_circle@puritcircle.com' THEN
    RETURN jsonb_build_object('removed', false, 'reason', 'protected_admin_account');
  END IF;

  IF length(digits_only) >= 10 THEN
    normalized_phone := right(digits_only, 10);
  ELSE
    normalized_phone := digits_only;
  END IF;

  -- Never remove auth records if ANY active or deactivated row still exists in circle_managers
  SELECT EXISTS (
    SELECT 1
    FROM public.circle_managers cm
    WHERE cm.id::text = raw_input
       OR (
         normalized_phone <> ''
         AND right(regexp_replace(COALESCE(cm.phone, ''), '\D', '', 'g'), 10) = normalized_phone
       )
  ) INTO v_manager_exists;

  IF v_manager_exists THEN
    RETURN jsonb_build_object('removed', false, 'reason', 'manager_row_exists');
  END IF;

  SELECT array_agg(u.id)
  INTO v_orphan_ids
  FROM auth.users u
  WHERE lower(COALESCE(u.email, '')) <> 'admin_sys_circle@puritcircle.com'
    AND (
      (raw_input LIKE '%@%' AND lower(u.email) = lower(raw_input))
      OR (
        normalized_phone <> ''
        AND u.email LIKE '%@puritcircle.com'
        AND right(regexp_replace(split_part(u.email, '@', 1), '\D', '', 'g'), 10) = normalized_phone
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.circle_managers cm WHERE cm.id = u.id
    );

  IF v_orphan_ids IS NULL OR array_length(v_orphan_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('removed', false, 'reason', 'no_orphan_found');
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = ANY (SELECT id::text FROM unnest(v_orphan_ids) AS id);

  DELETE FROM auth.sessions
  WHERE user_id = ANY (v_orphan_ids);

  DELETE FROM auth.identities
  WHERE user_id = ANY (v_orphan_ids);

  DELETE FROM auth.users
  WHERE id = ANY (v_orphan_ids);

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object('removed', v_deleted_count > 0, 'deleted_count', v_deleted_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.cleanup_orphaned_manager_auth_user(text) TO anon, authenticated;

-- 3. Admin-only RPC to purge all orphaned @puritcircle.com auth.users entries lacking a circle_managers row
CREATE OR REPLACE FUNCTION public.purge_all_orphaned_manager_auth_users()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_orphan_ids uuid[];
  v_deleted_count integer := 0;
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  SELECT array_agg(u.id)
  INTO v_orphan_ids
  FROM auth.users u
  WHERE u.email LIKE '%@puritcircle.com'
    AND lower(u.email) <> 'admin_sys_circle@puritcircle.com'
    AND NOT EXISTS (
      SELECT 1 FROM public.circle_managers cm WHERE cm.id = u.id
    );

  IF v_orphan_ids IS NULL OR array_length(v_orphan_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('deleted_count', 0);
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = ANY (SELECT id::text FROM unnest(v_orphan_ids) AS id);

  DELETE FROM auth.sessions
  WHERE user_id = ANY (v_orphan_ids);

  DELETE FROM auth.identities
  WHERE user_id = ANY (v_orphan_ids);

  DELETE FROM auth.users
  WHERE id = ANY (v_orphan_ids);

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object('deleted_count', v_deleted_count);
END;
$$;

REVOKE ALL ON FUNCTION public.purge_all_orphaned_manager_auth_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_all_orphaned_manager_auth_users() TO authenticated;
