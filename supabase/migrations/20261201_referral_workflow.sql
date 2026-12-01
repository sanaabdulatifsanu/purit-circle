-- Migration: 3-step Referral Restaurant Notification & Bonus Approval Workflow
-- Adds referrer tracking & bonus credit columns to public.circle_restaurant_requests,
-- updates RLS so referring managers can view & forward downline restaurant requests,
-- and provides an Admin-only SECURITY DEFINER RPC to credit ₹2,000 referral bonuses atomically.

ALTER TABLE IF EXISTS public.circle_restaurant_requests
  ADD COLUMN IF NOT EXISTS referrer_manager_id uuid,
  ADD COLUMN IF NOT EXISTS referrer_manager_name text,
  ADD COLUMN IF NOT EXISTS referrer_referral_code text,
  ADD COLUMN IF NOT EXISTS forwarded_by_referrer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS forwarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS referral_bonus_credited boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS referral_bonus_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_bonus_credited_at timestamptz;

ALTER TABLE IF EXISTS public.circle_managers
  ADD COLUMN IF NOT EXISTS referral_bonus numeric NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_requests_referrer_id
  ON public.circle_restaurant_requests (referrer_manager_id);

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_requests_forwarded
  ON public.circle_restaurant_requests (forwarded_by_referrer);

-- Allow managers to SELECT their own requests AND requests submitted by their referred downline managers
DROP POLICY IF EXISTS "circle_restaurant_requests_select" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_select"
  ON public.circle_restaurant_requests
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = manager_id
    OR auth.uid() = referrer_manager_id
    OR (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR EXISTS (
      SELECT 1
      FROM public.circle_managers down
      JOIN public.circle_managers up
        ON UPPER(TRIM(up.referral_code)) = UPPER(TRIM(down.referred_by))
      WHERE down.id = public.circle_restaurant_requests.manager_id
        AND up.id = auth.uid()
    )
  );

-- Allow referring Manager A to forward pending downline requests to Admin
DROP POLICY IF EXISTS "circle_restaurant_requests_referrer_forward" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_referrer_forward"
  ON public.circle_restaurant_requests
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = referrer_manager_id
    OR EXISTS (
      SELECT 1
      FROM public.circle_managers down
      JOIN public.circle_managers up
        ON UPPER(TRIM(up.referral_code)) = UPPER(TRIM(down.referred_by))
      WHERE down.id = public.circle_restaurant_requests.manager_id
        AND up.id = auth.uid()
    )
  )
  WITH CHECK (
    status = 'pending'
    AND forwarded_by_referrer = true
  );

-- Atomic Admin-only RPC to credit one-time referral bonus to Manager A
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
DECLARE
  v_already_claimed boolean := false;
  v_req_credited boolean := false;
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  IF target_upline_id IS NULL OR bonus_amount IS NULL OR bonus_amount <= 0 THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'invalid_parameters');
  END IF;

  SELECT COALESCE(first_order_bonus_claimed, false)
  INTO v_already_claimed
  FROM public.circle_managers
  WHERE id = target_downline_id;

  SELECT COALESCE(referral_bonus_credited, false)
  INTO v_req_credited
  FROM public.circle_restaurant_requests
  WHERE id = target_request_id;

  IF v_already_claimed OR v_req_credited THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'already_credited');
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

  -- Record ledger entry in public.circle_transactions (best-effort if table exists)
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
      format('₹%s referral bonus credited for %s (referred manager %s)', bonus_amount, COALESCE(restaurant_name, 'Restaurant'), COALESCE(downline_name, 'Manager')),
      target_request_id
    );
  EXCEPTION WHEN undefined_table OR undefined_column THEN
    NULL;
  END;

  -- Mark request as bonus credited
  UPDATE public.circle_restaurant_requests
  SET
    referral_bonus_credited = true,
    referral_bonus_amount = bonus_amount,
    referral_bonus_credited_at = now()
  WHERE id = target_request_id;

  RETURN jsonb_build_object('credited', true, 'amount', bonus_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_credit_referral_bonus(text, uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_credit_referral_bonus(text, uuid, uuid, numeric, text, text) TO authenticated;
