-- Migration: Create public.circle_restaurant_requests with Row Level Security (RLS)
-- Purpose: Store manager-submitted restaurant onboarding requests separately from
--          the main Purit ERP public.customers table until approved by Super Admin.

CREATE TABLE IF NOT EXISTS public.circle_restaurant_requests (
  id text PRIMARY KEY,
  name text NOT NULL,
  shop_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  manager_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  owner_name text,
  contact_person text,
  email text,
  address text,
  city text DEFAULT 'Kochi',
  state text DEFAULT 'Kerala',
  pin_code text,
  gst_number text,
  category text DEFAULT 'Casual Dining',
  remarks text,
  manager_name text,
  manager_referral_code text,
  rejection_reason text,
  purity_customer_id text,
  customer_id text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_requests_manager_id
  ON public.circle_restaurant_requests (manager_id);

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_requests_status
  ON public.circle_restaurant_requests (status);

CREATE INDEX IF NOT EXISTS idx_circle_restaurant_requests_created_at
  ON public.circle_restaurant_requests (created_at DESC);

ALTER TABLE public.circle_restaurant_requests ENABLE ROW LEVEL SECURITY;

-- Managers can read their own requests; Admin system account can read all requests
DROP POLICY IF EXISTS "circle_restaurant_requests_select" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_select"
  ON public.circle_restaurant_requests
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = manager_id
    OR (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
  );

-- Managers can submit restaurant requests only for themselves
DROP POLICY IF EXISTS "circle_restaurant_requests_insert" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_insert"
  ON public.circle_restaurant_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = manager_id
    AND status = 'pending'
  );

-- Only Admin system account can approve or reject restaurant requests
DROP POLICY IF EXISTS "circle_restaurant_requests_admin_update" ON public.circle_restaurant_requests;
CREATE POLICY "circle_restaurant_requests_admin_update"
  ON public.circle_restaurant_requests
  FOR UPDATE
  TO authenticated
  USING ((auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com')
  WITH CHECK ((auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com');

-- Enable Supabase Realtime on circle_restaurant_requests (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'circle_restaurant_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.circle_restaurant_requests;
  END IF;
END $$;
