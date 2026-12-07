-- Migration: Credit ₹2,000 manager referral bonus IMMEDIATELY upon Admin verification/approval
-- of the referred manager's first restaurant (removing the previous "first sale" waiting condition).
-- Safe to re-run (idempotent).

-- 1. Drop legacy first-sale trigger on public.sales
DROP TRIGGER IF EXISTS trg_credit_referral_bonus_on_first_sale ON public.sales;

-- 2. Replace duplicate-safe helper to require at least one approved/active restaurant (no sales check)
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
  v_has_approved_restaurant boolean := false;
  v_resolved_req_id text := NULLIF(trim(COALESCE(target_request_id, '')), '');
  v_tx_id text;
  v_desc text;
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
    WHERE (
      (v_resolved_req_id IS NOT NULL AND id = v_resolved_req_id)
      OR manager_id = target_downline_id
    )
      AND COALESCE(referral_bonus_credited, false) = true
  )
  INTO v_req_credited;

  BEGIN
    SELECT EXISTS (
      SELECT 1
      FROM public.circle_transactions
      WHERE manager_id = target_upline_id
        AND type IN ('DIRECT_REFERRAL_BONUS', 'referral_bonus')
        AND (
          (v_resolved_req_id IS NOT NULL AND customer_id = v_resolved_req_id)
          OR customer_id = target_downline_id::text
          OR (
            COALESCE(trim(downline_name), '') <> ''
            AND COALESCE(description, '') ILIKE '%' || trim(downline_name) || '%'
          )
        )
    )
    INTO v_tx_exists;
  EXCEPTION WHEN undefined_table OR undefined_column THEN
    v_tx_exists := false;
  END;

  IF v_already_claimed OR v_req_credited OR v_tx_exists THEN
    -- Keep flags consistent in case only one marker existed previously
    UPDATE public.circle_managers
    SET first_order_bonus_claimed = true
    WHERE id = target_downline_id
      AND COALESCE(first_order_bonus_claimed, false) = false;

    IF v_resolved_req_id IS NOT NULL THEN
      UPDATE public.circle_restaurant_requests
      SET
        referral_bonus_credited = true,
        referral_bonus_amount = COALESCE(NULLIF(referral_bonus_amount, 0), bonus_amount),
        referral_bonus_credited_at = COALESCE(referral_bonus_credited_at, now())
      WHERE id = v_resolved_req_id
        AND COALESCE(referral_bonus_credited, false) = false;
    END IF;

    RETURN jsonb_build_object('credited', false, 'reason', 'already_credited');
  END IF;

  -- Verify downline manager has at least one approved/active restaurant (or approved request matching target_request_id)
  SELECT EXISTS (
    SELECT 1
    FROM public.circle_restaurant_requests r
    WHERE r.manager_id = target_downline_id
      AND r.status IN ('approved', 'active')
  ) OR EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE c.circle_manager_id = target_downline_id
      AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
      AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
  )
  INTO v_has_approved_restaurant;

  IF NOT v_has_approved_restaurant THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'awaiting_restaurant_approval');
  END IF;

  -- Pick an approved request ID if caller didn't provide one
  IF v_resolved_req_id IS NULL THEN
    SELECT r.id
    INTO v_resolved_req_id
    FROM public.circle_restaurant_requests r
    WHERE r.manager_id = target_downline_id
      AND r.status IN ('approved', 'active')
    ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
    LIMIT 1;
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
  v_tx_id := 'tx_ref_' || COALESCE(v_resolved_req_id, target_downline_id::text) || '_' || floor(extract(epoch from now()) * 1000)::bigint::text;
  v_desc := format(
    '₹%s referral bonus credited upon approval of %s (referred manager %s)',
    bonus_amount,
    COALESCE(NULLIF(trim(restaurant_name), ''), 'Restaurant'),
    COALESCE(NULLIF(trim(downline_name), ''), 'Manager')
  );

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
      v_desc,
      COALESCE(v_resolved_req_id, target_downline_id::text)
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
          v_desc,
          COALESCE(v_resolved_req_id, target_downline_id::text)
        );
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    WHEN undefined_table OR undefined_column THEN
      NULL;
  END;

  -- Optional ledger mirror if public.reward_transactions exists in deployment
  IF to_regclass('public.reward_transactions') IS NOT NULL THEN
    BEGIN
      EXECUTE $ins$
        INSERT INTO public.reward_transactions (manager_id, type, status, amount, description, reference_id)
        VALUES ($1, 'referral_bonus', 'credited', $2, $3, $4)
      $ins$
      USING target_upline_id, bonus_amount, v_desc, COALESCE(v_resolved_req_id, target_downline_id::text);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- Mark request as bonus credited when request ID exists
  IF v_resolved_req_id IS NOT NULL THEN
    UPDATE public.circle_restaurant_requests
    SET
      referral_bonus_credited = true,
      referral_bonus_amount = bonus_amount,
      referral_bonus_credited_at = now()
    WHERE id = v_resolved_req_id;
  END IF;

  RETURN jsonb_build_object('credited', true, 'amount', bonus_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.perform_credit_referral_bonus(text, uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;

-- 3. Admin-only RPC to credit referral bonus on approved restaurant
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

-- 4. Shared helper used by triggers & authenticated backfill RPC to credit a downline's upline
CREATE OR REPLACE FUNCTION public.try_credit_referral_bonus_for_downline(
  p_downline_id uuid,
  p_request_id text DEFAULT NULL,
  p_restaurant_name text DEFAULT NULL,
  p_bonus_amount numeric DEFAULT 2000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_downline_name text;
  v_ref_code text;
  v_ref_id uuid;
  v_upline_id uuid;
BEGIN
  IF p_downline_id IS NULL THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'missing_downline');
  END IF;

  SELECT
    COALESCE(NULLIF(trim(cm.name), ''), 'Manager'),
    upper(trim(COALESCE(NULLIF(trim(cm.referred_by_code), ''), cm.referred_by, ''))),
    cm.referred_by_id
  INTO v_downline_name, v_ref_code, v_ref_id
  FROM public.circle_managers cm
  WHERE cm.id = p_downline_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'downline_not_found');
  END IF;

  IF (v_ref_code = '' OR v_ref_code IN ('1001', 'ROOT', 'ADMIN')) AND v_ref_id IS NULL THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'no_manager_referrer');
  END IF;

  SELECT up.id
  INTO v_upline_id
  FROM public.circle_managers up
  WHERE up.id <> p_downline_id
    AND (
      (v_ref_id IS NOT NULL AND up.id = v_ref_id)
      OR (
        v_ref_code <> ''
        AND v_ref_code NOT IN ('1001', 'ROOT', 'ADMIN')
        AND upper(trim(up.referral_code)) = v_ref_code
      )
    )
  LIMIT 1;

  IF v_upline_id IS NULL THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'upline_not_found');
  END IF;

  RETURN public.perform_credit_referral_bonus(
    p_request_id,
    v_upline_id,
    p_downline_id,
    COALESCE(NULLIF(p_bonus_amount, 0), 2000),
    p_restaurant_name,
    v_downline_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.try_credit_referral_bonus_for_downline(uuid, text, text, numeric) FROM PUBLIC, anon, authenticated;

-- 5. Safe authenticated RPC for managers/admin on load to backfill approved referral bonuses in Supabase
CREATE OR REPLACE FUNCTION public.sync_my_approved_referral_bonuses(bonus_amount numeric DEFAULT 2000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com';
  v_up_code text;
  v_rec record;
  v_res jsonb;
  v_credited_count integer := 0;
BEGIN
  IF v_uid IS NULL AND NOT v_is_admin THEN
    RETURN jsonb_build_object('synced', 0);
  END IF;

  IF NOT v_is_admin THEN
    SELECT upper(trim(COALESCE(referral_code, '')))
    INTO v_up_code
    FROM public.circle_managers
    WHERE id = v_uid
    LIMIT 1;
  END IF;

  FOR v_rec IN
    SELECT
      down.id AS downline_id,
      COALESCE(
        (
          SELECT r.id
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = down.id
            AND r.status IN ('approved', 'active')
          ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
          LIMIT 1
        ),
        NULL
      ) AS req_id,
      COALESCE(
        (
          SELECT COALESCE(NULLIF(r.shop_name, ''), NULLIF(r.name, ''), 'Restaurant')
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = down.id
            AND r.status IN ('approved', 'active')
          ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
          LIMIT 1
        ),
        (
          SELECT COALESCE(NULLIF(c."shopName", ''), NULLIF(c.name, ''), 'Restaurant')
          FROM public.customers c
          WHERE c.circle_manager_id = down.id
            AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
            AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
          LIMIT 1
        )
      ) AS rest_name
    FROM public.circle_managers down
    WHERE COALESCE(down.first_order_bonus_claimed, false) = false
      AND (
        v_is_admin
        OR (
          down.id <> v_uid
          AND (
            down.referred_by_id = v_uid
            OR (
              COALESCE(v_up_code, '') <> ''
              AND v_up_code NOT IN ('1001', 'ROOT', 'ADMIN')
              AND upper(trim(COALESCE(NULLIF(trim(down.referred_by_code), ''), down.referred_by, ''))) = v_up_code
            )
          )
        )
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = down.id
            AND r.status IN ('approved', 'active')
        )
        OR EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.circle_manager_id = down.id
            AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
            AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
        )
      )
  LOOP
    v_res := public.try_credit_referral_bonus_for_downline(
      v_rec.downline_id,
      v_rec.req_id,
      v_rec.rest_name,
      COALESCE(NULLIF(bonus_amount, 0), 2000)
    );
    IF COALESCE((v_res ->> 'credited')::boolean, false) THEN
      v_credited_count := v_credited_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('synced', v_credited_count);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_approved_referral_bonuses(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_approved_referral_bonuses(numeric) TO authenticated;

-- 6. Trigger on public.circle_restaurant_requests when a restaurant is verified/approved
CREATE OR REPLACE FUNCTION public.credit_referral_bonus_on_restaurant_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND NEW.status IN ('approved', 'active') THEN
    PERFORM public.try_credit_referral_bonus_for_downline(
      NEW.manager_id,
      NEW.id,
      COALESCE(NULLIF(NEW.shop_name, ''), NULLIF(NEW.name, ''), 'Restaurant'),
      2000
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_credit_referral_bonus_on_restaurant_approval ON public.circle_restaurant_requests;
CREATE TRIGGER trg_credit_referral_bonus_on_restaurant_approval
  AFTER INSERT OR UPDATE ON public.circle_restaurant_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.credit_referral_bonus_on_restaurant_approval();

-- 7. Trigger on public.customers when an approved customer mapped to a manager is added directly
CREATE OR REPLACE FUNCTION public.credit_referral_bonus_on_customer_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req_id text;
BEGIN
  IF NEW.circle_manager_id IS NOT NULL
     AND COALESCE(NEW.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
     AND COALESCE(NEW."shopName", '') <> '[MANAGER_CREDENTIALS]' THEN
    SELECT r.id
    INTO v_req_id
    FROM public.circle_restaurant_requests r
    WHERE r.manager_id = NEW.circle_manager_id
      AND (r.customer_id = NEW.id OR r.status IN ('approved', 'active'))
    ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
    LIMIT 1;

    PERFORM public.try_credit_referral_bonus_for_downline(
      NEW.circle_manager_id,
      v_req_id,
      COALESCE(NULLIF(NEW."shopName", ''), NULLIF(NEW.name, ''), 'Restaurant'),
      2000
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_credit_referral_bonus_on_customer_approval ON public.customers;
CREATE TRIGGER trg_credit_referral_bonus_on_customer_approval
  AFTER INSERT OR UPDATE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.credit_referral_bonus_on_customer_approval();

-- 8. One-time backfill for all existing referred managers who already have an approved/active restaurant
DO $$
DECLARE
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT
      down.id AS downline_id,
      (
        SELECT r.id
        FROM public.circle_restaurant_requests r
        WHERE r.manager_id = down.id
          AND r.status IN ('approved', 'active')
        ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
        LIMIT 1
      ) AS req_id,
      COALESCE(
        (
          SELECT COALESCE(NULLIF(r.shop_name, ''), NULLIF(r.name, ''), 'Restaurant')
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = down.id
            AND r.status IN ('approved', 'active')
          ORDER BY r.approved_at ASC NULLS LAST, r.created_at ASC
          LIMIT 1
        ),
        (
          SELECT COALESCE(NULLIF(c."shopName", ''), NULLIF(c.name, ''), 'Restaurant')
          FROM public.customers c
          WHERE c.circle_manager_id = down.id
            AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
            AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
          LIMIT 1
        )
      ) AS rest_name
    FROM public.circle_managers down
    WHERE COALESCE(down.first_order_bonus_claimed, false) = false
      AND (
        EXISTS (
          SELECT 1
          FROM public.circle_restaurant_requests r
          WHERE r.manager_id = down.id
            AND r.status IN ('approved', 'active')
        )
        OR EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.circle_manager_id = down.id
            AND COALESCE(c.route, '') NOT IN ('manager_account', 'pending', 'rejected', 'inactive', 'deactivated', 'deleted')
            AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
        )
      )
  LOOP
    PERFORM public.try_credit_referral_bonus_for_downline(
      v_rec.downline_id,
      v_rec.req_id,
      v_rec.rest_name,
      2000
    );
  END LOOP;
END $$;
