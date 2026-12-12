/*
  Administration: tables that pages already use but that were never created

  Office Supplies (inventory, requests, issuance, low stock), Documents
  (company policies, letters, archive) and Driver Licenses all queried
  tables that did not exist, so every one of those pages failed to load.

  Column names match what the pages read and write. The earlier, unused
  supplies_inventory / supply_requests / supply_issuance tables are left as
  they are.
*/

CREATE TABLE IF NOT EXISTS public.office_supplies_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  name text NOT NULL,
  category text,
  sku text,
  quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  unit text,
  min_stock_level integer CHECK (min_stock_level IS NULL OR min_stock_level >= 0),
  unit_cost numeric(12, 2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  location text,
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'out_of_stock')),
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_office_supplies_inventory_sku
  ON public.office_supplies_inventory(company_id, sku) WHERE sku IS NOT NULL AND sku <> '';

CREATE TABLE IF NOT EXISTS public.office_supplies_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  category text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit text,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'fulfilled')),
  requested_date timestamptz DEFAULT now(),
  approved_date timestamptz,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.office_supplies_issuance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  issued_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  issued_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  category text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit text,
  purpose text,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'returned')),
  issued_date timestamptz DEFAULT now(),
  returned_date timestamptz,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.company_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  category text,
  description text,
  version text,
  effective_date date,
  expiry_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  title text NOT NULL,
  recipient text,
  sender text,
  letter_type text NOT NULL DEFAULT 'official' CHECK (letter_type IN ('official', 'informal', 'legal', 'other')),
  subject text,
  letter_date date,
  reference_number text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_letters_reference
  ON public.letters(company_id, reference_number) WHERE reference_number IS NOT NULL AND reference_number <> '';

CREATE TABLE IF NOT EXISTS public.document_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  title text NOT NULL,
  document_type text NOT NULL DEFAULT 'other' CHECK (document_type IN ('policy', 'letter', 'minutes', 'contract', 'invoice', 'other')),
  category text,
  description text,
  document_date date,
  retention_date date,
  location text,
  status text NOT NULL DEFAULT 'archived' CHECK (status IN ('archived', 'restored')),
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.driver_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  license_number text NOT NULL,
  license_type text,
  issue_date date,
  expiry_date date NOT NULL,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'expiring', 'expired', 'suspended', 'revoked')),
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT driver_licenses_dates_check CHECK (issue_date IS NULL OR expiry_date >= issue_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_licenses_number
  ON public.driver_licenses(company_id, license_number);

CREATE INDEX IF NOT EXISTS idx_office_supplies_inventory_company ON public.office_supplies_inventory(company_id);
CREATE INDEX IF NOT EXISTS idx_office_supplies_requests_company ON public.office_supplies_requests(company_id, requested_date DESC);
CREATE INDEX IF NOT EXISTS idx_office_supplies_issuance_company ON public.office_supplies_issuance(company_id, issued_date DESC);
CREATE INDEX IF NOT EXISTS idx_company_policies_company ON public.company_policies(company_id);
CREATE INDEX IF NOT EXISTS idx_letters_company ON public.letters(company_id, letter_date DESC);
CREATE INDEX IF NOT EXISTS idx_document_archive_company ON public.document_archive(company_id, document_date DESC);
CREATE INDEX IF NOT EXISTS idx_driver_licenses_company_expiry ON public.driver_licenses(company_id, expiry_date);

-- Row level security: own company only, in line with the other Administration tables.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'office_supplies_inventory', 'office_supplies_requests', 'office_supplies_issuance',
    'company_policies', 'letters', 'document_archive', 'driver_licenses'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (company_id = public.user_company_id())', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (company_id = public.user_company_id())', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (company_id = public.user_company_id()) WITH CHECK (company_id = public.user_company_id())', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (company_id = public.user_company_id())', t || '_delete', t);
  END LOOP;
END $$;
