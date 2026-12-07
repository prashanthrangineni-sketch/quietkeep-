-- 7 December 2026 - Which languages a shop shows its CUSTOMERS.
--
-- DATABASE STEP NEEDED: this file is NOT applied by the pull request. Until it
-- is applied, QuietKeep Business behaves exactly as before for customers
-- (shop page, bills and reminders in English), and the "Languages your
-- customers see" setting is simply not shown to shop owners. Nothing breaks.
--
-- Plain words:
--   Founder decision (7 Dec 2026): "Telugu and Hindi are needed on the Business
--   screens, depending on the customers the shop serves locally."
--   The language of the APP is each person's own choice and needs no database
--   change (it is kept inside user_settings.settings, which already exists).
--   The language(s) a shop's CUSTOMERS see is the shop's choice, so it is one
--   new column on the shop's own row:
--
--     business_workspaces.customer_languages   list of 'en' / 'te' / 'hi'
--
--   - Shown on the public shop page (/s/<shop>) as a language switch limited
--     to this list.
--   - The FIRST language in the list is the one bills, bill links and payment
--     reminders to customers are written in.
--   - Every existing shop starts as English only, which is what it shows today.
--
-- Who can change it: the same people who can already change the shop's other
-- details. No privacy rule is added or changed (the existing ws_owner rule on
-- business_workspaces covers this column like every other column), and the
-- value is not private: it is shown on the shop's public page.
--
-- Running it twice is safe. No rows are rewritten apart from receiving the
-- default value.
--
-- Undo:
--   alter table public.business_workspaces drop constraint if exists business_workspaces_customer_languages_ok;
--   alter table public.business_workspaces drop column if exists customer_languages;

alter table public.business_workspaces
  add column if not exists customer_languages text[] not null default array['en']::text[];

comment on column public.business_workspaces.customer_languages is
  'Languages this shop shows its customers (en / te / hi). The first is the language of bills and customer messages.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'business_workspaces_customer_languages_ok'
      and conrelid = 'public.business_workspaces'::regclass
  ) then
    alter table public.business_workspaces
      add constraint business_workspaces_customer_languages_ok
      check (
        cardinality(customer_languages) between 1 and 3
        and customer_languages <@ array['en', 'te', 'hi']::text[]
      );
  end if;
end $$;
