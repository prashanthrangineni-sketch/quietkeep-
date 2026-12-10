-- 20261210170000_restaurant_tables.sql
-- QuietKeep Business readiness item 10, part 1 (founder decision 10 Dec 2026:
-- build restaurant tables and kitchen orders): the restaurant's tables.
-- NOT applied by the engineering thread: the Consoles thread applies it after
-- the pull request is merged. Until then the Tables screen says it needs a
-- database update and changes nothing.
--
-- "Remove" only hides a table (is_active false), so orders that later point
-- at it (part 2) always keep their table. Rows go only if the whole shop is
-- deleted. The 200-table limit is kept by the server, not here.
-- Read: the shop owner and its active members (hidden tables included; it is
-- their own shop's list). Writes: only through the server
-- (/api/business/tables). Safe to run twice.

create table if not exists public.business_tables (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.business_workspaces(id) on delete cascade,
  name          text not null default 'Table',
  seats         integer,
  sort_order    integer not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint business_tables_name_check check (length(btrim(name)) between 1 and 40),
  constraint business_tables_seats_check check (seats is null or seats between 1 and 99)
);

-- Two tables in use with the same name would be mixed up by waiters.
create unique index if not exists business_tables_name_key
  on public.business_tables (workspace_id, lower(btrim(name)))
  where is_active;

create index if not exists business_tables_ws_idx
  on public.business_tables (workspace_id, sort_order);

alter table public.business_tables enable row level security;

drop policy if exists business_tables_owner_read on public.business_tables;
create policy business_tables_owner_read on public.business_tables
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_tables_member_read on public.business_tables;
create policy business_tables_member_read on public.business_tables
  for select to authenticated using (
    workspace_id in (select m.workspace_id from public.business_members m
                      where m.user_id = auth.uid() and m.status = 'active')
  );
revoke insert, update, delete, truncate on public.business_tables from anon, authenticated;
