-- Migration: Enforce Strictly Unique, Auto-Incrementing Manager Referral Codes via DB Sequence & Trigger
-- Safe to re-run (idempotent)

-- 1. Create PostgreSQL sequence starting at 1002 (A1002, A1003, A1004, ...)
CREATE SEQUENCE IF NOT EXISTS public.manager_referral_seq
  AS bigint
  INCREMENT BY 1
  MINVALUE 1002
  START WITH 1002;

-- 2. Allow client inserts to omit referral_code so the BEFORE INSERT trigger always owns code assignment
ALTER TABLE IF EXISTS public.circle_managers
  ALTER COLUMN referral_code DROP NOT NULL;

ALTER TABLE IF EXISTS public.circle_managers
  ALTER COLUMN referral_code SET DEFAULT '';

-- 3. Deduplicate any existing duplicate referral_code rows (e.g., duplicate 'A1002' rows) in chronological order
DO $$
DECLARE
  v_max_num bigint := 1001;
  v_num bigint;
  v_new_code text;
  dup_row record;
  r record;
BEGIN
  -- Find current maximum numeric suffix across all existing A<number> codes
  FOR r IN
    SELECT upper(trim(referral_code)) AS code
    FROM public.circle_managers
    WHERE referral_code ~* '^A[0-9]+$'
  LOOP
    v_num := substring(r.code FROM '^A([0-9]+)$')::bigint;
    IF v_num > v_max_num THEN
      v_max_num := v_num;
    END IF;
  END LOOP;

  -- Advance sequence past any existing codes before reassigning duplicates
  PERFORM setval('public.manager_referral_seq', GREATEST(1001, v_max_num), true);

  -- Reassign duplicates (keeping the earliest created_at record per code, excluding Admin System & 1001)
  FOR dup_row IN
    SELECT cm.id, upper(trim(COALESCE(cm.referral_code, ''))) AS old_code
    FROM (
      SELECT
        id,
        referral_code,
        name,
        created_at,
        ROW_NUMBER() OVER (
          PARTITION BY upper(trim(COALESCE(referral_code, '')))
          ORDER BY created_at ASC NULLS LAST, id ASC
        ) AS rn
      FROM public.circle_managers
    ) cm
    WHERE cm.rn > 1
       OR COALESCE(trim(cm.referral_code), '') = ''
    ORDER BY cm.created_at ASC NULLS LAST, cm.id ASC
  LOOP
    LOOP
      v_new_code := 'A' || nextval('public.manager_referral_seq')::text;
      EXIT WHEN NOT EXISTS (
        SELECT 1
        FROM public.circle_managers existing
        WHERE upper(trim(existing.referral_code)) = v_new_code
      );
    END LOOP;

    UPDATE public.circle_managers
    SET referral_code = v_new_code
    WHERE id = dup_row.id;

    -- Keep any direct referrals linked via referred_by_id pointing to the reassigned code
    UPDATE public.circle_managers
    SET referred_by = v_new_code
    WHERE referred_by_id = dup_row.id
      AND COALESCE(trim(referred_by), '') <> v_new_code;
  END LOOP;

  -- Re-sync sequence to GREATEST(1002, max_existing_numeric_code + 1) - 1 (is_called = true -> nextval returns max + 1)
  v_max_num := 1001;
  FOR r IN
    SELECT upper(trim(referral_code)) AS code
    FROM public.circle_managers
    WHERE referral_code ~* '^A[0-9]+$'
  LOOP
    v_num := substring(r.code FROM '^A([0-9]+)$')::bigint;
    IF v_num > v_max_num THEN
      v_max_num := v_num;
    END IF;
  END LOOP;

  PERFORM setval('public.manager_referral_seq', GREATEST(1001, v_max_num), true);
END $$;

-- 4. Enforce case-preserving UNIQUE constraint on public.circle_managers.referral_code
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'circle_managers_referral_code_unique'
      AND conrelid = 'public.circle_managers'::regclass
  ) THEN
    ALTER TABLE public.circle_managers
      ADD CONSTRAINT circle_managers_referral_code_unique UNIQUE (referral_code);
  END IF;
END $$;

-- Also enforce case-insensitive uniqueness via unique index
CREATE UNIQUE INDEX IF NOT EXISTS idx_circle_managers_referral_code_upper_unique
  ON public.circle_managers ((upper(trim(referral_code))));

-- 5. BEFORE INSERT trigger: always assign 'A' || nextval('public.manager_referral_seq')::text (ignoring any client value)
CREATE OR REPLACE FUNCTION public.trg_fn_assign_circle_manager_referral_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_candidate text;
BEGIN
  -- Preserve internal Admin System or root founder 1001 node if ever inserted directly by seed SQL
  IF COALESCE(trim(NEW.name), '') = 'Admin System'
     OR COALESCE(trim(NEW.phone), '') = 'admin_sys_circle'
     OR upper(trim(COALESCE(NEW.referral_code, ''))) = '1001' THEN
    IF COALESCE(trim(NEW.referral_code), '') = '' THEN
      NEW.referral_code := 'A' || nextval('public.manager_referral_seq')::text;
    END IF;
    RETURN NEW;
  END IF;

  -- Always generate the next unique sequential code from manager_referral_seq (ignore any hardcoded/client code)
  LOOP
    v_candidate := 'A' || nextval('public.manager_referral_seq')::text;
    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.circle_managers cm
      WHERE upper(trim(cm.referral_code)) = v_candidate
    );
  END LOOP;

  NEW.referral_code := v_candidate;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_circle_manager_referral_code ON public.circle_managers;
CREATE TRIGGER trg_assign_circle_manager_referral_code
  BEFORE INSERT ON public.circle_managers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_assign_circle_manager_referral_code();
