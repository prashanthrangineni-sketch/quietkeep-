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

-- Nobody sets their own trial. Runs with the caller's own database role (as
-- profiles_guard_plan does for plans): the website's signed-in and
-- signed-out roles get the trial date set by the database on a new shop and
-- put back on any change. The server key and scheduled jobs are not
-- affected. A new shop made with no date gets the 30 days whoever makes it.
create or replace function public.business_workspaces_guard_trial() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if current_user in ('authenticated', 'anon') or new.trial_ends_at is null then
      new.trial_ends_at := now() + interval '30 days';
    end if;
  elsif current_user in ('authenticated', 'anon') then
    new.trial_ends_at := old.trial_ends_at;
  end if;
  return new;
end $$;

drop trigger if exists business_workspaces_guard_trial on public.business_workspaces;
create trigger business_workspaces_guard_trial before insert or update on public.business_workspaces
  for each row execute function public.business_workspaces_guard_trial();
