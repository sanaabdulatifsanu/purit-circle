-- ============================================================================
-- Purit Circle — Safe Fresh-Start Reset Script
-- ============================================================================
-- Purpose:
--   Clears all test/seeded Managers (A1002–A1012, excluding Admin System & A1001/1001),
--   Circle restaurant requests, Circle-only test entries in public.customers,
--   referral/reward transactions, withdrawal claims, notifications, rate history,
--   and sale reward snapshots.
--
-- Strictly Preserves:
--   • Admin account (admin_sys_circle@puritcircle.com / Admin System)
--   • Initial System Manager (referral_code IN ('1001', 'A1001')) if present
--   • Global & product commission settings (circle_product_commissions, circle_settings)
--   • Purit ERP production customers, items, and sales
--
-- How to Run:
--   Paste and run in Supabase Dashboard -> SQL Editor (runs in a single transaction).
-- ============================================================================

BEGIN;

-- 1. Identify Circle-only test customer IDs BEFORE deleting circle_restaurant_requests
CREATE TEMP TABLE tmp_circle_test_customer_ids ON COMMIT DROP AS
SELECT DISTINCT c.id AS customer_id
FROM public.customers c
WHERE (
    c.circle_manager_id IS NOT NULL
    OR COALESCE(c.route, '') = 'manager_account'
    OR COALESCE(c."shopName", '') = '[MANAGER_CREDENTIALS]'
    OR COALESCE(c.gstin, '') LIKE '%MGR:%'
    OR c.id IN (
      SELECT r.customer_id
      FROM public.circle_restaurant_requests r
      WHERE r.customer_id IS NOT NULL
    )
  )
  -- Safety guard: never touch a customer that has non-Circle ERP sales unless its ID is a Circle cust_ ID
  AND (
    c.id LIKE 'cust\_%' ESCAPE '\'
    OR COALESCE(c.route, '') = 'manager_account'
    OR COALESCE(c."shopName", '') = '[MANAGER_CREDENTIALS]'
  );

-- 2. Identify test/seeded Circle manager IDs to delete (strictly preserve Admin & 1001/A1001)
CREATE TEMP TABLE tmp_circle_test_manager_ids ON COMMIT DROP AS
SELECT cm.id AS manager_id
FROM public.circle_managers cm
LEFT JOIN auth.users u ON u.id = cm.id
WHERE COALESCE(lower(trim(cm.name)), '') <> 'admin system'
  AND COALESCE(lower(trim(cm.name)), '') NOT LIKE '%admin system%'
  AND COALESCE(cm.phone, '') <> 'admin_sys_circle'
  AND COALESCE(lower(u.email), '') <> 'admin_sys_circle@puritcircle.com'
  AND upper(trim(COALESCE(cm.referral_code, ''))) NOT IN ('1001', 'A1001', 'ROOT', 'ADMIN');

-- 3. Clear optional snapshot & audit history tables if deployed
DO $$
BEGIN
  IF to_regclass('public.circle_sales_reward_snapshots') IS NOT NULL THEN
    -- Temporarily disable immutability trigger during intentional admin reset
    IF EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'trg_prevent_sale_snapshot_mutation'
        AND tgrelid = 'public.circle_sales_reward_snapshots'::regclass
    ) THEN
      ALTER TABLE public.circle_sales_reward_snapshots DISABLE TRIGGER trg_prevent_sale_snapshot_mutation;
      DELETE FROM public.circle_sales_reward_snapshots;
      ALTER TABLE public.circle_sales_reward_snapshots ENABLE TRIGGER trg_prevent_sale_snapshot_mutation;
    ELSE
      DELETE FROM public.circle_sales_reward_snapshots;
    END IF;
  END IF;

  IF to_regclass('public.circle_restaurant_rate_history') IS NOT NULL THEN
    DELETE FROM public.circle_restaurant_rate_history;
  END IF;

  IF to_regclass('public.circle_reward_claims') IS NOT NULL THEN
    DELETE FROM public.circle_reward_claims;
  END IF;

  IF to_regclass('public.circle_notifications') IS NOT NULL THEN
    DELETE FROM public.circle_notifications;
  END IF;
END $$;

-- 4. Clear Circle wallet / referral bonus transactions
DO $$
BEGIN
  IF to_regclass('public.circle_transactions') IS NOT NULL THEN
    DELETE FROM public.circle_transactions;
  END IF;
END $$;

-- 5. Clear all Circle restaurant onboarding requests
DO $$
BEGIN
  IF to_regclass('public.circle_restaurant_requests') IS NOT NULL THEN
    DELETE FROM public.circle_restaurant_requests;
  END IF;
END $$;

-- 6. Clear ONLY Circle-only test entries in public.customers (never delete Purit ERP production customers)
DELETE FROM public.customers c
WHERE c.id IN (SELECT customer_id FROM tmp_circle_test_customer_ids)
  AND NOT EXISTS (
    SELECT 1
    FROM public.sales s
    WHERE s."customerId" = c.id
  );

-- 7. Clear test/seeded managers from public.circle_managers (Admin System & 1001/A1001 preserved)
DELETE FROM public.circle_managers cm
WHERE cm.id IN (SELECT manager_id FROM tmp_circle_test_manager_ids);

-- 8. Clear corresponding test manager auth accounts so their mobile numbers can sign up fresh
DELETE FROM auth.users u
WHERE u.email LIKE '%@puritcircle.com'
  AND lower(u.email) <> 'admin_sys_circle@puritcircle.com'
  AND u.id NOT IN (SELECT id FROM public.circle_managers);

COMMIT;

-- 9. Post-reset verification summary
SELECT
  (SELECT count(*) FROM public.circle_managers) AS remaining_circle_managers,
  (SELECT count(*) FROM public.circle_restaurant_requests) AS remaining_restaurant_requests,
  (SELECT count(*) FROM public.circle_transactions) AS remaining_circle_transactions,
  (SELECT count(*) FROM public.customers) AS remaining_erp_customers,
  (SELECT count(*) FROM public.sales) AS remaining_erp_sales,
  (
    SELECT count(*)
    FROM auth.users
    WHERE email LIKE '%@puritcircle.com'
  ) AS remaining_circle_auth_users;
