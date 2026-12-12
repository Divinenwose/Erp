/*
  Default currency: Naira

  Signup never set a currency, so every company silently received the column
  default (USD). Money in the app is shown in the company's currency, so
  Nigerian companies saw dollars.

  - New companies (and new employee records) default to NGN.
  - Companies currently on USD are switched to NGN (owner decision: all
    companies on this system are Nigerian). A company can still choose
    another currency under Settings > Company.
*/

ALTER TABLE public.companies ALTER COLUMN currency SET DEFAULT 'NGN';
ALTER TABLE public.employees ALTER COLUMN salary_currency SET DEFAULT 'NGN';

UPDATE public.companies SET currency = 'NGN' WHERE currency = 'USD' OR currency IS NULL;
