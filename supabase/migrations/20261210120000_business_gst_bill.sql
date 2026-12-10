-- 10 December 2026 - Proper GST bills: running bill numbers, place of supply.
--
-- DATABASE STEP NEEDED: this file is NOT applied by the pull request. Until it
-- is applied, bills still get running numbers (worked out from the shop's
-- existing bills, which is safe for one person billing at a time), the place
-- of supply is simply not stored, and the shop prefix is INV for everyone.
-- Nothing breaks.
--
-- Plain words:
--   A GST tax invoice needs a running number, unique within the financial
--   year, of at most 16 characters. Bills used to be INV-<random letters>.
--   Bills are now numbered  <PREFIX>/<YY-YY>/<NNNN>  (e.g. INV/26-27/0001),
--   restarting each 1 April.
--
--   1. business_invoice_series  - one counter per shop per financial year.
--      next_invoice_number() takes the next number from it; two cashiers
--      billing at the same moment can never get the same number.
--      Only the server (service role) can use either; no person can.
--   2. business_invoices.place_of_supply - the customer's state code, which a
--      tax invoice must show and which decides IGST vs CGST+SGST.
--   3. business_workspaces.invoice_prefix - the shop's own prefix (default
--      INV), up to 5 letters or digits.
--   4. A rule that a shop never has two bills with the same number. The live
--      table has no duplicates (checked 10 Dec 2026), so adding it is safe.
--
-- Running it twice is safe.
--
-- Undo:
--   drop index if exists public.business_invoices_ws_number_key;
--   drop function if exists public.next_invoice_number(uuid, text);
--   drop table if exists public.business_invoice_series;
--   alter table public.business_invoices drop column if exists place_of_supply;
--   alter table public.business_workspaces drop constraint if exists business_workspaces_invoice_prefix_ok;
--   alter table public.business_workspaces drop column if exists invoice_prefix;

create table if not exists public.business_invoice_series (
  workspace_id uuid not null references public.business_workspaces(id) on delete cascade,
  fy           text not null,  -- checked by next_invoice_number (the only writer)
  last_no      integer not null default 0 check (last_no >= 0),
  updated_at   timestamptz not null default now(),
  primary key (workspace_id, fy)
);
alter table public.business_invoice_series enable row level security;
-- No policies: only the service role (which bypasses RLS) reads or writes it.
revoke all on public.business_invoice_series from anon, authenticated;

create or replace function public.next_invoice_number(p_workspace_id uuid, p_fy text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_no integer;
  v_floor integer;
begin
  if p_fy is null or p_fy !~ '^[0-9]{2}-[0-9]{2}$' then
    raise exception 'bad financial year %', p_fy using errcode = '22023';
  end if;
  -- First bill of the year for this shop: start after any bill already
  -- numbered in this year (bills made before this function existed).
  select coalesce(max((regexp_match(invoice_number, '/' || p_fy || '/([0-9]+)$'))[1]::int), 0)
    into v_floor
    from business_invoices
   where workspace_id = p_workspace_id
     and invoice_number ~ ('/' || p_fy || '/[0-9]+$');

  insert into business_invoice_series as s (workspace_id, fy, last_no)
  values (p_workspace_id, p_fy, v_floor + 1)
  on conflict (workspace_id, fy)
  do update set last_no = greatest(s.last_no, v_floor) + 1, updated_at = now()
  returning last_no into v_no;
  return v_no;
end;
$function$;
revoke all on function public.next_invoice_number(uuid, text) from public, anon, authenticated;

alter table public.business_invoices
  add column if not exists place_of_supply text;
comment on column public.business_invoices.place_of_supply is
  'Customer state code (two digits, as in GSTINs) - place of supply shown on the tax invoice.';

alter table public.business_workspaces
  add column if not exists invoice_prefix text not null default 'INV';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'business_workspaces_invoice_prefix_ok') then
    alter table public.business_workspaces
      add constraint business_workspaces_invoice_prefix_ok
      check (invoice_prefix ~ '^[A-Z0-9]{1,5}$');
  end if;
end $$;

create unique index if not exists business_invoices_ws_number_key
  on public.business_invoices (workspace_id, invoice_number);
