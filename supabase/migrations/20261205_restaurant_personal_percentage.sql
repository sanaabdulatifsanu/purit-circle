-- Migration: Per-restaurant Personal Commission Percentage + Immutable Historical Sales Reward Snapshots
-- Safe to re-run (idempotent)

-- 1. Add nullable personal_percentage and product_percentages columns to restaurant tables (NULL = use global default)
ALTER TABLE IF EXISTS public.circle_restaurant_requests
  ADD COLUMN IF NOT EXISTS personal_percentage numeric,
  ADD COLUMN IF NOT EXISTS product_percentages jsonb,
  ADD COLUMN IF NOT EXISTS personal_percentage_updated_at timestamptz;

ALTER TABLE IF EXISTS public.customers
  ADD COLUMN IF NOT EXISTS personal_percentage numeric,
  ADD COLUMN IF NOT EXISTS product_percentages jsonb;

-- 2. Rate change audit log with effective_from timestamp
CREATE TABLE IF NOT EXISTS public.circle_restaurant_rate_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id text NOT NULL,
  customer_id text,
  previous_percentage numeric,
  new_percentage numeric,
  previous_product_percentages jsonb,
  new_product_percentages jsonb,
  effective_from timestamptz NOT NULL DEFAULT now(),
  changed_by text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE IF EXISTS public.circle_restaurant_rate_history
  ADD COLUMN IF NOT EXISTS previous_product_percentages jsonb,
  ADD COLUMN IF NOT EXISTS new_product_percentages jsonb;

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_rate_history_rest_id
  ON public.circle_restaurant_rate_history (restaurant_id, effective_from DESC);

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_rate_history_cust_id
  ON public.circle_restaurant_rate_history (customer_id, effective_from DESC);

ALTER TABLE public.circle_restaurant_rate_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_authenticated_select_rate_history" ON public.circle_restaurant_rate_history;
CREATE POLICY "circle_authenticated_select_rate_history"
  ON public.circle_restaurant_rate_history
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "circle_admin_insert_rate_history" ON public.circle_restaurant_rate_history;
CREATE POLICY "circle_admin_insert_rate_history"
  ON public.circle_restaurant_rate_history
  FOR INSERT
  TO authenticated
  WITH CHECK ((auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com');

-- 3. Immutable per-sale reward rate snapshots (stores applied commission_percentage & reward_amount at sale time)
CREATE TABLE IF NOT EXISTS public.circle_sales_reward_snapshots (
  sale_id text PRIMARY KEY,
  restaurant_id text,
  customer_id text,
  sale_amount numeric NOT NULL DEFAULT 0,
  commission_percentage numeric NOT NULL,
  reward_amount numeric NOT NULL DEFAULT 0,
  item_snapshots jsonb,
  sale_created_at timestamptz,
  snapshotted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_circle_sales_reward_snapshots_rest
  ON public.circle_sales_reward_snapshots (restaurant_id);

CREATE INDEX IF NOT EXISTS idx_circle_sales_reward_snapshots_cust
  ON public.circle_sales_reward_snapshots (customer_id);

ALTER TABLE public.circle_sales_reward_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_authenticated_select_sale_snapshots" ON public.circle_sales_reward_snapshots;
CREATE POLICY "circle_authenticated_select_sale_snapshots"
  ON public.circle_sales_reward_snapshots
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "circle_authenticated_insert_sale_snapshots" ON public.circle_sales_reward_snapshots;
CREATE POLICY "circle_authenticated_insert_sale_snapshots"
  ON public.circle_sales_reward_snapshots
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

-- Enforce strict immutability: once snapshotted, historical sale rates/rewards cannot be modified or deleted
CREATE OR REPLACE FUNCTION public.prevent_sale_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Historical sales reward snapshots are immutable and cannot be altered';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_sale_snapshot_mutation ON public.circle_sales_reward_snapshots;
CREATE TRIGGER trg_prevent_sale_snapshot_mutation
  BEFORE UPDATE OR DELETE ON public.circle_sales_reward_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_sale_snapshot_mutation();

-- 4. Helper to snapshot a public.sales row at its active rate (used by trigger & Admin pre-edit lock)
CREATE OR REPLACE FUNCTION public.snapshot_single_sale_row(sale_row public.sales)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale_json jsonb := to_jsonb(sale_row);
  v_sale_id text;
  v_customer_id text;
  v_sale_amount numeric := 0;
  v_sale_created_at timestamptz;
  v_request_id text;
  v_personal_pct numeric;
  v_product_pcts jsonb;
  v_default_pct numeric := 10;
  v_applied_pct numeric;
  v_reward_amount numeric := 0;
  v_raw_items jsonb;
  v_item jsonb;
  v_item_snapshots jsonb := '[]'::jsonb;
  v_item_id text;
  v_item_name text;
  v_qty numeric;
  v_unit_price numeric;
  v_line_total numeric;
  v_item_pct numeric;
  v_item_reward numeric;
  v_items_sum numeric := 0;
  v_items_reward_sum numeric := 0;
  v_has_items boolean := false;
BEGIN
  v_sale_id := NULLIF(trim(COALESCE(v_sale_json ->> 'id', '')), '');
  IF v_sale_id IS NULL THEN
    RETURN;
  END IF;

  -- Never overwrite an existing snapshot
  IF EXISTS (SELECT 1 FROM public.circle_sales_reward_snapshots WHERE sale_id = v_sale_id) THEN
    RETURN;
  END IF;

  v_customer_id := NULLIF(trim(COALESCE(v_sale_json ->> 'customerId', v_sale_json ->> 'customer_id', '')), '');
  v_sale_amount := public.extract_sale_amount_numeric(sale_row);

  BEGIN
    v_sale_created_at := COALESCE(
      NULLIF(trim(v_sale_json ->> 'createdAt'), '')::timestamptz,
      NULLIF(trim(v_sale_json ->> 'created_at'), '')::timestamptz,
      now()
    );
  EXCEPTION WHEN OTHERS THEN
    v_sale_created_at := now();
  END;

  -- Resolve restaurant & active personal_percentage / product_percentages
  SELECT r.id, r.personal_percentage, r.product_percentages
  INTO v_request_id, v_personal_pct, v_product_pcts
  FROM public.circle_restaurant_requests r
  WHERE r.customer_id = v_customer_id
     OR r.purity_customer_id = v_customer_id
     OR r.id = v_customer_id
  ORDER BY r.approved_at DESC NULLS LAST, r.created_at DESC
  LIMIT 1;

  IF (v_personal_pct IS NULL OR v_product_pcts IS NULL) AND v_customer_id IS NOT NULL THEN
    SELECT
      COALESCE(v_personal_pct, c.personal_percentage),
      COALESCE(v_product_pcts, c.product_percentages)
    INTO v_personal_pct, v_product_pcts
    FROM public.customers c
    WHERE c.id = v_customer_id
    LIMIT 1;
  END IF;

  IF to_regclass('public.circle_settings') IS NOT NULL THEN
    SELECT COALESCE(NULLIF((to_jsonb(s) ->> 'default_commission_rate'), '')::numeric, 10)
    INTO v_default_pct
    FROM public.circle_settings s
    LIMIT 1;
  END IF;

  v_applied_pct := COALESCE(v_personal_pct, v_default_pct, 10);

  -- Snapshot per-item rates if items array is present
  v_raw_items := COALESCE(
    v_sale_json -> 'items',
    v_sale_json -> 'lineItems',
    v_sale_json -> 'products',
    v_sale_json -> 'orderItems',
    v_sale_json -> 'cart'
  );

  IF jsonb_typeof(v_raw_items) = 'array' AND jsonb_array_length(v_raw_items) > 0 THEN
    v_has_items := true;
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_raw_items)
    LOOP
      v_item_id := COALESCE(NULLIF(trim(v_item ->> 'itemId'), ''), NULLIF(trim(v_item ->> 'productId'), ''), NULLIF(trim(v_item ->> 'id'), ''), '');
      v_item_name := COALESCE(NULLIF(trim(v_item ->> 'productName'), ''), NULLIF(trim(v_item ->> 'itemName'), ''), NULLIF(trim(v_item ->> 'name'), ''), 'Purit Product');
      v_qty := COALESCE(NULLIF(trim(v_item ->> 'quantity'), '')::numeric, NULLIF(trim(v_item ->> 'qty'), '')::numeric, NULLIF(trim(v_item ->> 'unitsSold'), '')::numeric, 1);
      v_unit_price := COALESCE(NULLIF(trim(v_item ->> 'unitPrice'), '')::numeric, NULLIF(trim(v_item ->> 'price'), '')::numeric, NULLIF(trim(v_item ->> 'rate'), '')::numeric, 0);
      v_line_total := COALESCE(NULLIF(trim(v_item ->> 'total'), '')::numeric, NULLIF(trim(v_item ->> 'totalAmount'), '')::numeric, NULLIF(trim(v_item ->> 'amount'), '')::numeric, round(v_qty * v_unit_price));

      -- 1) Check restaurant-specific product percentage (by product_id or case-insensitive name)
      v_item_pct := NULL;
      IF jsonb_typeof(v_product_pcts) = 'object' THEN
        IF v_item_id <> '' AND (v_product_pcts ? v_item_id) THEN
          v_item_pct := NULLIF(trim(v_product_pcts ->> v_item_id), '')::numeric;
        END IF;
        IF v_item_pct IS NULL AND v_item_name <> '' THEN
          SELECT NULLIF(trim(e.value), '')::numeric
          INTO v_item_pct
          FROM jsonb_each_text(v_product_pcts) e
          WHERE lower(trim(e.key)) = lower(trim(v_item_name))
          LIMIT 1;
        END IF;
      END IF;

      -- 2) Fallback to restaurant personal_percentage or global default
      IF v_item_pct IS NULL THEN
        v_item_pct := COALESCE(v_personal_pct, v_default_pct, 10);
      END IF;

      v_item_reward := round(COALESCE(v_line_total, 0) * (v_item_pct / 100.0));
      v_items_sum := v_items_sum + COALESCE(v_line_total, 0);
      v_items_reward_sum := v_items_reward_sum + COALESCE(v_item_reward, 0);

      v_item_snapshots := v_item_snapshots || jsonb_build_object(
        'productId', v_item_id,
        'productName', v_item_name,
        'unitsSold', v_qty,
        'unitPrice', v_unit_price,
        'totalAmount', v_line_total,
        'commissionPercent', v_item_pct,
        'rewardAmount', v_item_reward
      );
    END LOOP;
  END IF;

  IF v_has_items AND v_items_sum > 0 THEN
    v_reward_amount := v_items_reward_sum;
    IF COALESCE(v_sale_amount, 0) = 0 THEN
      v_sale_amount := v_items_sum;
    END IF;
    v_applied_pct := COALESCE(v_personal_pct, round((v_reward_amount / v_items_sum) * 100.0, 2));
  ELSE
    v_reward_amount := round(COALESCE(v_sale_amount, 0) * (v_applied_pct / 100.0));
  END IF;

  INSERT INTO public.circle_sales_reward_snapshots (
    sale_id,
    restaurant_id,
    customer_id,
    sale_amount,
    commission_percentage,
    reward_amount,
    item_snapshots,
    sale_created_at
  ) VALUES (
    v_sale_id,
    COALESCE(v_request_id, v_customer_id),
    v_customer_id,
    COALESCE(v_sale_amount, 0),
    v_applied_pct,
    COALESCE(v_reward_amount, 0),
    CASE WHEN v_has_items THEN v_item_snapshots ELSE NULL END,
    v_sale_created_at
  )
  ON CONFLICT (sale_id) DO NOTHING;
END;
$$;

-- 5. Trigger on public.sales to snapshot active commission_percentage & reward_amount on every new sale
CREATE OR REPLACE FUNCTION public.trg_fn_snapshot_sale_reward_rate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.snapshot_single_sale_row(NEW);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_snapshot_sale_reward_rate ON public.sales;
CREATE TRIGGER trg_snapshot_sale_reward_rate
  AFTER INSERT ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_snapshot_sale_reward_rate();

-- 6. Admin RPC to update a restaurant's personal & product-wise percentages for FUTURE sales only & log rate history
DROP FUNCTION IF EXISTS public.admin_set_restaurant_personal_percentage(text, numeric, text);
CREATE OR REPLACE FUNCTION public.admin_set_restaurant_personal_percentage(
  target_restaurant_id text,
  new_percentage numeric,
  note_text text DEFAULT NULL,
  new_product_percentages jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_pct numeric;
  v_prev_product_pcts jsonb;
  v_customer_id text;
  v_purity_id text;
  v_now timestamptz := now();
  v_sale public.sales%ROWTYPE;
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin_sys_circle@puritcircle.com' THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required';
  END IF;

  IF new_percentage IS NOT NULL AND (new_percentage < 0 OR new_percentage > 100) THEN
    RAISE EXCEPTION 'Commission percentage must be between 0 and 100';
  END IF;

  SELECT r.personal_percentage, r.product_percentages, r.customer_id, r.purity_customer_id
  INTO v_prev_pct, v_prev_product_pcts, v_customer_id, v_purity_id
  FROM public.circle_restaurant_requests r
  WHERE r.id = target_restaurant_id OR r.customer_id = target_restaurant_id
  LIMIT 1;

  IF v_customer_id IS NULL THEN
    SELECT c.personal_percentage, c.product_percentages, c.id
    INTO v_prev_pct, v_prev_product_pcts, v_customer_id
    FROM public.customers c
    WHERE c.id = target_restaurant_id
    LIMIT 1;
  END IF;

  -- Lock snapshots for any existing unsnapshotted sales of this restaurant BEFORE changing its personal/product percentages
  FOR v_sale IN
    SELECT s.*
    FROM public.sales s
    WHERE s."customerId" IN (
      SELECT x FROM unnest(ARRAY[target_restaurant_id, v_customer_id, v_purity_id]) AS x WHERE x IS NOT NULL AND x <> ''
    )
  LOOP
    PERFORM public.snapshot_single_sale_row(v_sale);
  END LOOP;

  -- Update personal_percentage and product_percentages on restaurant records for FUTURE sales only
  UPDATE public.circle_restaurant_requests
  SET
    personal_percentage = new_percentage,
    product_percentages = COALESCE(new_product_percentages, product_percentages),
    personal_percentage_updated_at = v_now
  WHERE id = target_restaurant_id OR customer_id = target_restaurant_id;

  IF v_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET
      personal_percentage = new_percentage,
      product_percentages = COALESCE(new_product_percentages, product_percentages)
    WHERE id = v_customer_id;
  ELSE
    UPDATE public.customers
    SET
      personal_percentage = new_percentage,
      product_percentages = COALESCE(new_product_percentages, product_percentages)
    WHERE id = target_restaurant_id;
  END IF;

  INSERT INTO public.circle_restaurant_rate_history (
    restaurant_id,
    customer_id,
    previous_percentage,
    new_percentage,
    previous_product_percentages,
    new_product_percentages,
    effective_from,
    changed_by,
    note
  ) VALUES (
    target_restaurant_id,
    v_customer_id,
    v_prev_pct,
    new_percentage,
    v_prev_product_pcts,
    COALESCE(new_product_percentages, v_prev_product_pcts),
    v_now,
    auth.jwt() ->> 'email',
    COALESCE(note_text, 'Updated restaurant commission percentages')
  );

  RETURN jsonb_build_object(
    'success', true,
    'previous_percentage', v_prev_pct,
    'new_percentage', new_percentage,
    'previous_product_percentages', v_prev_product_pcts,
    'new_product_percentages', COALESCE(new_product_percentages, v_prev_product_pcts),
    'effective_from', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_restaurant_personal_percentage(text, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_restaurant_personal_percentage(text, numeric, text, jsonb) TO authenticated;

-- 7. RPC for idempotent initial snapshotting of unsnapshotted historical sales (never overwrites existing rows)
CREATE OR REPLACE FUNCTION public.ensure_sale_reward_snapshots(snapshots_json jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
BEGIN
  IF jsonb_typeof(snapshots_json) <> 'array' THEN
    RETURN;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(snapshots_json)
  LOOP
    INSERT INTO public.circle_sales_reward_snapshots (
      sale_id,
      restaurant_id,
      customer_id,
      sale_amount,
      commission_percentage,
      reward_amount,
      item_snapshots,
      sale_created_at
    ) VALUES (
      v_item ->> 'sale_id',
      v_item ->> 'restaurant_id',
      v_item ->> 'customer_id',
      COALESCE((v_item ->> 'sale_amount')::numeric, 0),
      COALESCE((v_item ->> 'commission_percentage')::numeric, 10),
      COALESCE((v_item ->> 'reward_amount')::numeric, 0),
      v_item -> 'item_snapshots',
      COALESCE(NULLIF(v_item ->> 'sale_created_at', '')::timestamptz, now())
    )
    ON CONFLICT (sale_id) DO NOTHING;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_sale_reward_snapshots(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_sale_reward_snapshots(jsonb) TO authenticated;
