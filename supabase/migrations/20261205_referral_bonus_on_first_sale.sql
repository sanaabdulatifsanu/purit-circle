-- Migration: Require approved restaurant + first recorded sale (public.sales) for ₹2,000 referral bonus
-- 1. Allow referring managers to read public.sales for their downline managers' approved restaurants.
-- 2. Auto-credit the one-time ₹2,000 referral bonus on the first positive sale in public.sales (duplicate-safe).
-- 3. Enforce approved restaurant + recorded sale & duplicate prevention in admin_credit_referral_bonus RPC.

-- 1. Update RLS on public.sales so Manager A can view sales synced for Manager B's approved restaurants
DROP POLICY IF EXISTS "circle_managers_select_own_sales" ON public.sales;
CREATE POLICY "circle_managers_select_own_sales"
  ON public.sales
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR EXISTS (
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
  );

-- 2. Helper to safely extract numeric sale total across ERP column shapes
CREATE OR REPLACE FUNCTION public.extract_sale_amount_numeric(sale_row public.sales)
RETURNS numeric
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  row_json jsonb := to_jsonb(sale_row);
  raw_val text;
BEGIN
  raw_val := COALESCE(
    NULLIF(trim(row_json ->> 'totalAmount'), ''),
    NULLIF(trim(row_json ->> 'total'), ''),
    NULLIF(trim(row_json ->> 'grandTotal'), ''),
    NULLIF(trim(row_json ->> 'netTotal'), ''),
    NULLIF(trim(row_json ->> 'amount'), ''),
    '0'
  );

  IF raw_val ~ '^-?\d+(\.\d+)?$' THEN
    RETURN raw_val::numeric;
  END IF;

  RETURN 0;
END;
$$;

-- 3. Internal duplicate-safe helper to credit one-time referral bonus
CREATE OR REPLACE FUNCTION public.perform_credit_referral_bonus(
  target_request_id text,
  target_upline_id uuid,
  target_downline_id uuid,
  bonus_amount numeric,
  restaurant_name text,
  downline_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_already_claimed boolean := false;
  v_req_credited boolean := false;
  v_tx_exists boolean := false;
  v_has_approved_and_sale boolean := false;
  v_tx_id text;
BEGIN
  IF target_upline_id IS NULL OR target_downline_id IS NULL OR target_upline_id = target_downline_id THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'invalid_parameters');
  END IF;

  IF bonus_amount IS NULL OR bonus_amount <= 0 THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'invalid_amount');
  END IF;

  -- Lock downline manager row to prevent concurrent duplicate payouts
  SELECT COALESCE(first_order_bonus_claimed, false)
  INTO v_already_claimed
  FROM public.circle_managers
  WHERE id = target_downline_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'downline_not_found');
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.circle_restaurant_requests
    WHERE (id = target_request_id OR manager_id = target_downline_id)
      AND COALESCE(referral_bonus_credited, false) = true
  )
  INTO v_req_credited;

  BEGIN
    SELECT EXISTS (
      SELECT 1
      FROM public.circle_transactions
      WHERE manager_id = target_upline_id
        AND type = 'DIRECT_REFERRAL_BONUS'
        AND (
          (target_request_id IS NOT NULL AND customer_id = target_request_id)
          OR customer_id = target_downline_id::text
          OR COALESCE(description, '') ILIKE '%' || COALESCE(downline_name, '__none__') || '%'
        )
    )
    INTO v_tx_exists;
  EXCEPTION WHEN undefined_table OR undefined_column THEN
    v_tx_exists := false;
  END;

  IF v_already_claimed OR v_req_credited OR v_tx_exists THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'already_credited');
  END IF;

  -- Verify downline manager has an approved restaurant AND at least one recorded sale > 0
  SELECT EXISTS (
    SELECT 1
    FROM public.circle_restaurant_requests r
    JOIN public.sales s
      ON s."customerId" IN (r.customer_id, r.purity_customer_id, r.id)
    WHERE r.manager_id = target_downline_id
      AND r.status IN ('approved', 'active')
      AND public.extract_sale_amount_numeric(s) > 0
  ) OR EXISTS (
    SELECT 1
    FROM public.customers c
    JOIN public.sales s
      ON s."customerId" = c.id
    WHERE c.circle_manager_id = target_downline_id
      AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
      AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
      AND public.extract_sale_amount_numeric(s) > 0
  )
  INTO v_has_approved_and_sale;

  IF NOT v_has_approved_and_sale THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'awaiting_first_sale');
  END IF;

  -- Mark one-time referral bonus claimed for downline manager
  UPDATE public.circle_managers
  SET first_order_bonus_claimed = true
  WHERE id = target_downline_id;

  -- Credit upline manager wallet_balance & referral_bonus
  UPDATE public.circle_managers
  SET
    wallet_balance = COALESCE(wallet_balance, 0) + bonus_amount,
    referral_bonus = COALESCE(referral_bonus, 0) + bonus_amount
  WHERE id = target_upline_id;

  -- Record ledger entry in public.circle_transactions (handles schemas with or without id default)
  v_tx_id := 'tx_ref_' || COALESCE(NULLIF(target_request_id, ''), target_downline_id::text) || '_' || floor(extract(epoch from now()) * 1000)::bigint::text;
  BEGIN
    INSERT INTO public.circle_transactions (
      manager_id,
      type,
      amount,
      description,
      customer_id
    ) VALUES (
      target_upline_id,
      'DIRECT_REFERRAL_BONUS',
      bonus_amount,
      format('₹%s referral bonus credited after first sale at %s (referred manager %s)', bonus_amount, COALESCE(restaurant_name, 'Restaurant'), COALESCE(downline_name, 'Manager')),
      COALESCE(NULLIF(target_request_id, ''), target_downline_id::text)
    );
  EXCEPTION
    WHEN not_null_violation THEN
      BEGIN
        INSERT INTO public.circle_transactions (
          id,
          manager_id,
          type,
          amount,
          description,
          customer_id
        ) VALUES (
          v_tx_id,
          target_upline_id,
          'DIRECT_REFERRAL_BONUS',
          bonus_amount,
          format('₹%s referral bonus credited after first sale at %s (referred manager %s)', bonus_amount, COALESCE(restaurant_name, 'Restaurant'), COALESCE(downline_name, 'Manager')),
          COALESCE(NULLIF(target_request_id, ''), target_downline_id::text)
        );
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    WHEN undefined_table OR undefined_column THEN
      NULL;
  END;

  -- Mark request as bonus credited when request ID exists
  IF NULLIF(target_request_id, '') IS NOT NULL THEN
    UPDATE public.circle_restaurant_requests
    SET
      referral_bonus_credited = true,
      referral_bonus_amount = bonus_amount,
      referral_bonus_credited_at = now()
    WHERE id = target_request_id;
  END IF;

  RETURN jsonb_build_object('credited', true, 'amount', bonus_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.perform_credit_referral_bonus(text, uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;

-- 4. Update Admin-only RPC to enforce approved restaurant + first sale & duplicate prevention
CREATE OR REPLACE FUNCTION public.admin_credit_referral_bonus(
  target_request_id text,
  target_upline_id uuid,
  target_downline_id uuid,
  bonus_amount numeric,
  restaurant_name text,
  downline_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  RETURN public.perform_credit_referral_bonus(
    target_request_id,
    target_upline_id,
    target_downline_id,
    bonus_amount,
    restaurant_name,
    downline_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_credit_referral_bonus(text, uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_credit_referral_bonus(text, uuid, uuid, numeric, text, text) TO authenticated;

-- 5. Trigger on public.sales to automatically award ₹2,000 bonus upon first sale of an approved restaurant
CREATE OR REPLACE FUNCTION public.credit_referral_bonus_on_first_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale_json jsonb := to_jsonb(NEW);
  v_customer_id text;
  v_sale_amount numeric := 0;
  v_request_id text;
  v_rest_name text;
  v_downline_id uuid;
  v_downline_name text;
  v_ref_code text;
  v_upline_id uuid;
BEGIN
  v_customer_id := NULLIF(trim(COALESCE(v_sale_json ->> 'customerId', v_sale_json ->> 'customer_id', '')), '');
  v_sale_amount := public.extract_sale_amount_numeric(NEW);

  IF v_customer_id IS NULL OR v_sale_amount <= 0 THEN
    RETURN NEW;
  END IF;

  -- Match an approved Circle restaurant request first
  SELECT r.id, COALESCE(NULLIF(r.shop_name, ''), NULLIF(r.name, ''), 'Restaurant'), r.manager_id
  INTO v_request_id, v_rest_name, v_downline_id
  FROM public.circle_restaurant_requests r
  WHERE r.status IN ('approved', 'active')
    AND (
      r.customer_id = v_customer_id
      OR r.purity_customer_id = v_customer_id
      OR r.id = v_customer_id
    )
  ORDER BY r.approved_at DESC NULLS LAST, r.created_at DESC
  LIMIT 1;

  -- Fallback: match active ERP customer mapped directly to a Circle manager
  IF v_downline_id IS NULL THEN
    SELECT NULL::text, COALESCE(NULLIF(c."shopName", ''), NULLIF(c.name, ''), 'Restaurant'), c.circle_manager_id
    INTO v_request_id, v_rest_name, v_downline_id
    FROM public.customers c
    WHERE c.id = v_customer_id
      AND c.circle_manager_id IS NOT NULL
      AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
      AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
    LIMIT 1;
  END IF;

  IF v_downline_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT cm.name, upper(trim(COALESCE(cm.referred_by, '')))
  INTO v_downline_name, v_ref_code
  FROM public.circle_managers cm
  WHERE cm.id = v_downline_id;

  IF v_ref_code = '' OR v_ref_code IN ('1001', 'ROOT', 'ADMIN') THEN
    RETURN NEW;
  END IF;

  SELECT up.id
  INTO v_upline_id
  FROM public.circle_managers up
  WHERE upper(trim(up.referral_code)) = v_ref_code
    AND up.id <> v_downline_id
  LIMIT 1;

  IF v_upline_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM public.perform_credit_referral_bonus(
    v_request_id,
    v_upline_id,
    v_downline_id,
    2000,
    v_rest_name,
    v_downline_name
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_credit_referral_bonus_on_first_sale ON public.sales;
CREATE TRIGGER trg_credit_referral_bonus_on_first_sale
  AFTER INSERT OR UPDATE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.credit_referral_bonus_on_first_sale();
