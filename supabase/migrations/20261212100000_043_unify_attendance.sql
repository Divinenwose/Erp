/*
  Unify attendance on attendance_records

  Problem: HR wrote to `attendance` (employee_id -> employees) while
  Administration wrote to `attendance_records` (employee_id -> profiles),
  so records never appeared in the other module, and the Administration
  pages that join `employees(...)` could not work.

  Fix: attendance_records becomes the single table and employee_id now
  references employees(id).
  - Existing attendance_records rows are re-pointed from a login id to the
    matching employee id. Rows that cannot be matched are kept in
    attendance_records_unmapped, never deleted silently.
  - Existing `attendance` rows are copied across. The old table is left in
    place (read-only, deprecated) so no data is lost.
*/

-- 1. Re-point employee_id from profiles to employees ----------------------

ALTER TABLE public.attendance_records
  DROP CONSTRAINT IF EXISTS attendance_records_employee_id_fkey;

UPDATE public.attendance_records ar
SET employee_id = e.id
FROM public.employees e
WHERE e.user_id = ar.employee_id
  AND e.company_id = ar.company_id
  AND NOT EXISTS (SELECT 1 FROM public.employees x WHERE x.id = ar.employee_id);

CREATE TABLE IF NOT EXISTS public.attendance_records_unmapped (LIKE public.attendance_records);

INSERT INTO public.attendance_records_unmapped
SELECT ar.* FROM public.attendance_records ar
WHERE NOT EXISTS (
  SELECT 1 FROM public.employees e
  WHERE e.id = ar.employee_id AND e.company_id = ar.company_id
);

DELETE FROM public.attendance_records ar
WHERE NOT EXISTS (
  SELECT 1 FROM public.employees e
  WHERE e.id = ar.employee_id AND e.company_id = ar.company_id
);

ALTER TABLE public.attendance_records
  ADD CONSTRAINT attendance_records_employee_id_fkey
  FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;

ALTER TABLE public.attendance_records_unmapped ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: only the service role can read the leftovers.

-- 2. Copy the old HR attendance rows --------------------------------------

INSERT INTO public.attendance_records
  (company_id, branch_id, department_id, employee_id, attendance_date,
   clock_in_time, clock_out_time, working_hours, status, notes, created_at, updated_at)
SELECT a.company_id, e.branch_id, e.department_id, a.employee_id, a.date,
       a.check_in, a.check_out, a.work_hours,
       CASE WHEN a.status IN ('present', 'absent', 'late', 'half_day', 'leave', 'holiday')
            THEN a.status ELSE 'present' END,
       a.notes, a.created_at, a.updated_at
FROM public.attendance a
JOIN public.employees e ON e.id = a.employee_id AND e.company_id = a.company_id
ON CONFLICT (employee_id, attendance_date) DO NOTHING;

COMMENT ON TABLE public.attendance IS
  'DEPRECATED: replaced by attendance_records (migration 043). Kept so no data is lost.';

-- 3. Keep branch/department in step with the employee ----------------------

CREATE OR REPLACE FUNCTION public.attendance_fill_from_employee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.department_id IS NULL OR NEW.branch_id IS NULL THEN
    SELECT COALESCE(NEW.department_id, e.department_id), COALESCE(NEW.branch_id, e.branch_id)
    INTO NEW.department_id, NEW.branch_id
    FROM public.employees e
    WHERE e.id = NEW.employee_id AND e.company_id = NEW.company_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS attendance_fill_from_employee_trigger ON public.attendance_records;
CREATE TRIGGER attendance_fill_from_employee_trigger
  BEFORE INSERT ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.attendance_fill_from_employee();

CREATE INDEX IF NOT EXISTS idx_attendance_records_company_date
  ON public.attendance_records(company_id, attendance_date);
