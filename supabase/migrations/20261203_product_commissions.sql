-- Migration: Product-Wise Commission Percentage Management
-- Creates public.circle_product_commissions with RLS policies, realtime publication,
-- and safe initial seeding from Purit ERP's public.items catalog.

CREATE TABLE IF NOT EXISTS public.circle_product_commissions (
  id text PRIMARY KEY,
  product_id text UNIQUE,
  product_name text NOT NULL,
  sku text,
  category text,
  unit_price numeric NOT NULL DEFAULT 0,
  commission_percent numeric NOT NULL DEFAULT 10,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_circle_product_commissions_product_id
  ON public.circle_product_commissions (product_id);

CREATE INDEX IF NOT EXISTS idx_circle_product_commissions_product_name
  ON public.circle_product_commissions (lower(product_name));

ALTER TABLE public.circle_product_commissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "circle_authenticated_select_product_commissions"
  ON public.circle_product_commissions;

CREATE POLICY "circle_authenticated_select_product_commissions"
  ON public.circle_product_commissions
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "circle_admin_manage_product_commissions"
  ON public.circle_product_commissions;

CREATE POLICY "circle_admin_manage_product_commissions"
  ON public.circle_product_commissions
  FOR ALL
  TO authenticated
  USING ((auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com')
  WITH CHECK ((auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'circle_product_commissions'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.circle_product_commissions;
  END IF;
END $$;

-- Best-effort seed from live Purit ERP public.items catalog (preserves any existing rules)
DO $$
DECLARE
  default_rate numeric := 10;
BEGIN
  IF to_regclass('public.circle_settings') IS NOT NULL THEN
    SELECT COALESCE(
      NULLIF((to_jsonb(s) ->> 'default_commission_rate'), '')::numeric,
      10
    )
    INTO default_rate
    FROM public.circle_settings s
    LIMIT 1;
  END IF;

  IF to_regclass('public.items') IS NOT NULL THEN
    INSERT INTO public.circle_product_commissions (
      id,
      product_id,
      product_name,
      sku,
      category,
      unit_price,
      commission_percent,
      is_active
    )
    SELECT
      'pcomm_' || COALESCE(NULLIF(to_jsonb(i) ->> 'id', ''), md5(to_jsonb(i)::text)),
      NULLIF(to_jsonb(i) ->> 'id', ''),
      COALESCE(
        NULLIF(to_jsonb(i) ->> 'name', ''),
        NULLIF(to_jsonb(i) ->> 'itemName', ''),
        NULLIF(to_jsonb(i) ->> 'item_name', ''),
        NULLIF(to_jsonb(i) ->> 'title', ''),
        'Purit Product'
      ),
      COALESCE(
        NULLIF(to_jsonb(i) ->> 'sku', ''),
        NULLIF(to_jsonb(i) ->> 'itemCode', ''),
        NULLIF(to_jsonb(i) ->> 'item_code', ''),
        NULLIF(to_jsonb(i) ->> 'code', '')
      ),
      COALESCE(
        NULLIF(to_jsonb(i) ->> 'category', ''),
        NULLIF(to_jsonb(i) ->> 'itemCategory', ''),
        'Hygiene Supplies'
      ),
      COALESCE(
        NULLIF(to_jsonb(i) ->> 'price', '')::numeric,
        NULLIF(to_jsonb(i) ->> 'sellingPrice', '')::numeric,
        NULLIF(to_jsonb(i) ->> 'selling_price', '')::numeric,
        NULLIF(to_jsonb(i) ->> 'rate', '')::numeric,
        0
      ),
      COALESCE(default_rate, 10),
      true
    FROM public.items i
    WHERE COALESCE(
      NULLIF(to_jsonb(i) ->> 'name', ''),
      NULLIF(to_jsonb(i) ->> 'itemName', ''),
      NULLIF(to_jsonb(i) ->> 'item_name', ''),
      NULLIF(to_jsonb(i) ->> 'title', '')
    ) IS NOT NULL
    ON CONFLICT (product_id) DO NOTHING;
  END IF;
END $$;
