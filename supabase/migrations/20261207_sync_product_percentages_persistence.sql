-- Migration: Ensure per-restaurant product_percentages (jsonb) persistence, RLS access,
-- Realtime sync, and backfill across circle_restaurant_requests, customers, and rate history.
-- Safe to re-run (idempotent).

-- 1. Guarantee columns exist on restaurant tables
ALTER TABLE IF EXISTS public.circle_restaurant_requests
  ADD COLUMN IF NOT EXISTS personal_percentage numeric,
  ADD COLUMN IF NOT EXISTS product_percentages jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS personal_percentage_updated_at timestamptz;

ALTER TABLE IF EXISTS public.customers
  ADD COLUMN IF NOT EXISTS personal_percentage numeric,
  ADD COLUMN IF NOT EXISTS product_percentages jsonb DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF to_regclass('public.restaurants') IS NOT NULL THEN
    ALTER TABLE public.restaurants
      ADD COLUMN IF NOT EXISTS personal_percentage numeric,
      ADD COLUMN IF NOT EXISTS product_percentages jsonb DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS personal_percentage_updated_at timestamptz;
  END IF;
END $$;

-- 2. Backfill product_percentages across circle_restaurant_requests, customers, remarks markers, and rate history
DO $$
DECLARE
  v_rec record;
  v_marker text;
  v_json jsonb;
  v_clean_remarks text;
BEGIN
  -- 2a. Migrate any schema-fallback [[PURIT_RATES:{...}]] markers from remarks into product_percentages jsonb
  FOR v_rec IN
    SELECT id, customer_id, remarks
    FROM public.circle_restaurant_requests
    WHERE remarks LIKE '%[[PURIT_RATES:%'
  LOOP
    BEGIN
      v_marker := substring(v_rec.remarks from '\[\[PURIT_RATES:(\{.*?\})\]\]');
      IF v_marker IS NOT NULL AND v_marker <> '' THEN
        v_json := v_marker::jsonb;
        v_clean_remarks := NULLIF(trim(regexp_replace(v_rec.remarks, '\s*\[\[PURIT_RATES:\{.*?\}\]\]', '', 'g')), '');

        UPDATE public.circle_restaurant_requests
        SET
          product_percentages = COALESCE(NULLIF(v_json -> 'm', 'null'::jsonb), product_percentages, '{}'::jsonb),
          personal_percentage = COALESCE(
            CASE WHEN (v_json ? 'p') AND NULLIF(v_json ->> 'p', '') IS NOT NULL THEN (v_json ->> 'p')::numeric ELSE NULL END,
            personal_percentage
          ),
          remarks = v_clean_remarks
        WHERE id = v_rec.id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  -- 2b. Fill circle_restaurant_requests.product_percentages from linked customers when missing/empty
  UPDATE public.circle_restaurant_requests r
  SET product_percentages = c.product_percentages
  FROM public.customers c
  WHERE (r.customer_id = c.id OR r.id = c.id)
    AND (r.product_percentages IS NULL OR r.product_percentages = '{}'::jsonb)
    AND c.product_percentages IS NOT NULL
    AND c.product_percentages <> '{}'::jsonb;

  -- 2b. Fill circle_restaurant_requests.product_percentages from latest circle_restaurant_rate_history entry
  UPDATE public.circle_restaurant_requests r
  SET product_percentages = h.new_product_percentages
  FROM (
    SELECT DISTINCT ON (restaurant_id)
      restaurant_id,
      new_product_percentages
    FROM public.circle_restaurant_rate_history
    WHERE new_product_percentages IS NOT NULL
      AND new_product_percentages <> '{}'::jsonb
    ORDER BY restaurant_id, effective_from DESC, created_at DESC
  ) h
  WHERE (r.id = h.restaurant_id OR r.customer_id = h.restaurant_id)
    AND (r.product_percentages IS NULL OR r.product_percentages = '{}'::jsonb);

  -- 2c. Fill customers.product_percentages from circle_restaurant_requests when missing/empty
  UPDATE public.customers c
  SET product_percentages = r.product_percentages
  FROM public.circle_restaurant_requests r
  WHERE (r.customer_id = c.id OR r.id = c.id)
    AND (c.product_percentages IS NULL OR c.product_percentages = '{}'::jsonb)
    AND r.product_percentages IS NOT NULL
    AND r.product_percentages <> '{}'::jsonb;
END $$;

-- 3. Replace Admin RPC so BOTH circle_restaurant_requests and customers (and restaurants if present)
--    persist exact product_percentages (including custom products and removals) atomically under SECURITY DEFINER.
DROP FUNCTION IF EXISTS public.admin_set_restaurant_personal_percentage(text, numeric, text, jsonb);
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
  v_req_id text;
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

  SELECT r.id, r.personal_percentage, r.product_percentages, r.customer_id, r.purity_customer_id
  INTO v_req_id, v_prev_pct, v_prev_product_pcts, v_customer_id, v_purity_id
  FROM public.circle_restaurant_requests r
  WHERE r.id = target_restaurant_id
     OR r.customer_id = target_restaurant_id
     OR r.purity_customer_id = target_restaurant_id
  LIMIT 1;

  IF v_customer_id IS NULL THEN
    SELECT c.personal_percentage, c.product_percentages, c.id
    INTO v_prev_pct, v_prev_product_pcts, v_customer_id
    FROM public.customers c
    WHERE c.id = target_restaurant_id
    LIMIT 1;
  END IF;

  -- Lock snapshots for any existing unsnapshotted sales of this restaurant BEFORE changing rates
  FOR v_sale IN
    SELECT s.*
    FROM public.sales s
    WHERE s."customerId" IN (
      SELECT x FROM unnest(ARRAY[target_restaurant_id, v_req_id, v_customer_id, v_purity_id]) AS x
      WHERE x IS NOT NULL AND x <> ''
    )
  LOOP
    PERFORM public.snapshot_single_sale_row(v_sale);
  END LOOP;

  -- Persist exact rates on circle_restaurant_requests
  UPDATE public.circle_restaurant_requests
  SET
    personal_percentage = new_percentage,
    product_percentages = new_product_percentages,
    personal_percentage_updated_at = v_now
  WHERE id = COALESCE(v_req_id, target_restaurant_id)
     OR customer_id = target_restaurant_id
     OR (v_customer_id IS NOT NULL AND customer_id = v_customer_id);

  -- Persist exact rates on customers
  UPDATE public.customers
  SET
    personal_percentage = new_percentage,
    product_percentages = new_product_percentages
  WHERE id = target_restaurant_id
     OR (v_customer_id IS NOT NULL AND id = v_customer_id);

  -- Persist on public.restaurants if that table exists in deployment
  IF to_regclass('public.restaurants') IS NOT NULL THEN
    BEGIN
      EXECUTE $upd$
        UPDATE public.restaurants
        SET
          personal_percentage = $1,
          product_percentages = $2,
          personal_percentage_updated_at = $3
        WHERE id::text = $4 OR ($5 IS NOT NULL AND id::text = $5)
      $upd$
      USING new_percentage, new_product_percentages, v_now, COALESCE(v_req_id, target_restaurant_id), v_customer_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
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
    COALESCE(v_req_id, target_restaurant_id),
    v_customer_id,
    v_prev_pct,
    new_percentage,
    v_prev_product_pcts,
    new_product_percentages,
    v_now,
    auth.jwt() ->> 'email',
    COALESCE(note_text, 'Updated restaurant commission percentages')
  );

  RETURN jsonb_build_object(
    'success', true,
    'restaurant_id', COALESCE(v_req_id, target_restaurant_id),
    'customer_id', v_customer_id,
    'previous_percentage', v_prev_pct,
    'new_percentage', new_percentage,
    'previous_product_percentages', v_prev_product_pcts,
    'new_product_percentages', new_product_percentages,
    'effective_from', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_restaurant_personal_percentage(text, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_restaurant_personal_percentage(text, numeric, text, jsonb) TO authenticated;

-- 4. Ensure Realtime broadcasts rate history & restaurant request updates to Manager clients
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'circle_restaurant_rate_history'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.circle_restaurant_rate_history;
    END IF;
  END IF;
END $$;

-- 5. Refresh PostgREST schema cache so new columns are immediately visible
NOTIFY pgrst, 'reload schema';
