-- Migration: Enforce Manager Deactivation Across Supabase Auth, Realtime, and RLS
-- Safe to re-run (idempotent)

-- 1. Add status, is_active, and deactivated_at columns to public.circle_managers
ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'circle_managers_status_check'
      AND conrelid = 'public.circle_managers'::regclass
  ) THEN
    ALTER TABLE public.circle_managers
      ADD CONSTRAINT circle_managers_status_check
      CHECK (status IN ('active', 'inactive', 'deactivated'));
  END IF;
END $$;

-- Keep status, is_active, and deactivated_at synchronized automatically
CREATE OR REPLACE FUNCTION public.trg_fn_sync_circle_manager_active_flags()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.is_active = false AND COALESCE(NEW.status, 'active') = 'active' THEN
    NEW.status := 'deactivated';
  ELSIF NEW.status IN ('deactivated', 'inactive') THEN
    NEW.is_active := false;
  ELSE
    NEW.status := 'active';
    NEW.is_active := true;
    NEW.deactivated_at := NULL;
  END IF;

  IF NOT NEW.is_active AND NEW.deactivated_at IS NULL THEN
    NEW.deactivated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_circle_manager_active_flags ON public.circle_managers;
CREATE TRIGGER trg_sync_circle_manager_active_flags
  BEFORE INSERT OR UPDATE ON public.circle_managers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_sync_circle_manager_active_flags();

-- Enable Supabase Realtime on public.circle_managers so active sessions receive immediate UPDATE/DELETE events
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'circle_managers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.circle_managers;
  END IF;
END $$;

-- 2. Reusable SECURITY DEFINER check for active manager RLS policies
CREATE OR REPLACE FUNCTION public.is_active_circle_manager(uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.circle_managers cm
    WHERE cm.id = uid
      AND COALESCE(cm.is_active, true) = true
      AND COALESCE(cm.status, 'active') = 'active'
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_active_circle_manager(uuid) TO authenticated;

-- 3. Public RPC to check whether a phone/email belongs to a deactivated manager (blocks login & re-signup)
CREATE OR REPLACE FUNCTION public.check_manager_account_status(identifier_input text)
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
  matched_user auth.users%ROWTYPE;
  v_is_deactivated boolean := false;
BEGIN
  IF raw_input = '' THEN
    RETURN jsonb_build_object('found', false, 'is_deactivated', false, 'status', null);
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

  IF matched_mgr.id IS NULL THEN
    SELECT u.*
    INTO matched_user
    FROM auth.users u
    WHERE (raw_input LIKE '%@%' AND lower(u.email) = lower(raw_input))
       OR (
         normalized_phone <> ''
         AND u.email LIKE '%@puritcircle.com'
         AND right(regexp_replace(split_part(u.email, '@', 1), '\D', '', 'g'), 10) = normalized_phone
       )
    ORDER BY u.created_at DESC NULLS LAST
    LIMIT 1;

    IF matched_user.id IS NOT NULL THEN
      SELECT cm.*
      INTO matched_mgr
      FROM public.circle_managers cm
      WHERE cm.id = matched_user.id
      LIMIT 1;
    END IF;
  END IF;

  IF matched_mgr.id IS NOT NULL THEN
    v_is_deactivated := (
      COALESCE(matched_mgr.is_active, true) = false
      OR COALESCE(matched_mgr.status, 'active') IN ('deactivated', 'inactive')
    );
    RETURN jsonb_build_object(
      'found', true,
      'is_deactivated', v_is_deactivated,
      'status', COALESCE(matched_mgr.status, CASE WHEN matched_mgr.is_active = false THEN 'deactivated' ELSE 'active' END)
    );
  END IF;

  IF matched_user.id IS NOT NULL AND matched_user.banned_until IS NOT NULL AND matched_user.banned_until > now() THEN
    RETURN jsonb_build_object(
      'found', true,
      'is_deactivated', true,
      'status', 'deactivated'
    );
  END IF;

  RETURN jsonb_build_object('found', false, 'is_deactivated', false, 'status', null);
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_manager_account_status(text) TO anon, authenticated;

-- 4. Admin-only RPC to deactivate/reactivate a manager, ban/unban Auth user, and revoke active sessions
CREATE OR REPLACE FUNCTION public.admin_set_manager_status(
  target_manager_id uuid,
  new_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean_status text := lower(trim(COALESCE(new_status, '')));
  v_is_active boolean;
  v_ban_until timestamptz;
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  IF v_clean_status NOT IN ('active', 'inactive', 'deactivated') THEN
    RAISE EXCEPTION 'Invalid manager status: %', new_status;
  END IF;

  v_is_active := (v_clean_status = 'active');
  v_ban_until := CASE WHEN v_is_active THEN NULL ELSE (now() + interval '876000 hours') END;

  UPDATE public.circle_managers
  SET
    status = CASE WHEN v_is_active THEN 'active' ELSE 'deactivated' END,
    is_active = v_is_active,
    deactivated_at = CASE WHEN v_is_active THEN NULL ELSE now() END
  WHERE id = target_manager_id;

  -- Enforce ban_duration and session revocation directly in Supabase Auth
  BEGIN
    UPDATE auth.users
    SET banned_until = v_ban_until
    WHERE id = target_manager_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF NOT v_is_active THEN
    BEGIN
      DELETE FROM auth.refresh_tokens
      WHERE user_id = target_manager_id::text;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    BEGIN
      DELETE FROM auth.sessions
      WHERE user_id = target_manager_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'manager_id', target_manager_id,
    'status', CASE WHEN v_is_active THEN 'active' ELSE 'deactivated' END,
    'is_active', v_is_active
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_manager_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_manager_status(uuid, text) TO authenticated;

-- 5. Harden sync_manager_auth_if_matched and lookup_referrer_by_code against deactivated accounts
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

  IF normalized_phone <> '' THEN
    SELECT cm.*
    INTO matched_manager
    FROM public.circle_managers cm
    WHERE right(regexp_replace(COALESCE(cm.phone, ''), '\D', '', 'g'), 10) = normalized_phone
    LIMIT 1;
  END IF;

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

  -- Block deactivated or banned managers from credential sync or sign-in
  IF (
    matched_manager.id IS NOT NULL
    AND (
      COALESCE(matched_manager.is_active, true) = false
      OR COALESCE(matched_manager.status, 'active') IN ('deactivated', 'inactive')
    )
  ) OR (
    matched_user.banned_until IS NOT NULL
    AND matched_user.banned_until > now()
  ) THEN
    RETURN jsonb_build_object('matched', false, 'deactivated', true);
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
    AND COALESCE(cm.is_active, true) = true
    AND COALESCE(cm.status, 'active') = 'active'
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.lookup_referrer_by_code(text) TO anon, authenticated;

-- 6. Enforce status = 'active' (is_active = true) across Manager-accessible RLS policies

-- 6a. public.circle_managers (allow reading own row id = auth.uid() so deactivated client detects revocation & signs out)
ALTER TABLE IF EXISTS public.circle_managers ENABLE ROW LEVEL SECURITY;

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
      AND EXISTS (
        SELECT 1
        FROM public.circle_managers me
        WHERE me.id = auth.uid()
          AND upper(trim(me.referral_code)) = upper(trim(public.circle_managers.referred_by))
      )
    )
  );

DROP POLICY IF EXISTS "circle_managers_insert_own" ON public.circle_managers;
CREATE POLICY "circle_managers_insert_own"
  ON public.circle_managers
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND COALESCE(is_active, true) = true
    AND COALESCE(status, 'active') = 'active'
  );

DROP POLICY IF EXISTS "circle_managers_update_policy" ON public.circle_managers;
CREATE POLICY "circle_managers_update_policy"
  ON public.circle_managers
  FOR UPDATE
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (auth.uid() = id AND public.is_active_circle_manager(auth.uid()))
  )
  WITH CHECK (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      auth.uid() = id
      AND COALESCE(is_active, true) = true
      AND COALESCE(status, 'active') = 'active'
    )
  );

-- 6b. public.circle_restaurant_requests
ALTER TABLE IF EXISTS public.circle_restaurant_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_restaurant_requests_select" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_select"
  ON public.circle_restaurant_requests
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      public.is_active_circle_manager(auth.uid())
      AND (
        auth.uid() = manager_id
        OR auth.uid() = referrer_manager_id
        OR EXISTS (
          SELECT 1
          FROM public.circle_managers down
          JOIN public.circle_managers up
            ON upper(trim(up.referral_code)) = upper(trim(down.referred_by))
          WHERE down.id = public.circle_restaurant_requests.manager_id
            AND up.id = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "circle_restaurant_requests_insert" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_insert"
  ON public.circle_restaurant_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      auth.uid() = manager_id
      AND public.is_active_circle_manager(auth.uid())
      AND status = 'pending'
    )
  );

DROP POLICY IF EXISTS "circle_restaurant_requests_referrer_forward" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_referrer_forward"
  ON public.circle_restaurant_requests
  FOR UPDATE
  TO authenticated
  USING (
    public.is_active_circle_manager(auth.uid())
    AND (
      auth.uid() = referrer_manager_id
      OR EXISTS (
        SELECT 1
        FROM public.circle_managers down
        JOIN public.circle_managers up
          ON upper(trim(up.referral_code)) = upper(trim(down.referred_by))
        WHERE down.id = public.circle_restaurant_requests.manager_id
          AND up.id = auth.uid()
      )
    )
  )
  WITH CHECK (
    status = 'pending'
    AND forwarded_by_referrer = true
  );

-- 6c. public.circle_transactions
ALTER TABLE IF EXISTS public.circle_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_transactions_select" ON public.circle_transactions;
CREATE POLICY "circle_transactions_select"
  ON public.circle_transactions
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (auth.uid() = manager_id AND public.is_active_circle_manager(auth.uid()))
  );

-- 6d. public.sales (only active managers can read sales for their own / referred restaurants)
DROP POLICY IF EXISTS "circle_managers_select_own_sales" ON public.sales;
CREATE POLICY "circle_managers_select_own_sales"
  ON public.sales
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR (
      public.is_active_circle_manager(auth.uid())
      AND (
        EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.id = public.sales."customerId"
            AND c.circle_manager_id = auth.uid()
        )
        OR EXISTS (
          SELECT 1
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = auth.uid()
            AND r.status IN ('approved', 'active')
            AND (
              r.customer_id = public.sales."customerId"
              OR r.purity_customer_id = public.sales."customerId"
              OR r.id = public.sales."customerId"
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.circle_managers down
          JOIN public.circle_managers up
            ON upper(trim(up.referral_code)) = upper(trim(down.referred_by))
          JOIN public.circle_restaurant_requests r
            ON r.manager_id = down.id
           AND r.status IN ('approved', 'active')
          WHERE up.id = auth.uid()
            AND (
              r.customer_id = public.sales."customerId"
              OR r.purity_customer_id = public.sales."customerId"
              OR r.id = public.sales."customerId"
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.circle_managers down
          JOIN public.circle_managers up
            ON upper(trim(up.referral_code)) = upper(trim(down.referred_by))
          JOIN public.customers c
            ON c.circle_manager_id = down.id
          WHERE up.id = auth.uid()
            AND c.id = public.sales."customerId"
        )
      )
    )
  );

-- 6e. public.items, snapshots, rate history (active manager or Admin only)
DROP POLICY IF EXISTS "circle_authenticated_select_items" ON public.items;
CREATE POLICY "circle_authenticated_select_items"
  ON public.items
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR public.is_active_circle_manager(auth.uid())
  );

DROP POLICY IF EXISTS "circle_authenticated_select_sale_snapshots" ON public.circle_sales_reward_snapshots;
CREATE POLICY "circle_authenticated_select_sale_snapshots"
  ON public.circle_sales_reward_snapshots
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR public.is_active_circle_manager(auth.uid())
  );

DROP POLICY IF EXISTS "circle_authenticated_insert_sale_snapshots" ON public.circle_sales_reward_snapshots;
CREATE POLICY "circle_authenticated_insert_sale_snapshots"
  ON public.circle_sales_reward_snapshots
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR public.is_active_circle_manager(auth.uid())
  );

DROP POLICY IF EXISTS "circle_authenticated_select_rate_history" ON public.circle_restaurant_rate_history;
CREATE POLICY "circle_authenticated_select_rate_history"
  ON public.circle_restaurant_rate_history
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR public.is_active_circle_manager(auth.uid())
  );

-- 6f. Guard optional Circle/legacy tables if present in schema
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['circle_claims', 'withdrawal_claims', 'reward_transactions', 'circle_notifications', 'notifications', 'restaurants']
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "active_manager_access_only" ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY "active_manager_access_only" ON public.%I FOR ALL TO authenticated USING ((auth.jwt() ->> ''email'') = ''admin_sys_circle@puritcircle.com'' OR public.is_active_circle_manager(auth.uid())) WITH CHECK ((auth.jwt() ->> ''email'') = ''admin_sys_circle@puritcircle.com'' OR public.is_active_circle_manager(auth.uid()))',
        tbl
      );
    END IF;
  END LOOP;
END $$;
