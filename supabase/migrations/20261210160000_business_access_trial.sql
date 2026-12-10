-- 20261210160000_business_access_trial.sql
-- QuietKeep Business readiness item 8 (founder decision, 10 Dec 2026):
-- HYBRID access to the Business screens: a self-serve free trial, a
-- free-period code from our team, or a paid Business plan
-- (src/lib/biz-access.js decides; /api/business/access answers).
--
-- NOT applied by the engineering thread: the Consoles thread applies it after
-- the pull request is merged. Until it is applied nobody is locked out (the
-- check sees no trial column and opens the screens, as today).
--
-- Every shop gets a free trial that ends 30 days after it is made. Shops that
-- already exist get 30 days from the day this is applied, so nobody already
-- using QuietKeep Business is locked out the moment it goes live.
-- Nothing is deleted, ever: the date only decides what the screens show.
-- Safe to run twice.

alter table public.business_workspaces
  add column if not exists trial_ends_at timestamptz;

update public.business_workspaces
   set trial_ends_at = greatest(created_at, now()) + interval '30 days'
 where trial_ends_at is null;

alter table public.business_workspaces
  alter column trial_ends_at set default (now() + interval '30 days');
