-- Sync customer/restaurant name edits from Purit ERP (public.customers)
-- into Purit Circle (public.circle_restaurant_requests) and expose live name RPC + Realtime.

CREATE OR REPLACE FUNCTION public.sync_circle_request_on_erp_customer_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_row public.customers;
  target_phone text;
  still_active_exists boolean := false;
  erp_name_val text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_row := OLD;
  ELSE
    target_row := NEW;
  END IF;

  IF COALESCE(target_row.route, '') = 'manager_account'
     OR COALESCE(target_row."shopName", '') = '[MANAGER_CREDENTIALS]' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  target_phone := right(regexp_replace(COALESCE(target_row.phone, ''), '\D', '', 'g'), 10);

  IF TG_OP = 'UPDATE' AND public.is_erp_customer_active(target_row) THEN
    erp_name_val := COALESCE(
      NULLIF(trim(to_jsonb(target_row) ->> 'shopName'), ''),
      NULLIF(trim(to_jsonb(target_row) ->> 'shop_name'), ''),
      NULLIF(trim(to_jsonb(target_row) ->> 'name'), '')
    );

    IF erp_name_val IS NOT NULL THEN
      UPDATE public.circle_restaurant_requests r
      SET
        shop_name = erp_name_val,
        name = erp_name_val
      WHERE
        (
          (r.customer_id IS NOT NULL AND r.customer_id = target_row.id)
          OR r.id = target_row.id
          OR (
            COALESCE(trim(r.purity_customer_id), '') <> ''
            AND (
              upper(COALESCE(target_row.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
              OR upper(COALESCE(target_row."orgId", '')) = upper(trim(r.purity_customer_id))
              OR target_row.id = trim(r.purity_customer_id)
            )
          )
          OR (
            length(target_phone) = 10
            AND right(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g'), 10) = target_phone
          )
        );
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR NOT public.is_erp_customer_active(target_row) THEN
    UPDATE public.circle_restaurant_requests r
    SET status = 'deactivated'
    WHERE r.status IN ('approved', 'active')
      AND (
        (r.customer_id IS NOT NULL AND r.customer_id = target_row.id)
        OR r.id = target_row.id
        OR (
          COALESCE(trim(r.purity_customer_id), '') <> ''
          AND (
            upper(COALESCE(target_row.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
            OR upper(COALESCE(target_row."orgId", '')) = upper(trim(r.purity_customer_id))
            OR target_row.id = trim(r.purity_customer_id)
          )
        )
        OR (
          length(target_phone) = 10
          AND right(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g'), 10) = target_phone
        )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.customers c2
        WHERE c2.id <> target_row.id
          AND public.is_erp_customer_active(c2)
          AND COALESCE(c2.route, '') <> 'manager_account'
          AND COALESCE(c2."shopName", '') <> '[MANAGER_CREDENTIALS]'
          AND (
            (r.customer_id IS NOT NULL AND c2.id = r.customer_id)
            OR c2.id = r.id
            OR (
              COALESCE(trim(r.purity_customer_id), '') <> ''
              AND (
                upper(COALESCE(c2.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
                OR upper(COALESCE(c2."orgId", '')) = upper(trim(r.purity_customer_id))
                OR c2.id = trim(r.purity_customer_id)
              )
            )
            OR (
              length(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g')) >= 10
              AND right(regexp_replace(COALESCE(c2.phone, ''), '\D', '', 'g'), 10)
                = right(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g'), 10)
            )
          )
      );
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_erp_customer_names_for_requests(request_ids text[])
RETURNS TABLE (
  request_id text,
  erp_customer_id text,
  erp_name text,
  erp_active boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    r.id AS request_id,
    c.id AS erp_customer_id,
    COALESCE(
      NULLIF(trim(to_jsonb(c) ->> 'shopName'), ''),
      NULLIF(trim(to_jsonb(c) ->> 'shop_name'), ''),
      NULLIF(trim(to_jsonb(c) ->> 'name'), '')
    ) AS erp_name,
    COALESCE(public.is_erp_customer_active(c), false) AS erp_active
  FROM public.circle_restaurant_requests r
  LEFT JOIN LATERAL (
    SELECT c1.*
    FROM public.customers c1
    WHERE COALESCE(c1.route, '') <> 'manager_account'
      AND COALESCE(c1."shopName", '') <> '[MANAGER_CREDENTIALS]'
      AND (
        (r.customer_id IS NOT NULL AND c1.id = r.customer_id)
        OR c1.id = r.id
        OR (
          COALESCE(trim(r.purity_customer_id), '') <> ''
          AND (
            upper(COALESCE(c1.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
            OR upper(COALESCE(c1."orgId", '')) = upper(trim(r.purity_customer_id))
            OR c1.id = trim(r.purity_customer_id)
          )
        )
        OR (
          length(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g')) >= 10
          AND right(regexp_replace(COALESCE(c1.phone, ''), '\D', '', 'g'), 10)
            = right(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g'), 10)
        )
      )
    ORDER BY public.is_erp_customer_active(c1) DESC
    LIMIT 1
  ) c ON true
  WHERE r.id = ANY(request_ids);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_erp_customer_names_for_requests(text[]) TO authenticated;

-- Ensure Realtime emits full UPDATE/DELETE payloads for both tables
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'circle_restaurant_requests'
  ) THEN
    ALTER TABLE public.circle_restaurant_requests REPLICA IDENTITY FULL;
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
         SELECT 1
         FROM pg_publication_tables
         WHERE pubname = 'supabase_realtime'
           AND schemaname = 'public'
           AND tablename = 'circle_restaurant_requests'
       ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.circle_restaurant_requests;
    END IF;
  END IF;
END
$$;
