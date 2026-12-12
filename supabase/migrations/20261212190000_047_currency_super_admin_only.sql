-- Company currency is controlled from Super Admin settings only.
CREATE OR REPLACE FUNCTION public.enforce_company_currency_super_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency
     AND auth.uid() IS NOT NULL
     AND NOT public.app_is_super_admin() THEN
    RAISE EXCEPTION 'Only a Super Admin can change the company currency'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_companies_currency_super_admin ON public.companies;
CREATE TRIGGER trg_companies_currency_super_admin
  BEFORE UPDATE OF currency ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.enforce_company_currency_super_admin();

-- Make currency changes visible live to other signed-in users.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'companies') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.companies;
  END IF;
END $$;
