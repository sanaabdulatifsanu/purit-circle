-- Migration: Enable authenticated read access (RLS) & Realtime on public.sales and public.items
-- Purpose: Allow Purit Circle managers to view live sales for their approved restaurants
--          (where public.customers.circle_manager_id = auth.uid()) and resolve item names.

ALTER TABLE IF EXISTS public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.items ENABLE ROW LEVEL SECURITY;

-- Managers can SELECT sales only for their own approved customers (circle_manager_id = auth.uid());
-- Admin system account can SELECT all Circle-attributed sales.
DROP POLICY IF EXISTS "circle_managers_select_own_sales" ON public.sales;
CREATE POLICY "circle_managers_select_own_sales"
  ON public.sales
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() ->> 'email') = 'admin_sys_circle@puritcircle.com'
    OR EXISTS (
      SELECT 1
      FROM public.customers c
      WHERE c.id = public.sales."customerId"
        AND c.circle_manager_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.circle_restaurant_requests r
      WHERE r.manager_id = auth.uid()
        AND r.status = 'approved'
        AND (r.customer_id = public.sales."customerId" OR r.purity_customer_id = public.sales."customerId")
    )
  );

-- Authenticated users (managers & admin) can SELECT product catalog items to resolve item names
DROP POLICY IF EXISTS "circle_authenticated_select_items" ON public.items;
CREATE POLICY "circle_authenticated_select_items"
  ON public.items
  FOR SELECT
  TO authenticated
  USING (true);

-- Enable Supabase Realtime on public.sales so managers receive live INSERT events
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'sales'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sales;
  END IF;
END $$;
