/*
  Payroll runs workflow

  - Adds approve permission for payroll (view/manage already exist).
  - Replaces company-wide RLS on payroll tables with permission-based RLS, so
    only users with hr.payroll view/manage/approve can see salary data.
  - Database computes gross, net and run totals (the client cannot set them).
  - Run lifecycle: draft -> approved -> paid. Only draft runs can be edited.
  - The person who created a run cannot approve it (Super Admin excepted).
*/

ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

ALTER TABLE public.payroll_items
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.payroll_runs DROP CONSTRAINT IF EXISTS payroll_runs_status_check;
ALTER TABLE public.payroll_runs
  ADD CONSTRAINT payroll_runs_status_check CHECK (status IN ('draft', 'approved', 'paid'));

ALTER TABLE public.payroll_runs DROP CONSTRAINT IF EXISTS payroll_runs_period_check;
ALTER TABLE public.payroll_runs
  ADD CONSTRAINT payroll_runs_period_check CHECK (period_end >= period_start);

ALTER TABLE public.payroll_items DROP CONSTRAINT IF EXISTS payroll_items_amounts_check;
ALTER TABLE public.payroll_items
  ADD CONSTRAINT payroll_items_amounts_check CHECK (
    COALESCE(basic_salary, 0) >= 0 AND COALESCE(allowances, 0) >= 0
    AND COALESCE(bonuses, 0) >= 0 AND COALESCE(deductions, 0) >= 0
    AND COALESCE(tax, 0) >= 0
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_items_run_employee
  ON public.payroll_items(payroll_run_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_payroll_items_run ON public.payroll_items(payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_company_period
  ON public.payroll_runs(company_id, period_end DESC);

-- Permissions -------------------------------------------------------------

INSERT INTO public.permissions (resource, action, description)
VALUES
  ('hr.payroll', 'view', 'View payroll'),
  ('hr.payroll', 'manage', 'Create and edit draft payroll runs'),
  ('hr.payroll', 'approve', 'Approve payroll runs and mark them as paid')
ON CONFLICT (resource, action) DO NOTHING;

-- HR Manager prepares payroll. Approval is deliberately NOT granted here:
-- assign hr.payroll.approve to a different role (e.g. Finance Manager).
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON p.resource = 'hr.payroll' AND p.action IN ('view', 'manage')
WHERE r.name = 'HR Manager'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Row level security ------------------------------------------------------

DROP POLICY IF EXISTS "company_select_payroll_runs" ON public.payroll_runs;
DROP POLICY IF EXISTS "company_insert_payroll_runs" ON public.payroll_runs;
DROP POLICY IF EXISTS "company_update_payroll_runs" ON public.payroll_runs;
DROP POLICY IF EXISTS "company_delete_payroll_runs" ON public.payroll_runs;
DROP POLICY IF EXISTS "company_select_payroll_items" ON public.payroll_items;
DROP POLICY IF EXISTS "company_insert_payroll_items" ON public.payroll_items;
DROP POLICY IF EXISTS "company_update_payroll_items" ON public.payroll_items;
DROP POLICY IF EXISTS "company_delete_payroll_items" ON public.payroll_items;
DROP POLICY IF EXISTS payroll_runs_select ON public.payroll_runs;
DROP POLICY IF EXISTS payroll_runs_insert ON public.payroll_runs;
DROP POLICY IF EXISTS payroll_runs_update ON public.payroll_runs;
DROP POLICY IF EXISTS payroll_runs_delete ON public.payroll_runs;
DROP POLICY IF EXISTS payroll_items_select ON public.payroll_items;
DROP POLICY IF EXISTS payroll_items_insert ON public.payroll_items;
DROP POLICY IF EXISTS payroll_items_update ON public.payroll_items;
DROP POLICY IF EXISTS payroll_items_delete ON public.payroll_items;

CREATE POLICY payroll_runs_select ON public.payroll_runs FOR SELECT TO authenticated
USING (
  company_id = public.user_company_id()
  AND (public.app_has_permission('hr.payroll', 'view')
    OR public.app_has_permission('hr.payroll', 'manage')
    OR public.app_has_permission('hr.payroll', 'approve'))
);
CREATE POLICY payroll_runs_insert ON public.payroll_runs FOR INSERT TO authenticated
WITH CHECK (company_id = public.user_company_id() AND public.app_has_permission('hr.payroll', 'manage'));
CREATE POLICY payroll_runs_update ON public.payroll_runs FOR UPDATE TO authenticated
USING (
  company_id = public.user_company_id()
  AND (public.app_has_permission('hr.payroll', 'manage') OR public.app_has_permission('hr.payroll', 'approve'))
)
WITH CHECK (company_id = public.user_company_id());
CREATE POLICY payroll_runs_delete ON public.payroll_runs FOR DELETE TO authenticated
USING (company_id = public.user_company_id() AND public.app_has_permission('hr.payroll', 'manage'));

CREATE POLICY payroll_items_select ON public.payroll_items FOR SELECT TO authenticated
USING (
  company_id = public.user_company_id()
  AND (public.app_has_permission('hr.payroll', 'view')
    OR public.app_has_permission('hr.payroll', 'manage')
    OR public.app_has_permission('hr.payroll', 'approve'))
);
CREATE POLICY payroll_items_insert ON public.payroll_items FOR INSERT TO authenticated
WITH CHECK (company_id = public.user_company_id() AND public.app_has_permission('hr.payroll', 'manage'));
CREATE POLICY payroll_items_update ON public.payroll_items FOR UPDATE TO authenticated
USING (company_id = public.user_company_id() AND public.app_has_permission('hr.payroll', 'manage'))
WITH CHECK (company_id = public.user_company_id());
CREATE POLICY payroll_items_delete ON public.payroll_items FOR DELETE TO authenticated
USING (company_id = public.user_company_id() AND public.app_has_permission('hr.payroll', 'manage'));

-- Workflow guards ---------------------------------------------------------
-- pg_trigger_depth() = 1 means the change came straight from a client
-- statement; deeper means it came from another trigger below, which is
-- allowed to update totals and item status.

CREATE OR REPLACE FUNCTION public.guard_payroll_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() = 1 AND OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Only draft payroll runs can be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'draft';
    NEW.total_gross := 0;
    NEW.total_deductions := 0;
    NEW.total_net := 0;
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
    NEW.paid_at := NULL;
    IF auth.uid() IS NOT NULL THEN NEW.created_by := auth.uid(); END IF;
    RETURN NEW;
  END IF;

  -- UPDATE issued by another trigger (totals recalculation, status cascade)
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Payroll run ownership cannot be changed';
  END IF;

  -- Totals are always calculated from the items, never set by the client.
  NEW.total_gross := OLD.total_gross;
  NEW.total_deductions := OLD.total_deductions;
  NEW.total_net := OLD.total_net;
  NEW.approved_by := OLD.approved_by;
  NEW.approved_at := OLD.approved_at;
  NEW.paid_at := OLD.paid_at;

  IF NEW.status = OLD.status THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'A % payroll run can no longer be edited', OLD.status;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'approved' THEN
    IF auth.uid() IS NOT NULL THEN
      IF NOT public.app_has_permission('hr.payroll', 'approve') THEN
        RAISE EXCEPTION 'You do not have permission to approve payroll';
      END IF;
      IF auth.uid() = OLD.created_by AND NOT public.app_is_super_admin() THEN
        RAISE EXCEPTION 'A payroll run must be approved by someone other than the person who created it';
      END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.payroll_items WHERE payroll_run_id = OLD.id) THEN
      RAISE EXCEPTION 'A payroll run with no employees cannot be approved';
    END IF;
    NEW.approved_by := auth.uid();
    NEW.approved_at := now();
  ELSIF OLD.status = 'approved' AND NEW.status = 'paid' THEN
    IF auth.uid() IS NOT NULL AND NOT public.app_has_permission('hr.payroll', 'approve') THEN
      RAISE EXCEPTION 'You do not have permission to mark payroll as paid';
    END IF;
    NEW.paid_at := now();
  ELSE
    RAISE EXCEPTION 'Invalid payroll status change: % to %', OLD.status, NEW.status;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_payroll_run_trigger ON public.payroll_runs;
CREATE TRIGGER guard_payroll_run_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run();

CREATE OR REPLACE FUNCTION public.guard_payroll_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  run_row public.payroll_runs%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() = 1 THEN
      SELECT * INTO run_row FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
      IF FOUND AND run_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Payroll items can only be removed from a draft run';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  SELECT * INTO run_row FROM public.payroll_runs WHERE id = NEW.payroll_run_id;
  IF NOT FOUND OR run_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Payroll item must belong to a payroll run of the same company';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = NEW.employee_id AND e.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Payroll item employee must belong to the same company';
  END IF;

  IF pg_trigger_depth() = 1 THEN
    IF run_row.status <> 'draft' THEN
      RAISE EXCEPTION 'Payroll items can only be changed while the run is a draft';
    END IF;
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'pending';
    ELSE
      IF NEW.status IS DISTINCT FROM OLD.status
         OR NEW.payroll_run_id IS DISTINCT FROM OLD.payroll_run_id
         OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
         OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
        RAISE EXCEPTION 'Only pay amounts and notes can be changed on a payroll item';
      END IF;
    END IF;
  END IF;

  NEW.basic_salary := COALESCE(NEW.basic_salary, 0);
  NEW.allowances := COALESCE(NEW.allowances, 0);
  NEW.bonuses := COALESCE(NEW.bonuses, 0);
  NEW.deductions := COALESCE(NEW.deductions, 0);
  NEW.tax := COALESCE(NEW.tax, 0);
  NEW.gross_salary := NEW.basic_salary + NEW.allowances + NEW.bonuses;
  NEW.net_salary := NEW.gross_salary - NEW.deductions - NEW.tax;
  IF NEW.net_salary < 0 THEN
    RAISE EXCEPTION 'Deductions and tax cannot be more than gross pay';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_payroll_item_trigger ON public.payroll_items;
CREATE TRIGGER guard_payroll_item_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_item();

-- Totals and status cascade ----------------------------------------------

CREATE OR REPLACE FUNCTION public.refresh_payroll_run_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_run uuid := COALESCE(NEW.payroll_run_id, OLD.payroll_run_id);
BEGIN
  UPDATE public.payroll_runs r
  SET total_gross = COALESCE(s.gross, 0),
      total_deductions = COALESCE(s.ded, 0),
      total_net = COALESCE(s.net, 0),
      updated_at = now()
  FROM (
    SELECT SUM(gross_salary) AS gross, SUM(deductions + tax) AS ded, SUM(net_salary) AS net
    FROM public.payroll_items WHERE payroll_run_id = target_run
  ) s
  WHERE r.id = target_run;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS refresh_payroll_run_totals_trigger ON public.payroll_items;
CREATE TRIGGER refresh_payroll_run_totals_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.payroll_items
  FOR EACH ROW EXECUTE FUNCTION public.refresh_payroll_run_totals();

CREATE OR REPLACE FUNCTION public.cascade_payroll_run_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'paid') THEN
    UPDATE public.payroll_items SET status = NEW.status WHERE payroll_run_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS cascade_payroll_run_status_trigger ON public.payroll_runs;
CREATE TRIGGER cascade_payroll_run_status_trigger
  AFTER UPDATE OF status ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.cascade_payroll_run_status();
