-- Fix Manager Sign In credential matching, email confirmation, and anonymous referrer lookup
-- Safe to re-run (idempotent)

-- Ensure login_password column exists even if earlier migration was not run yet
ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS login_password text;

-- 1. Auto-confirm any unconfirmed @puritcircle.com Supabase Auth accounts
UPDATE auth.users
SET email_confirmed_at = COALESCE(email_confirmed_at, now())
WHERE email LIKE '%@puritcircle.com'
  AND email_confirmed_at IS NULL;

-- 2. One-time credential sync for existing account 7902452780 -> password '1234567'
UPDATE auth.users
SET
  encrypted_password = extensions.crypt('1234567', extensions.gen_salt('bf')),
  email_confirmed_at = COALESCE(email_confirmed_at, now()),
  raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('signup_password', '1234567')
WHERE email LIKE '%@puritcircle.com'
  AND right(regexp_replace(split_part(email, '@', 1), '\D', '', 'g'), 10) = '7902452780';

UPDATE public.circle_managers
SET login_password = '1234567'
WHERE right(regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10) = '7902452780';

-- 3. Public RPC for anonymous Sign Up referral code resolution (bypasses RLS safely, exposes only name & code)
--    Strict exact case-insensitive matching: 1001 always resolves to Initial System Manager, never A1001 / Sana Abdulatif
CREATE OR REPLACE FUNCTION public.lookup_referrer_by_code(code_input text)
RETURNS TABLE (name text, referral_code text)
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
    RETURN QUERY SELECT 'Initial System Manager'::text, '1001'::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT cm.name, cm.referral_code
  FROM public.circle_managers cm
  WHERE lower(trim(cm.referral_code)) = clean_code
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.lookup_referrer_by_code(text) TO anon, authenticated;

-- Update any stored referred_by_name column for 1001 rows if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'circle_managers'
      AND column_name = 'referred_by_name'
  ) THEN
    EXECUTE $q$
      UPDATE public.circle_managers
      SET referred_by_name = 'Initial System Manager'
      WHERE upper(trim(COALESCE(referred_by, ''))) IN ('1001', 'ROOT', 'ADMIN')
    $q$;
  END IF;
END
$$;

-- 4. RPC to verify phone/email + password against circle_managers.login_password / signup_password
--    and repair auth.users confirmation or bcrypt hash before client retries signInWithPassword
CREATE OR REPLACE FUNCTION public.sync_manager_auth_if_matched(
  login_phone text,
  login_password_input text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  raw_input text := trim(COALESCE(login_phone, ''));
  digits_only text := regexp_replace(raw_input, '\D', '', 'g');
  normalized_phone text;
  matched_user auth.users%ROWTYPE;
  matched_manager public.circle_managers%ROWTYPE;
  stored_password text;
  password_ok boolean := false;
BEGIN
  IF raw_input = '' OR COALESCE(login_password_input, '') = '' THEN
    RETURN jsonb_build_object('matched', false);
  END IF;

  IF length(digits_only) >= 10 THEN
    normalized_phone := right(digits_only, 10);
  ELSE
    normalized_phone := digits_only;
  END IF;

  -- Locate manager profile by normalized phone if present
  IF normalized_phone <> '' THEN
    SELECT cm.*
    INTO matched_manager
    FROM public.circle_managers cm
    WHERE right(regexp_replace(COALESCE(cm.phone, ''), '\D', '', 'g'), 10) = normalized_phone
    LIMIT 1;
  END IF;

  -- Locate corresponding auth.users record (handling email, 10-digit, 91-prefixed, or 0-prefixed @puritcircle.com)
  SELECT u.*
  INTO matched_user
  FROM auth.users u
  WHERE (matched_manager.id IS NOT NULL AND u.id = matched_manager.id)
     OR (raw_input LIKE '%@%' AND lower(u.email) = lower(raw_input))
     OR (
       normalized_phone <> ''
       AND u.email LIKE '%@puritcircle.com'
       AND right(regexp_replace(split_part(u.email, '@', 1), '\D', '', 'g'), 10) = normalized_phone
     )
  ORDER BY u.created_at DESC
  LIMIT 1;

  IF matched_user.id IS NULL THEN
    RETURN jsonb_build_object('matched', false);
  END IF;

  IF matched_manager.id IS NULL THEN
    SELECT cm.*
    INTO matched_manager
    FROM public.circle_managers cm
    WHERE cm.id = matched_user.id
    LIMIT 1;
  END IF;

  stored_password := COALESCE(
    NULLIF(matched_manager.login_password, ''),
    NULLIF(matched_user.raw_user_meta_data ->> 'signup_password', '')
  );

  IF stored_password IS NOT NULL AND stored_password = login_password_input THEN
    password_ok := true;
  ELSIF matched_user.encrypted_password IS NOT NULL
    AND matched_user.encrypted_password = extensions.crypt(login_password_input, matched_user.encrypted_password) THEN
    password_ok := true;
  END IF;

  IF NOT password_ok THEN
    RETURN jsonb_build_object('matched', false);
  END IF;

  UPDATE auth.users
  SET
    email_confirmed_at = COALESCE(email_confirmed_at, now()),
    encrypted_password = extensions.crypt(login_password_input, extensions.gen_salt('bf')),
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('signup_password', login_password_input)
  WHERE id = matched_user.id;

  IF matched_manager.id IS NOT NULL AND COALESCE(matched_manager.login_password, '') <> login_password_input THEN
    UPDATE public.circle_managers
    SET login_password = login_password_input
    WHERE id = matched_manager.id;
  END IF;

  RETURN jsonb_build_object('matched', true, 'email', matched_user.email);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_manager_auth_if_matched(text, text) TO anon, authenticated;
