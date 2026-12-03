-- Sync restaurant deletions / deactivations from main Purit ERP (public.customers)
-- into Purit Circle (public.circle_restaurant_requests) as status = 'deactivated'.
-- Safe to re-run (idempotent).

-- 1. Allow 'deactivated' in public.circle_restaurant_requests.status CHECK constraint
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT c.conname
  INTO constraint_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'circle_restaurant_requests'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%status%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.circle_restaurant_requests DROP CONSTRAINT %I', constraint_name);
  END IF;

  ALTER TABLE public.circle_restaurant_requests
    ADD CONSTRAINT circle_restaurant_requests_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'deactivated'));
END
$$;

-- 2. Helper function to determine if a Purit ERP customer row matches a Circle request and is active
CREATE OR REPLACE FUNCTION public.is_erp_customer_active(cust_row public.customers)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  row_json jsonb := to_jsonb(cust_row);
  route_val text := lower(trim(COALESCE(row_json ->> 'route', '')));
  status_val text := lower(trim(COALESCE(row_json ->> 'status', '')));
  is_active_val text := lower(trim(COALESCE(row_json ->> 'is_active', row_json ->> 'isActive', row_json ->> 'active', '')));
  deleted_at_val text := trim(COALESCE(row_json ->> 'deleted_at', row_json ->> 'deletedAt', ''));
  is_deleted_val text := lower(trim(COALESCE(row_json ->> 'is_deleted', row_json ->> 'isDeleted', '')));
BEGIN
  IF route_val IN ('rejected', 'inactive', 'deactivated', 'deleted') THEN
    RETURN false;
  END IF;

  IF status_val IN ('inactive', 'deactivated', 'deleted') THEN
    RETURN false;
  END IF;

  IF is_active_val = 'false' THEN
    RETURN false;
  END IF;

  IF deleted_at_val <> '' OR is_deleted_val = 'true' THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

-- 3. Backfill any currently approved/mapped Circle requests whose Purit ERP customer was deleted or deactivated
UPDATE public.circle_restaurant_requests r
SET status = 'deactivated'
WHERE r.status IN ('approved', 'active')
  AND NOT EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE public.is_erp_customer_active(c)
      AND COALESCE(c.route, '') <> 'manager_account'
      AND COALESCE(c."shopName", '') <> '[MANAGER_CREDENTIALS]'
      AND (
        (r.customer_id IS NOT NULL AND c.id = r.customer_id)
        OR c.id = r.id
        OR (
          COALESCE(trim(r.purity_customer_id), '') <> ''
          AND (
            upper(COALESCE(c.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
            OR upper(COALESCE(c."orgId", '')) = upper(trim(r.purity_customer_id))
            OR c.id = trim(r.purity_customer_id)
          )
        )
        OR (
          length(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g')) >= 10
          AND right(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g'), 10)
            = right(regexp_replace(COALESCE(r.phone, ''), '\D', '', 'g'), 10)
        )
      )
  );

-- 4. Trigger on public.customers to immediately mark matching Circle requests 'deactivated' on DELETE or deactivation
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

  IF TG_OP = 'DELETE' OR NOT public.is_erp_customer_active(target_row) THEN
    -- Mark matching approved requests deactivated if no other active ERP record exists for them
    UPDATE public.circle_restaurant_requests r
    SET status = 'deactivated'
    WHERE r.status IN ('approved', 'active')
      AND (
        r.customer_id = target_row.id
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
          AND (
            c2.id = r.customer_id
            OR (
              COALESCE(trim(r.purity_customer_id), '') <> ''
              AND upper(COALESCE(c2.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
            )
          )
      );
  ELSE
    -- If customer is restored/active again in Purit ERP, restore matching deactivated Circle request
    UPDATE public.circle_restaurant_requests r
    SET status = 'approved'
    WHERE r.status = 'deactivated'
      AND (
        r.customer_id = target_row.id
        OR r.id = target_row.id
        OR (
          COALESCE(trim(r.purity_customer_id), '') <> ''
          AND (
            upper(COALESCE(target_row.gstin, '')) LIKE '%' || upper(trim(r.purity_customer_id)) || '%'
            OR upper(COALESCE(target_row."orgId", '')) = upper(trim(r.purity_customer_id))
            OR target_row.id = trim(r.purity_customer_id)
          )
        )
      );
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_circle_request_on_erp_customer_change ON public.customers;
CREATE TRIGGER trg_sync_circle_request_on_erp_customer_change
  AFTER DELETE OR UPDATE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_circle_request_on_erp_customer_change();

-- 5. SECURITY DEFINER RPC so managers/admin can cross-check live Purit ERP customer presence reliably
CREATE OR REPLACE FUNCTION public.get_erp_active_customers_for_requests(request_ids text[])
RETURNS TABLE (
  request_id text,
  erp_customer_id text,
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

GRANT EXECUTE ON FUNCTION public.get_erp_active_customers_for_requests(text[]) TO authenticated;

-- 6. Ensure public.customers sends full DELETE payloads over Supabase Realtime
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'customers'
  ) THEN
    ALTER TABLE public.customers REPLICA IDENTITY FULL;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'customers'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.customers;
    END IF;
  END IF;
END
$$;
