-- Migration: Clean up any self-targeted "Referred Manager Added a Restaurant" notifications
-- and guard circle_restaurant_requests against self-referral attribution.
-- Safe to re-run (idempotent)

DO $$
BEGIN
  -- 1. Repair any self-targeted referrer_manager_id on circle_restaurant_requests if present
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'circle_restaurant_requests'
      AND column_name = 'referrer_manager_id'
  ) THEN
    EXECUTE $q$
      UPDATE public.circle_restaurant_requests
      SET
        referrer_manager_id = NULL,
        referrer_manager_name = NULL,
        referrer_referral_code = NULL
      WHERE referrer_manager_id IS NOT NULL
        AND referrer_manager_id = manager_id
    $q$;
  END IF;

  -- 2. Delete any self-targeted "Referred Manager Added a Restaurant" rows in public.circle_notifications
  IF to_regclass('public.circle_notifications') IS NOT NULL THEN
    DELETE FROM public.circle_notifications cn
    WHERE cn.title = 'Referred Manager Added a Restaurant'
      AND (
        (
          COALESCE(to_jsonb(cn) ->> 'recipient_id', to_jsonb(cn) ->> 'manager_id') IS NOT NULL
          AND COALESCE(to_jsonb(cn) ->> 'downline_manager_id', '') <> ''
          AND COALESCE(to_jsonb(cn) ->> 'recipient_id', to_jsonb(cn) ->> 'manager_id') = (to_jsonb(cn) ->> 'downline_manager_id')
        )
        OR EXISTS (
          SELECT 1
          FROM public.circle_restaurant_requests r
          WHERE r.id = (to_jsonb(cn) ->> 'restaurant_id')
            AND r.manager_id::text = COALESCE(to_jsonb(cn) ->> 'recipient_id', to_jsonb(cn) ->> 'manager_id')
        )
      );
  END IF;

  -- 3. Delete any self-targeted rows in public.notifications if present
  IF to_regclass('public.notifications') IS NOT NULL THEN
    DELETE FROM public.notifications n
    WHERE n.title = 'Referred Manager Added a Restaurant'
      AND (
        (
          COALESCE(to_jsonb(n) ->> 'recipient_id', to_jsonb(n) ->> 'manager_id') IS NOT NULL
          AND COALESCE(to_jsonb(n) ->> 'downline_manager_id', '') <> ''
          AND COALESCE(to_jsonb(n) ->> 'recipient_id', to_jsonb(n) ->> 'manager_id') = (to_jsonb(n) ->> 'downline_manager_id')
        )
        OR EXISTS (
          SELECT 1
          FROM public.circle_restaurant_requests r
          WHERE r.id = (to_jsonb(n) ->> 'restaurant_id')
            AND r.manager_id::text = COALESCE(to_jsonb(n) ->> 'recipient_id', to_jsonb(n) ->> 'manager_id')
        )
      );
  END IF;
END $$;
