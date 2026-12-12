/*
  HR: recruitment/onboarding security and default leave types

  1. Recruitment and onboarding tables (candidates, vacancies, requisitions,
     interviews, job offers, onboarding tasks) were readable and editable by
     anyone in the company. They now require the matching HR permission.
     Onboarding tasks can also be seen by the employee they belong to and by
     the employee responsible for them.
  2. Default leave types are created by the database when a company is
     created (and once for existing companies with none), instead of by
     whichever user happens to open the Leave page first.
*/

-- 1. Recruitment and onboarding row level security ------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_requisitions', 'vacancies', 'candidates', 'interviews', 'job_offers'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Users can view own company data" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Users can insert own company data" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Users can update own company data" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Users can delete own company data" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authorized', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_authorized', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_authorized', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_authorized', t);

    EXECUTE format($f$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
      USING (company_id = public.user_company_id()
        AND (public.app_has_permission('hr.recruitment', 'view') OR public.app_has_permission('hr.recruitment', 'manage')))$f$,
      t || '_select_authorized', t);
    EXECUTE format($f$CREATE POLICY %I ON public.%I FOR INSERT TO authenticated
      WITH CHECK (company_id = public.user_company_id() AND public.app_has_permission('hr.recruitment', 'manage'))$f$,
      t || '_insert_authorized', t);
    EXECUTE format($f$CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated
      USING (company_id = public.user_company_id() AND public.app_has_permission('hr.recruitment', 'manage'))
      WITH CHECK (company_id = public.user_company_id())$f$,
      t || '_update_authorized', t);
    EXECUTE format($f$CREATE POLICY %I ON public.%I FOR DELETE TO authenticated
      USING (company_id = public.user_company_id() AND public.app_has_permission('hr.recruitment', 'manage'))$f$,
      t || '_delete_authorized', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Users can view own company data" ON public.onboarding_tasks;
DROP POLICY IF EXISTS "Users can insert own company data" ON public.onboarding_tasks;
DROP POLICY IF EXISTS "Users can update own company data" ON public.onboarding_tasks;
DROP POLICY IF EXISTS "Users can delete own company data" ON public.onboarding_tasks;
DROP POLICY IF EXISTS onboarding_tasks_select_authorized ON public.onboarding_tasks;
DROP POLICY IF EXISTS onboarding_tasks_insert_authorized ON public.onboarding_tasks;
DROP POLICY IF EXISTS onboarding_tasks_update_authorized ON public.onboarding_tasks;
DROP POLICY IF EXISTS onboarding_tasks_delete_authorized ON public.onboarding_tasks;

CREATE POLICY onboarding_tasks_select_authorized ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (
    company_id = public.user_company_id()
    AND (
      public.app_has_permission('hr.onboarding', 'view')
      OR public.app_has_permission('hr.onboarding', 'manage')
      OR public.app_has_permission('hr.recruitment', 'manage')
      OR EXISTS (
        SELECT 1 FROM public.employees e
        WHERE e.user_id = auth.uid()
          AND e.company_id = onboarding_tasks.company_id
          AND e.id IN (onboarding_tasks.employee_id, onboarding_tasks.responsible_employee_id)
      )
    )
  );
CREATE POLICY onboarding_tasks_insert_authorized ON public.onboarding_tasks
  FOR INSERT TO authenticated
  WITH CHECK (
    company_id = public.user_company_id()
    AND (public.app_has_permission('hr.onboarding', 'manage') OR public.app_has_permission('hr.recruitment', 'manage'))
  );
CREATE POLICY onboarding_tasks_update_authorized ON public.onboarding_tasks
  FOR UPDATE TO authenticated
  USING (
    company_id = public.user_company_id()
    AND (
      public.app_has_permission('hr.onboarding', 'manage')
      OR public.app_has_permission('hr.recruitment', 'manage')
      OR EXISTS (
        SELECT 1 FROM public.employees e
        WHERE e.user_id = auth.uid()
          AND e.company_id = onboarding_tasks.company_id
          AND e.id = onboarding_tasks.responsible_employee_id
      )
    )
  )
  WITH CHECK (company_id = public.user_company_id());
CREATE POLICY onboarding_tasks_delete_authorized ON public.onboarding_tasks
  FOR DELETE TO authenticated
  USING (
    company_id = public.user_company_id()
    AND (public.app_has_permission('hr.onboarding', 'manage') OR public.app_has_permission('hr.recruitment', 'manage'))
  );

-- 2. Default leave types ---------------------------------------------------

CREATE OR REPLACE FUNCTION public.seed_default_leave_types(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.leave_types (company_id, name, code, days_per_year, color)
  SELECT p_company_id, v.name, v.code, v.days, v.color
  FROM (VALUES
    ('Annual Leave', 'AL', 20, '#3B82F6'),
    ('Sick Leave', 'SL', 10, '#EF4444'),
    ('Personal Leave', 'PL', 5, '#8B5CF6'),
    ('Maternity Leave', 'ML', 90, '#F59E0B')
  ) AS v(name, code, days, color)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.leave_types lt WHERE lt.company_id = p_company_id AND lt.code = v.code
  );
END;
$$;
REVOKE ALL ON FUNCTION public.seed_default_leave_types(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seed_default_leave_types(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.seed_leave_types_for_new_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.seed_default_leave_types(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seed_leave_types_on_company_insert ON public.companies;
CREATE TRIGGER seed_leave_types_on_company_insert
  AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.seed_leave_types_for_new_company();

-- Existing companies that have no leave types yet.
SELECT public.seed_default_leave_types(c.id)
FROM public.companies c
WHERE NOT EXISTS (SELECT 1 FROM public.leave_types lt WHERE lt.company_id = c.id);

-- Prevent duplicate codes per company from now on (only if none exist already).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leave_types
    WHERE code IS NOT NULL
    GROUP BY company_id, code HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_leave_types_company_code
      ON public.leave_types(company_id, code) WHERE code IS NOT NULL;
  END IF;
END $$;
